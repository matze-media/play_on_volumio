'use strict';

const mapping = require('./mapping');

function decodePart(value) {
  const text = String(value || '');
  try {
    return decodeURIComponent(text);
  } catch (e) {
    return text;
  }
}

function encodePart(value) {
  return encodeURIComponent(String(value || ''));
}

function genreUri(mainName, libraryGenre, artist, album) {
  let uri = 'genres://' + encodePart(mainName);
  if (libraryGenre) uri += '/~/' + encodePart(libraryGenre);
  else if (artist || album) uri += '/~';
  if (artist) uri += '/' + encodePart(artist);
  if (album) uri += '/' + encodePart(album);
  return uri;
}

function knownNames(map, libraryGenres) {
  const names = [mapping.OTHER_MAIN];
  ((map && map.mains) || []).forEach(function (main) {
    if (main && main.name) names.push(main.name);
  });
  (libraryGenres || []).forEach(function (genre) {
    if (genre && names.indexOf(genre) === -1) names.push(genre);
  });
  ((map && map.mains) || []).forEach(function (main) {
    (main.subgenres || []).forEach(function (entry) {
      const name = mapping.subgenreName(entry);
      if (name && names.indexOf(name) === -1) names.push(name);
    });
  });
  return names;
}

function longestName(remainder, names) {
  let best = null;
  (names || []).forEach(function (name) {
    if (!name) return;
    const encoded = encodePart(name);
    const candidates = [name, encoded, decodePart(name)];
    candidates.forEach(function (candidate) {
      if (!candidate) return;
      if (remainder === candidate || remainder.indexOf(candidate + '/') === 0) {
        if (!best || candidate.length > best.length) best = name;
      }
    });
  });
  return best;
}

function splitRemainder(remainder, name) {
  const encoded = encodePart(name);
  if (remainder === name || remainder === encoded) return '';
  if (remainder.indexOf(name + '/') === 0) return remainder.slice(name.length + 1);
  if (remainder.indexOf(encoded + '/') === 0) return remainder.slice(encoded.length + 1);
  return null;
}

function parseGenreUri(uri, map, libraryGenres) {
  const raw = String(uri || '');
  if (raw === 'genres://' || raw === 'genres:///') {
    return { kind: 'root' };
  }
  if (raw.indexOf('genres://') !== 0) return null;

  let rest = raw.slice('genres://'.length);
  if (!rest) return { kind: 'root' };

  const names = knownNames(map, libraryGenres);
  const mainName = longestName(rest, names.filter(function (name) {
    return name === mapping.OTHER_MAIN || mapping.findMain(map, name);
  }));
  if (!mainName) {
    const libraryGenre = longestName(rest, libraryGenres || []);
    if (!libraryGenre) return { kind: 'unknown', rest: rest };
    const tail = splitRemainder(rest, libraryGenre) || '';
    const parts = tail ? tail.split('/') : [];
    return {
      kind: parts.length >= 2 ? 'album' : (parts.length === 1 ? 'artist' : 'library'),
      main: null,
      libraryGenre: libraryGenre,
      artist: parts[0] ? decodePart(parts[0]) : '',
      album: parts[1] ? decodePart(parts.slice(1).join('/')) : '',
      legacy: true
    };
  }

  const afterMain = splitRemainder(rest, mainName);
  if (afterMain === '') {
    return { kind: 'main', main: mainName };
  }

  let libraryGenre = '';
  let tail = afterMain;
  if (afterMain === '~' || afterMain.indexOf('~/') === 0) {
    tail = afterMain === '~' ? '' : afterMain.slice(2);
    if (tail) {
      libraryGenre = longestName(tail, names) || '';
      if (libraryGenre) tail = splitRemainder(tail, libraryGenre) || '';
      else {
        const slash = tail.indexOf('/');
        libraryGenre = decodePart(slash === -1 ? tail : tail.slice(0, slash));
        tail = slash === -1 ? '' : tail.slice(slash + 1);
      }
    }
  }

  const parts = tail ? tail.split('/').filter(function (part, index, all) {
    return !(part === '' && index === all.length - 1);
  }) : [];

  if (!libraryGenre && !parts.length) {
    return { kind: 'main', main: mainName };
  }
  if (parts.length >= 2) {
    return {
      kind: 'album',
      main: mainName,
      libraryGenre: libraryGenre,
      artist: decodePart(parts[0]),
      album: decodePart(parts.slice(1).join('/'))
    };
  }
  if (parts.length === 1) {
    return {
      kind: 'artist',
      main: mainName,
      libraryGenre: libraryGenre,
      artist: decodePart(parts[0]),
      album: ''
    };
  }
  return {
    kind: 'library',
    main: mainName,
    libraryGenre: libraryGenre,
    artist: '',
    album: ''
  };
}

module.exports = {
  decodePart: decodePart,
  encodePart: encodePart,
  genreUri: genreUri,
  parseGenreUri: parseGenreUri,
  longestName: longestName
};
