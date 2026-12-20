'use strict';

const libQ = require('kew');
const fs = require('fs');
const path = require('path');
const vConf = require('v-conf');

const mapping = require('./lib/mapping');
const uriLib = require('./lib/uri');
const mpdquery = require('./lib/mpdquery');
const pages = require('./lib/pages');
const transfer = require('./lib/transfer');

module.exports = ControllerGenreGroups;

function ControllerGenreGroups(context) {
  this.context = context;
  this.commandRouter = this.context.coreCommand;
  this.logger = this.context.logger;
  this.config = new vConf();
  this.map = mapping.emptyMap();
  this.libraryGenres = [];
  this.genreCache = {};
  this.mpdPlugin = null;
  this.wrapped = false;
  this.wrapTimer = null;
  this.wrapAttempts = 0;
  this.transferServer = null;
  this.transferPort = 0;
}

function resolve() {
  return libQ.resolve();
}

function asBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (text === 'true' || text === '1' || text === 'on') return true;
  if (text === 'false' || text === '0' || text === 'off') return false;
  return fallback;
}

ControllerGenreGroups.prototype.getConfigDir = function () {
  const file = this.commandRouter.pluginManager.getPluginConfigurationFile('music_service', 'genre_groups', 'config.json');
  return path.dirname(file);
};

ControllerGenreGroups.prototype.getConfigPath = function () {
  return path.join(this.getConfigDir(), 'config.json');
};

ControllerGenreGroups.prototype.getMapPath = function () {
  return path.join(this.getConfigDir(), 'genre-map.json');
};

ControllerGenreGroups.prototype.onVolumioStart = function () {
  this.configFile = this.getConfigPath();
  this.config.loadFile(this.configFile);
  return resolve();
};

ControllerGenreGroups.prototype.onStart = function () {
  const self = this;
  self.configFile = self.getConfigPath();
  self.config.loadFile(self.configFile);
  self.loadMap();
  self.refreshLibraryGenres().fail(function (err) {
    self.logger.error('[GenreGroups] Initial genre scan failed: ' + err);
  });
  self.scheduleWrap();
  self.startTransferServer().fail(function (err) {
    self.logger.error('[GenreGroups] Mapping page failed to start: ' + err);
  });
  return resolve();
};

ControllerGenreGroups.prototype.onStop = function () {
  this.unwrapMpd();
  if (this.wrapTimer) {
    clearTimeout(this.wrapTimer);
    this.wrapTimer = null;
  }
  return this.stopTransferServer();
};

