'use strict';

const OTHER_MAIN = 'Other';

function normalizeGenreName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, '');
}

function cloneMap(map) {
  return JSON.parse(JSON.stringify(map));
}

function emptyMap() {
  return { version: 1, mains: [] };
}

function subgenreName(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry;
  return String(entry.name || '');
}

function subgenreAlso(entry) {
  if (!entry || typeof entry === 'string' || !Array.isArray(entry.also)) return [];
  return entry.also.map(function (name) { return String(name); }).filter(Boolean);
}

function findMain(map, name) {
  const wanted = normalizeGenreName(name);
  if (!wanted || !map || !Array.isArray(map.mains)) return null;
  for (let i = 0; i < map.mains.length; i++) {
    if (normalizeGenreName(map.mains[i].name) === wanted) return map.mains[i];
  }
  return null;
}

function findSubgenre(map, libraryGenre) {
  const wanted = String(libraryGenre || '');
  const wantedNorm = normalizeGenreName(wanted);
  if (!wantedNorm || !map || !Array.isArray(map.mains)) return null;
  let fallback = null;
  for (let i = 0; i < map.mains.length; i++) {
    const main = map.mains[i];
    const subs = main.subgenres || [];
    for (let j = 0; j < subs.length; j++) {
      const name = subgenreName(subs[j]);
      if (name === wanted) {
        return { main: main, entry: subs[j], name: name };
      }
      if (!fallback && normalizeGenreName(name) === wantedNorm) {
        fallback = { main: main, entry: subs[j], name: name };
      }
    }
  }
  return fallback;
}

function mainsForLibraryGenre(map, libraryGenre) {
  const found = findSubgenre(map, libraryGenre);
  if (!found) return [];
  const names = [found.main.name];
  subgenreAlso(found.entry).forEach(function (extra) {
    const main = findMain(map, extra);
    if (main && names.indexOf(main.name) === -1) names.push(main.name);
  });
  return names;
}

function libraryGenresForMain(map, mainName, libraryGenres) {
  const main = findMain(map, mainName);
  if (!main) return [];
  const present = Array.isArray(libraryGenres) ? libraryGenres : null;
  const matched = [];
  const seen = {};

  function consider(libraryGenre) {
    if (!libraryGenre || seen[libraryGenre]) return;
    const mains = mainsForLibraryGenre(map, libraryGenre);
    if (mains.indexOf(main.name) === -1) return;
    seen[libraryGenre] = true;
    matched.push(libraryGenre);
  }

  if (present) {
    present.forEach(consider);
  } else {
    (main.subgenres || []).forEach(function (entry) {
      consider(subgenreName(entry));
    });
    (map.mains || []).forEach(function (other) {
      (other.subgenres || []).forEach(function (entry) {
        if (subgenreAlso(entry).some(function (extra) {
          return normalizeGenreName(extra) === normalizeGenreName(main.name);
        })) {
          consider(subgenreName(entry));
        }
      });
    });
  }
  return matched;
}

function unmappedGenres(map, libraryGenres) {
  return (libraryGenres || []).filter(function (genre) {
    return mainsForLibraryGenre(map, genre).length === 0;
  });
}

function mappedLibraryGenres(map, libraryGenres, mainName) {
  if (normalizeGenreName(mainName) === normalizeGenreName(OTHER_MAIN)) {
    return unmappedGenres(map, libraryGenres);
  }
  return libraryGenresForMain(map, mainName, libraryGenres);
}

function queryMatchesName(queryNorm, name) {
  const nameNorm = normalizeGenreName(name);
  if (!queryNorm || !nameNorm) return false;
  if (queryNorm === nameNorm) return true;
  if (queryNorm.length < 3) return false;
  return nameNorm.indexOf(queryNorm) !== -1;
}

function genresMatchingQuery(map, libraryGenres, query) {
  const queryNorm = normalizeGenreName(query);
  const result = {
    mains: [],
    libraryGenres: [],
    exactMain: null
  };
  if (!queryNorm) return result;

  const mains = (map && map.mains) || [];
  mains.forEach(function (main) {
    if (normalizeGenreName(main.name) === queryNorm) result.exactMain = main.name;
    if (queryMatchesName(queryNorm, main.name) && result.mains.indexOf(main.name) === -1) {
      result.mains.push(main.name);
    }
  });

  const genres = libraryGenres || [];
  genres.forEach(function (genre) {
    const mainsForGenre = mainsForLibraryGenre(map, genre);
    const primary = findSubgenre(map, genre);
    let hit = queryMatchesName(queryNorm, genre);
    if (!hit && primary && queryMatchesName(queryNorm, primary.main.name)) hit = true;
    if (!hit) {
      hit = mainsForGenre.some(function (mainName) {
        return queryMatchesName(queryNorm, mainName);
      });
    }
    if (hit && result.libraryGenres.indexOf(genre) === -1) result.libraryGenres.push(genre);
  });

  if (result.exactMain) {
    mappedLibraryGenres(map, genres, result.exactMain).forEach(function (genre) {
      if (result.libraryGenres.indexOf(genre) === -1) result.libraryGenres.push(genre);
    });
    if (result.mains.indexOf(result.exactMain) === -1) result.mains.unshift(result.exactMain);
  }

  return result;
}

function parseSubgenreLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(function (line) { return line.trim(); })
    .filter(Boolean)
    .map(function (name) { return { name: name }; });
}

function formatSubgenreLines(subgenres) {
  return (subgenres || []).map(subgenreName).filter(Boolean).join('\n');
}

function mergeSubgenreLines(previous, text) {
  const previousByName = {};
  (previous || []).forEach(function (entry) {
    previousByName[subgenreName(entry)] = entry;
  });
  return parseSubgenreLines(text).map(function (entry) {
    const old = previousByName[entry.name];
    const also = subgenreAlso(old);
    if (!also.length) return { name: entry.name };
    return { name: entry.name, also: also };
  });
}

function validateMap(map) {
  if (!map || typeof map !== 'object' || !Array.isArray(map.mains)) {
    throw new Error('Genre map must contain a mains array');
  }
  const seenMain = {};
  map.mains.forEach(function (main) {
    if (!main || !String(main.name || '').trim()) throw new Error('Each main genre needs a name');
    const key = normalizeGenreName(main.name);
    if (seenMain[key]) throw new Error('Duplicate main genre: ' + main.name);
    seenMain[key] = true;
    if (normalizeGenreName(main.name) === normalizeGenreName(OTHER_MAIN)) {
      throw new Error('Other is reserved for unmapped genres');
    }
    if (!Array.isArray(main.subgenres)) throw new Error('Main genre ' + main.name + ' needs a subgenres array');
  });
  return true;
}

module.exports = {
  OTHER_MAIN: OTHER_MAIN,
  normalizeGenreName: normalizeGenreName,
  cloneMap: cloneMap,
  emptyMap: emptyMap,
  subgenreName: subgenreName,
  subgenreAlso: subgenreAlso,
  findMain: findMain,
  findSubgenre: findSubgenre,
  mainsForLibraryGenre: mainsForLibraryGenre,
  libraryGenresForMain: libraryGenresForMain,
  unmappedGenres: unmappedGenres,
  mappedLibraryGenres: mappedLibraryGenres,
  genresMatchingQuery: genresMatchingQuery,
  parseSubgenreLines: parseSubgenreLines,
  formatSubgenreLines: formatSubgenreLines,
  mergeSubgenreLines: mergeSubgenreLines,
  validateMap: validateMap
};
