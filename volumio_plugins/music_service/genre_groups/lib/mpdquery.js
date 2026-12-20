'use strict';

const mpd = require('mpd');
const cmd = mpd.cmd;

function escapeMpd(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function parseGenreList(msg) {
  const genres = [];
  String(msg || '').split('\n').forEach(function (line) {
    if (line.indexOf('Genre:') === 0) {
      const name = line.slice(6).trim();
      if (name && genres.indexOf(name) === -1) genres.push(name);
    }
  });
  return genres;
}

function readTag(lines, start, tag) {
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.indexOf('file:') === 0) return '';
    if (line.indexOf(tag) === 0) return line.slice(tag.length).trim();
  }
  return '';
}

function parseFind(msg) {
  const tracks = [];
  const lines = String(msg || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('file:') !== 0) continue;
    const file = lines[i].slice(5).trim();
    if (!file) continue;
    const artist = readTag(lines, i + 1, 'Artist:');
    const albumArtist = readTag(lines, i + 1, 'AlbumArtist:') || artist;
    const album = readTag(lines, i + 1, 'Album:');
    const title = readTag(lines, i + 1, 'Title:') || file.split('/').pop();
    const genre = readTag(lines, i + 1, 'Genre:');
    const time = parseInt(readTag(lines, i + 1, 'Time:'), 10);
    const track = readTag(lines, i + 1, 'Track:');
    tracks.push({
      file: file,
      artist: artist,
      albumArtist: albumArtist,
      album: album,
      title: title,
      genre: genre,
      duration: Number.isFinite(time) ? time : 0,
      track: track
    });
  }
  return tracks;
}

function connect() {
  return new Promise(function (resolve, reject) {
    const client = mpd.connect({ port: 6600, host: 'localhost' });
    let settled = false;
    client.on('ready', function () {
      if (settled) return;
      settled = true;
      resolve(client);
    });
    client.on('error', function (err) {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function send(client, command) {
  return new Promise(function (resolve, reject) {
    client.sendCommand(cmd(command, []), function (err, msg) {
      if (err) reject(err);
      else resolve(msg || '');
    });
  });
}

function close(client) {
  try {
    if (client && client.socket) client.socket.end();
  } catch (e) {}
}

function listGenres() {
  return connect().then(function (client) {
    return send(client, 'list genre').then(function (msg) {
      close(client);
      return parseGenreList(msg);
    }, function (err) {
      close(client);
      throw err;
    });
  });
}

function findGenre(genreName) {
  return connect().then(function (client) {
    return send(client, 'find genre "' + escapeMpd(genreName) + '"').then(function (msg) {
      close(client);
      return parseFind(msg);
    }, function (err) {
      close(client);
      throw err;
    });
  });
}

function findGenres(genreNames) {
  const names = genreNames || [];
  const byGenre = {};
  if (!names.length) return Promise.resolve(byGenre);
  return connect().then(function (client) {
    let chain = Promise.resolve();
    names.forEach(function (name) {
      chain = chain.then(function () {
        return send(client, 'find genre "' + escapeMpd(name) + '"').then(function (msg) {
          byGenre[name] = parseFind(msg);
        });
      });
    });
    return chain.then(function () {
      close(client);
      return byGenre;
    }, function (err) {
      close(client);
      throw err;
    });
  });
}

module.exports = {
  escapeMpd: escapeMpd,
  parseGenreList: parseGenreList,
  parseFind: parseFind,
  listGenres: listGenres,
  findGenre: findGenre,
  findGenres: findGenres
};