ControllerGenreGroups.prototype.fromPromise = function (promise) {
  const defer = libQ.defer();
  Promise.resolve(promise).then(function (value) {
    defer.resolve(value);
  }, function (err) {
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.mappingPageBase = function () {
  if (!this.transferPort) return '';
  return 'http://' + transfer.lanAddress() + ':' + this.transferPort;
};

ControllerGenreGroups.prototype.startTransferServer = function () {
  const self = this;
  return self.stopTransferServer().then(function () {
    const server = transfer.createTransferServer({
      getMap: function () { return self.map; },
      saveMap: function (map) { self.saveMap(map); },
      onImported: function () {
        self.toast('success', 'Mapping imported. Reopen settings to see it.');
      },
      onImportFailed: function (message) {
        self.toast('error', 'Import failed: ' + message);
      }
    });
    self.transferServer = server;
    return self.fromPromise(server.listen(transfer.DEFAULT_PORT)).then(function (port) {
      self.transferPort = port;
      self.logger.info('[GenreGroups] Mapping page listening on port ' + port);
    });
  });
};

ControllerGenreGroups.prototype.stopTransferServer = function () {
  const self = this;
  const server = self.transferServer;
  self.transferServer = null;
  self.transferPort = 0;
  if (!server) return resolve();
  return self.fromPromise(server.close());
};

ControllerGenreGroups.prototype.getConfigurationFiles = function () {
  return ['config.json'];
};

ControllerGenreGroups.prototype.groupingEnabled = function () {
  return asBool(this.config.get('groupingEnabled'), true) && this.wrapped;
};

ControllerGenreGroups.prototype.showSubgenres = function () {
  return asBool(this.config.get('showSubgenres'), true);
};

ControllerGenreGroups.prototype.loadMap = function () {
  const mapPath = this.getMapPath();
  const defaultPath = path.join(__dirname, 'defaults', 'genre-map.json');
  try {
    if (!fs.existsSync(mapPath)) {
      fs.mkdirSync(path.dirname(mapPath), { recursive: true });
      fs.copyFileSync(defaultPath, mapPath);
    }
    const parsed = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
    mapping.validateMap(parsed);
    this.map = parsed;
  } catch (err) {
    this.logger.error('[GenreGroups] Could not load genre map, using defaults: ' + err.message);
    this.map = JSON.parse(fs.readFileSync(defaultPath, 'utf8'));
  }
};

ControllerGenreGroups.prototype.saveMap = function (map) {
  mapping.validateMap(map);
  const mapPath = this.getMapPath();
  fs.mkdirSync(path.dirname(mapPath), { recursive: true });
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  this.map = map;
  this.genreCache = {};
};

ControllerGenreGroups.prototype.refreshLibraryGenres = function () {
  const self = this;
  const defer = libQ.defer();
  mpdquery.listGenres().then(function (genres) {
    self.libraryGenres = genres;
    self.genreCache = {};
    defer.resolve(genres);
  }, function (err) {
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.ensureLibraryGenres = function () {
  const self = this;
  if (self.libraryGenres && self.libraryGenres.length) return libQ.resolve(self.libraryGenres);
  return self.refreshLibraryGenres();
};

ControllerGenreGroups.prototype.tracksForLibraryGenres = function (genreNames) {
  const self = this;
  const names = genreNames || [];
  const defer = libQ.defer();
  const missing = names.filter(function (name) { return !self.genreCache[name]; });
  const chain = missing.length ? mpdquery.findGenres(missing) : Promise.resolve({});
  chain.then(function (byGenre) {
    missing.forEach(function (name) {
      self.genreCache[name] = byGenre[name] || [];
    });
    const merged = [];
    const seen = {};
    names.forEach(function (name) {
      (self.genreCache[name] || []).forEach(function (track) {
        if (seen[track.file]) return;
        seen[track.file] = true;
        merged.push(track);
      });
    });
    defer.resolve(merged);
  }, function (err) {
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.scheduleWrap = function () {
  const self = this;
  if (self.wrapMpd()) return;
  self.wrapAttempts += 1;
  if (self.wrapAttempts > 20) {
    self.logger.error('[GenreGroups] MPD plugin was not available, genre grouping is inactive');
    self.toast('error', 'Genre grouping could not attach to the music library');
    return;
  }
  self.wrapTimer = setTimeout(function () {
    self.scheduleWrap();
  }, 1500);
};

ControllerGenreGroups.prototype.wrapMpd = function () {
  const self = this;
  if (self.wrapped) return true;
  let mpdPlugin = null;
  try {
    mpdPlugin = self.commandRouter.pluginManager.getPlugin('music_service', 'mpd');
  } catch (err) {
    mpdPlugin = null;
  }
  if (!mpdPlugin || typeof mpdPlugin.handleBrowseUri !== 'function' || typeof mpdPlugin.explodeUri !== 'function' || typeof mpdPlugin.search !== 'function') {
    return false;
  }

  if (!mpdPlugin.__genreGroupsOriginal) {
    mpdPlugin.__genreGroupsOriginal = {
      handleBrowseUri: mpdPlugin.handleBrowseUri,
      explodeUri: mpdPlugin.explodeUri,
      search: mpdPlugin.search
    };
  }
  const original = mpdPlugin.__genreGroupsOriginal;
  self.mpdPlugin = mpdPlugin;

  mpdPlugin.handleBrowseUri = function (curUri, previous) {
    if (self.groupingEnabled() && String(curUri || '').indexOf('genres://') === 0) {
      return self.handleGenreBrowse(curUri);
    }
    return original.handleBrowseUri.call(mpdPlugin, curUri, previous);
  };
  mpdPlugin.explodeUri = function (uri) {
    if (self.groupingEnabled() && String(uri || '').indexOf('genres://') === 0) {
      return self.explodeGenreUri(uri);
    }
    return original.explodeUri.call(mpdPlugin, uri);
  };
  mpdPlugin.search = function (query) {
    const pending = original.search.call(mpdPlugin, query);
    if (!self.groupingEnabled()) return pending;
    const defer = libQ.defer();
    libQ.resolve(pending).then(function (lists) {
      return self.addGenreSearch(query, lists);
    }).then(function (lists) {
      defer.resolve(lists);
    }).fail(function () {
      self.addGenreSearch(query, []).then(function (lists) {
        defer.resolve(lists);
      }).fail(function () {
        defer.resolve([]);
      });
    });
    return defer.promise;
  };

  self.wrapped = true;
  self.logger.info('[GenreGroups] Wrapped MPD genre browse, play, and search');
  return true;
};

ControllerGenreGroups.prototype.unwrapMpd = function () {
  const mpdPlugin = this.mpdPlugin;
  if (!mpdPlugin || !mpdPlugin.__genreGroupsOriginal) {
    this.wrapped = false;
    return;
  }
  mpdPlugin.handleBrowseUri = mpdPlugin.__genreGroupsOriginal.handleBrowseUri;
  mpdPlugin.explodeUri = mpdPlugin.__genreGroupsOriginal.explodeUri;
  mpdPlugin.search = mpdPlugin.__genreGroupsOriginal.search;
  delete mpdPlugin.__genreGroupsOriginal;
  this.wrapped = false;
  this.mpdPlugin = null;
};

ControllerGenreGroups.prototype.toast = function (type, message) {
  try {
    this.commandRouter.pushToastMessage(type, 'Genre Groups', message);
  } catch (e) {}
};

ControllerGenreGroups.prototype.visibleMains = function () {
  const self = this;
  const names = [];
  (self.map.mains || []).forEach(function (main) {
    if (mapping.libraryGenresForMain(self.map, main.name, self.libraryGenres).length) names.push(main.name);
  });
  if (mapping.unmappedGenres(self.map, self.libraryGenres).length) names.push(mapping.OTHER_MAIN);
  return names;
};

ControllerGenreGroups.prototype.libraryGenresForParsed = function (parsed) {
  if (!parsed) return [];
  if (parsed.libraryGenre) return [parsed.libraryGenre];
  if (parsed.main) return mapping.mappedLibraryGenres(this.map, this.libraryGenres, parsed.main);
  return [];
};

ControllerGenreGroups.prototype.handleGenreBrowse = function (curUri) {
  const self = this;
  const defer = libQ.defer();
  self.ensureLibraryGenres().then(function () {
    const parsed = uriLib.parseGenreUri(curUri, self.map, self.libraryGenres);
    if (!parsed || parsed.kind === 'unknown') {
      defer.reject(new Error('Unknown genre URI'));
      return;
    }
    if (parsed.kind === 'root') {
      defer.resolve(pages.rootPage(self.mpdPlugin, self.visibleMains()));
      return;
    }

    const genreNames = self.libraryGenresForParsed(parsed);
    return self.tracksForLibraryGenres(genreNames).then(function (tracks) {
      if (parsed.kind === 'album') {
        defer.resolve(pages.albumPage(self.mpdPlugin, {
          tracks: tracks,
          artist: parsed.artist,
          album: parsed.album,
          prev: parsed.libraryGenre
            ? uriLib.genreUri(parsed.main, parsed.libraryGenre, parsed.artist)
            : uriLib.genreUri(parsed.main, '', parsed.artist)
        }));
        return;
      }
      if (parsed.kind === 'artist') {
        defer.resolve(pages.artistPage(self.mpdPlugin, {
          tracks: tracks,
          main: parsed.main,
          libraryGenre: parsed.libraryGenre,
          artist: parsed.artist,
          prev: parsed.libraryGenre ? uriLib.genreUri(parsed.main, parsed.libraryGenre) : uriLib.genreUri(parsed.main)
        }));
        return;
      }

      const subgenres = [];
      if (parsed.kind === 'main' && self.showSubgenres()) {
        genreNames.forEach(function (name) { subgenres.push(name); });
      }
      defer.resolve(pages.collectionPage(self.mpdPlugin, {
        tracks: tracks,
        main: parsed.main,
        libraryGenre: parsed.kind === 'library' ? parsed.libraryGenre : '',
        title: parsed.kind === 'library' ? parsed.libraryGenre : parsed.main,
        subgenres: subgenres,
        prev: parsed.kind === 'library' ? uriLib.genreUri(parsed.main) : 'genres://'
      }));
    });
  }).fail(function (err) {
    self.logger.error('[GenreGroups] Browse failed: ' + err);
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.explodeGenreUri = function (uri) {
  const self = this;
  const defer = libQ.defer();
  self.ensureLibraryGenres().then(function () {
    const parsed = uriLib.parseGenreUri(uri, self.map, self.libraryGenres);
    if (!parsed || parsed.kind === 'root' || parsed.kind === 'unknown') {
      defer.reject(new Error('Unknown genre URI'));
      return;
    }
    const genreNames = self.libraryGenresForParsed(parsed);
    return self.tracksForLibraryGenres(genreNames).then(function (tracks) {
      const filtered = pages.filterTracks(tracks, parsed.artist, parsed.album);
      defer.resolve(filtered.map(function (track) {
        return pages.explodeTrack(self.mpdPlugin, track);
      }));
    });
  }).fail(function (err) {
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.addGenreSearch = function (query, lists) {
  const self = this;
  const defer = libQ.defer();
  const base = Array.isArray(lists) ? lists.slice() : [];
  const value = query && query.value ? String(query.value) : '';
  self.ensureLibraryGenres().then(function () {
    const matched = mapping.genresMatchingQuery(self.map, self.libraryGenres, value);
    if (!matched.libraryGenres.length && !matched.mains.length) {
      defer.resolve(base);
      return;
    }
    return self.tracksForLibraryGenres(matched.libraryGenres).then(function (tracks) {
      const extra = pages.searchLists(self.mpdPlugin, {
        mains: matched.mains,
        tracks: tracks
      });
      defer.resolve(base.concat(extra));
    });
  }).fail(function (err) {
    self.logger.error('[GenreGroups] Genre search failed: ' + err);
    defer.resolve(base);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.handleBrowseUri = function () {
  return libQ.reject(new Error('Genre Groups does not add its own browse source'));
};

ControllerGenreGroups.prototype.explodeUri = function () {
  return libQ.reject(new Error('Genre Groups does not explode its own URIs'));
};

ControllerGenreGroups.prototype.search = function () {
  return libQ.resolve(null);
};

ControllerGenreGroups.prototype.getUIConfig = function () {
  const self = this;
  const defer = libQ.defer();
  const lang = (self.commandRouter.sharedVars && self.commandRouter.sharedVars.get('language_code')) || 'en';
  self.commandRouter.i18nJson(
    path.join(__dirname, 'i18n', 'strings_' + lang + '.json'),
    path.join(__dirname, 'i18n', 'strings_en.json'),
    path.join(__dirname, 'UIConfig.json')
  ).then(function (uiconf) {
    uiconf.sections[0].content[0].value = asBool(self.config.get('groupingEnabled'), true);
    uiconf.sections[0].content[1].value = self.showSubgenres();
    const unmapped = mapping.unmappedGenres(self.map, self.libraryGenres);
    uiconf.sections[1].content[0].value = unmapped.length ? unmapped.join('\n') : 'None';
    const mappingBase = self.mappingPageBase();
    uiconf.sections.forEach(function (section) {
      if (section.id !== 'section_mapping') return;
      (section.content || []).forEach(function (item) {
        if (item.id === 'mappingPage') {
          item.value = mappingBase ? (mappingBase + '/') : 'Mapping page is not running';
        }
        if (item.id === 'downloadMapping' && item.onClick) {
          item.onClick.url = mappingBase ? (mappingBase + '/genre-map.json') : '';
        }
        if (item.id === 'uploadMapping' && item.onClick) {
          item.onClick.url = mappingBase ? (mappingBase + '/') : '';
        }
      });
    });

    (self.map.mains || []).forEach(function (main, index) {
      uiconf.sections.push({
        id: 'main_' + index,
        element: 'section',
        label: main.name,
        icon: 'fa-tags',
        onSave: {
          type: 'controller',
          endpoint: 'music_service/genre_groups',
          method: 'saveMainGenre'
        },
        saveButton: {
          label: 'Save',
          data: ['mainIndex', 'mainName', 'subgenres']
        },
        content: [
          {
            id: 'mainIndex',
            element: 'input',
            type: 'text',
            label: 'Section',
            value: String(index),
            readonly: true
          },
          {
            id: 'mainName',
            element: 'input',
            type: 'text',
            label: 'Main genre',
            value: main.name
          },
          {
            id: 'subgenres',
            element: 'input',
            type: 'text',
            label: 'Sub-genres',
            doc: 'One library genre per line. Extra main genres for a compound tag are kept when the name stays the same. Edit those in the downloaded JSON.',
            value: mapping.formatSubgenreLines(main.subgenres)
          },
          {
            id: 'removeMain',
            element: 'button',
            label: 'Remove this main genre',
            onClick: {
              type: 'controller',
              endpoint: 'music_service/genre_groups',
              method: 'removeMainGenre',
              data: { index: index },
              askForConfirm: {
                title: 'Remove main genre',
                message: 'Remove ' + main.name + '? Its library genres move to Other until they are mapped again.'
              }
            }
          }
        ]
      });
    });
    defer.resolve(uiconf);
  }).fail(function (err) {
    defer.reject(err);
  });
  return defer.promise;
};

ControllerGenreGroups.prototype.saveSettings = function (data) {
  this.config.set('groupingEnabled', asBool(data && data.groupingEnabled, true));
  this.config.set('showSubgenres', asBool(data && data.showSubgenres, true));
  this.toast('success', 'Settings saved');
  return libQ.resolve();
};

ControllerGenreGroups.prototype.saveMainGenre = function (data) {
  const index = parseInt(data && data.mainIndex, 10);
  const name = String((data && data.mainName) || '').trim();
  if (!Number.isFinite(index) || !this.map.mains[index] || !name) {
    this.toast('error', 'Main genre could not be saved');
    return libQ.resolve();
  }
  if (mapping.normalizeGenreName(name) === mapping.normalizeGenreName(mapping.OTHER_MAIN)) {
    this.toast('error', 'Other is reserved for unmapped genres');
    return libQ.resolve();
  }
  const next = mapping.cloneMap(this.map);
  next.mains[index].name = name;
  next.mains[index].subgenres = mapping.mergeSubgenreLines(this.map.mains[index].subgenres, data && data.subgenres);
  try {
    this.saveMap(next);
    this.toast('success', 'Saved ' + name + '. Reopen settings to refresh the page.');
  } catch (err) {
    this.toast('error', err.message);
  }
  return libQ.resolve();
};

ControllerGenreGroups.prototype.addMainGenre = function () {
  const next = mapping.cloneMap(this.map);
  let name = 'New genre';
  let n = 2;
  while (mapping.findMain(next, name)) {
    name = 'New genre ' + n;
    n += 1;
  }
  next.mains.push({ name: name, subgenres: [] });
  this.saveMap(next);
  this.toast('success', 'Added ' + name + '. Reopen settings to edit it.');
  return libQ.resolve();
};

ControllerGenreGroups.prototype.removeMainGenre = function (data) {
  const index = parseInt(data && data.index, 10);
  if (!Number.isFinite(index) || !this.map.mains[index]) {
    this.toast('error', 'Main genre could not be removed');
    return libQ.resolve();
  }
  const next = mapping.cloneMap(this.map);
  const removed = next.mains.splice(index, 1)[0];
  this.saveMap(next);
  this.toast('success', 'Removed ' + removed.name + '. Reopen settings to refresh the page.');
  return libQ.resolve();
};

ControllerGenreGroups.prototype.scanLibrary = function () {
  const self = this;
  const defer = libQ.defer();
  self.refreshLibraryGenres().then(function (genres) {
    const unmapped = mapping.unmappedGenres(self.map, genres);
    self.toast('success', unmapped.length ? (unmapped.length + ' unmapped genres. Reopen settings to see them.') : 'Every library genre is mapped.');
    defer.resolve();
  }).fail(function (err) {
    self.toast('error', 'Library scan failed');
    defer.resolve();
  });
  return defer.promise;
};

