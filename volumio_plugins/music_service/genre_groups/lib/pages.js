'use strict';

const uriLib = require('./uri');

function albumArt(mpdPlugin, tags, icon) {
  try {
    if (mpdPlugin && typeof mpdPlugin.getAlbumArt === 'function') {
      return mpdPlugin.getAlbumArt(tags || {}, undefined, icon || 'fa-tags');
    }
  } catch (e) {}
  return '/albumart?sourceicon=music_service/mpd/genreicon.png';
}

function displayArtist(track) {
  return track.albumArtist || track.artist || '';
}

function uniqueSorted(values) {
  const seen = {};
  const out = [];
  values.forEach(function (value) {
    if (!value || seen[value]) return;
    seen[value] = true;
    out.push(value);
  });
  out.sort(function (a, b) {
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
  return out;
}

function trackItem(mpdPlugin, track) {
  return {
    service: 'mpd',
    type: 'song',
    title: track.title,
    artist: track.artist,
    album: track.album,
    uri: 'music-library/' + track.file,
    albumart: albumArt(mpdPlugin, { artist: displayArtist(track), album: track.album }, 'fa-tags')
  };
}

function explodeTrack(mpdPlugin, track) {
  return {
    uri: 'music-library/' + track.file,
    service: 'mpd',
    name: track.title,
    title: track.title,
    artist: track.artist,
    album: track.album,
    type: 'track',
    tracknumber: 0,
    albumart: albumArt(mpdPlugin, { artist: displayArtist(track), album: track.album }),
    duration: track.duration,
    trackType: String(track.file || '').split('.').pop()
  };
}

function filterTracks(tracks, artist, album) {
  return (tracks || []).filter(function (track) {
    if (artist && displayArtist(track) !== artist && track.artist !== artist) return false;
    if (album && track.album !== album) return false;
    return true;
  });
}

function rootPage(mpdPlugin, mainNames) {
  return {
    navigation: {
      prev: { uri: '/' },
      lists: [{
        availableListViews: ['list'],
        items: mainNames.map(function (name) {
          return {
            service: 'mpd',
            type: 'folder',
            title: name,
            albumart: albumArt(mpdPlugin, {}, 'fa-tags'),
            uri: uriLib.genreUri(name)
          };
        })
      }]
    }
  };
}

function collectionPage(mpdPlugin, options) {
  const tracks = options.tracks || [];
  const lists = [];

  if (options.subgenres && options.subgenres.length) {
    lists.push({
      title: options.subgenreTitle || 'Sub-genres',
      availableListViews: ['list'],
      items: options.subgenres.map(function (name) {
        return {
          service: 'mpd',
          type: 'folder',
          title: name,
          albumart: albumArt(mpdPlugin, {}, 'fa-tags'),
          uri: uriLib.genreUri(options.main, name)
        };
      })
    });
  }

  const albums = [];
  const albumSeen = {};
  const artists = [];
  const artistSeen = {};
  tracks.forEach(function (track) {
    const artist = displayArtist(track);
    if (track.album && !albumSeen[artist + '\n' + track.album]) {
      albumSeen[artist + '\n' + track.album] = true;
      albums.push({
        service: 'mpd',
        type: 'folder',
        title: track.album,
        artist: artist,
        albumart: albumArt(mpdPlugin, { artist: artist, album: track.album }, 'fa-tags'),
        uri: uriLib.genreUri(options.main, options.libraryGenre || '', artist, track.album)
      });
    }
    if (artist && !artistSeen[artist]) {
      artistSeen[artist] = true;
      artists.push({
        service: 'mpd',
        type: 'folder',
        title: artist,
        albumart: albumArt(mpdPlugin, { artist: artist }, 'users'),
        uri: uriLib.genreUri(options.main, options.libraryGenre || '', artist)
      });
    }
  });

  lists.push({
    title: options.title + ' albums',
    availableListViews: ['list', 'grid'],
    items: albums
  });
  lists.push({
    title: options.title + ' artists',
    availableListViews: ['list', 'grid'],
    items: artists
  });

  return {
    navigation: {
      prev: { uri: options.prev },
      lists: lists
    }
  };
}

function artistPage(mpdPlugin, options) {
  const tracks = filterTracks(options.tracks, options.artist, '');
  const albums = [];
  const seen = {};
  tracks.forEach(function (track) {
    if (!track.album || seen[track.album]) return;
    seen[track.album] = true;
    albums.push({
      service: 'mpd',
      type: 'folder',
      title: track.album,
      artist: options.artist,
      albumart: albumArt(mpdPlugin, { artist: options.artist, album: track.album }, 'fa-tags'),
      uri: uriLib.genreUri(options.main, options.libraryGenre || '', options.artist, track.album)
    });
  });
  return {
    navigation: {
      prev: { uri: options.prev },
      lists: [
        {
          title: options.artist,
          availableListViews: ['list', 'grid'],
          items: albums
        },
        {
          title: options.artist,
          availableListViews: ['list'],
          items: tracks.map(function (track) { return trackItem(mpdPlugin, track); })
        }
      ]
    }
  };
}

function albumPage(mpdPlugin, options) {
  const tracks = filterTracks(options.tracks, options.artist, options.album);
  return {
    navigation: {
      prev: { uri: options.prev },
      lists: [{
        availableListViews: ['list'],
        items: tracks.map(function (track) { return trackItem(mpdPlugin, track); })
      }]
    }
  };
}

function searchLists(mpdPlugin, options) {
  const lists = [];
  const mains = options.mains || [];
  if (mains.length) {
    lists.push({
      title: 'Genres',
      availableListViews: ['list'],
      items: mains.map(function (name) {
        return {
          service: 'mpd',
          type: 'folder',
          title: name,
          albumart: albumArt(mpdPlugin, {}, 'fa-tags'),
          uri: uriLib.genreUri(name)
        };
      })
    });
  }

  const tracks = options.tracks || [];
  const albums = [];
  const seen = {};
  tracks.forEach(function (track) {
    const artist = displayArtist(track);
    const key = artist + '\n' + track.album;
    if (!track.album || seen[key]) return;
    seen[key] = true;
    albums.push({
      service: 'mpd',
      type: 'folder',
      title: track.album,
      artist: artist,
      album: '',
      uri: 'albums://' + uriLib.encodePart(artist) + '/' + uriLib.encodePart(track.album),
      albumart: albumArt(mpdPlugin, { artist: artist, album: track.album }, 'fa-tags')
    });
  });

  if (albums.length) {
    lists.push({
      title: 'Genre albums',
      availableListViews: ['list', 'grid'],
      items: albums.slice(0, options.albumLimit || 40)
    });
  }
  if (tracks.length) {
    lists.push({
      title: 'Genre tracks',
      availableListViews: ['list'],
      items: tracks.slice(0, options.trackLimit || 80).map(function (track) {
        return trackItem(mpdPlugin, track);
      })
    });
  }
  return lists;
}

module.exports = {
  albumArt: albumArt,
  displayArtist: displayArtist,
  uniqueSorted: uniqueSorted,
  filterTracks: filterTracks,
  explodeTrack: explodeTrack,
  rootPage: rootPage,
  collectionPage: collectionPage,
  artistPage: artistPage,
  albumPage: albumPage,
  searchLists: searchLists
};
