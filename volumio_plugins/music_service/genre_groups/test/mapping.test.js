'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mapping = require('../lib/mapping');
const uriLib = require('../lib/uri');
const mpdquery = require('../lib/mpdquery');

const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'defaults', 'genre-map.json'), 'utf8'));
const libraryGenres = fs.readFileSync(path.join(__dirname, 'fixtures', 'genres.txt'), 'utf8')
  .split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);

test('default map validates and covers every library genre', function () {
  mapping.validateMap(map);
  assert.equal(map.mains.length, 23);
  const unmapped = mapping.unmappedGenres(map, libraryGenres);
  assert.deepEqual(unmapped.sort(), [
    '(12)Other', 'General Unclassifiable', 'Genre', 'Instrumental', 'Memory', 'Misc',
    'Miscellaneous', 'Modern', 'One Little Indian', 'Other', 'Revival', 'Sconosciuto',
    'Unbekannt', 'Unknown', 'Vocal'
  ].sort());
  libraryGenres.forEach(function (genre) {
    if (unmapped.indexOf(genre) !== -1) return;
    assert.ok(mapping.mainsForLibraryGenre(map, genre).length >= 1, genre);
  });
});

test('Hip Hop and Hip-Hop normalize to the same name', function () {
  assert.equal(mapping.normalizeGenreName('Hip Hop'), mapping.normalizeGenreName('Hip-Hop'));
  assert.equal(mapping.normalizeGenreName('hip-Hop'), mapping.normalizeGenreName('Hip Hop'));
});

test('main genre Hip Hop includes rap sub-genres and the slash name', function () {
  const genres = mapping.libraryGenresForMain(map, 'Hip Hop', libraryGenres);
  ['Hip-Hop', 'Rap', 'Hip Hop/rap', 'Хип-хоп', 'Alternative Hip-Hop'].forEach(function (name) {
    assert.ok(genres.indexOf(name) !== -1, name);
  });
});

test('compound genre is findable under every named main genre', function () {
  assert.deepEqual(mapping.mainsForLibraryGenre(map, 'Hip-Hop, R&B'), ['Hip Hop', 'R&B, Soul & Funk']);
  const rnb = mapping.libraryGenresForMain(map, 'R&B, Soul & Funk', libraryGenres);
  assert.ok(rnb.indexOf('Hip-Hop, R&B') !== -1);
  assert.ok(rnb.indexOf('Jazz; R&B') !== -1);
});

test('search for Hip Hop expands to sub-genres', function () {
  const matched = mapping.genresMatchingQuery(map, libraryGenres, 'Hip Hop');
  assert.equal(matched.exactMain, 'Hip Hop');
  assert.ok(matched.libraryGenres.indexOf('Hip-Hop') !== -1);
  assert.ok(matched.libraryGenres.indexOf('Rap') !== -1);
  assert.ok(matched.libraryGenres.indexOf('Hip Hop/rap') !== -1);
});

test('genre URI keeps a slash inside the library genre', function () {
  const uri = uriLib.genreUri('Hip Hop', 'Hip Hop/rap', 'Artist', 'Album');
  assert.equal(uri, 'genres://Hip%20Hop/~/Hip%20Hop%2Frap/Artist/Album');
  const parsed = uriLib.parseGenreUri(uri, map, libraryGenres);
  assert.equal(parsed.kind, 'album');
  assert.equal(parsed.main, 'Hip Hop');
  assert.equal(parsed.libraryGenre, 'Hip Hop/rap');
  assert.equal(parsed.artist, 'Artist');
  assert.equal(parsed.album, 'Album');

  const decoded = uriLib.parseGenreUri('genres://Hip Hop/~/Hip Hop/rap', map, libraryGenres);
  assert.equal(decoded.kind, 'library');
  assert.equal(decoded.libraryGenre, 'Hip Hop/rap');
});

test('main genre URI and Other URI parse', function () {
  assert.deepEqual(uriLib.parseGenreUri('genres://', map, libraryGenres), { kind: 'root' });
  const main = uriLib.parseGenreUri('genres://Hip%20Hop', map, libraryGenres);
  assert.equal(main.kind, 'main');
  assert.equal(main.main, 'Hip Hop');
  const other = uriLib.parseGenreUri('genres://Other/~/Unknown', map, libraryGenres);
  assert.equal(other.kind, 'library');
  assert.equal(other.main, 'Other');
  assert.equal(other.libraryGenre, 'Unknown');
});

test('MPD find parser reads track fields', function () {
  const tracks = mpdquery.parseFind([
    'file: NAS/song.flac',
    'Artist: A',
    'AlbumArtist: AA',
    'Album: LP',
    'Title: Song',
    'Genre: Hip-Hop',
    'Time: 12',
    ''
  ].join('\n'));
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].file, 'NAS/song.flac');
  assert.equal(tracks[0].albumArtist, 'AA');
  assert.equal(tracks[0].title, 'Song');
  assert.equal(mpdquery.parseGenreList('Genre: Rap\nGenre: \nGenre: Hip-Hop\n').join(','), 'Rap,Hip-Hop');
});

test('saving sub-genre lines keeps extra main genres for names that stay', function () {
  const merged = mapping.mergeSubgenreLines(
    [{ name: 'Hip-Hop, R&B', also: ['R&B, Soul & Funk'] }, { name: 'Rap' }],
    'Hip-Hop, R&B\nPop Rap\n'
  );
  assert.deepEqual(merged, [
    { name: 'Hip-Hop, R&B', also: ['R&B, Soul & Funk'] },
    { name: 'Pop Rap' }
  ]);
  assert.equal(mapping.formatSubgenreLines(merged), 'Hip-Hop, R&B\nPop Rap');
});
