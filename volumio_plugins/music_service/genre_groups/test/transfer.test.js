'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mapping = require('../lib/mapping');
const transfer = require('../lib/transfer');

function request(port, options, body) {
  return new Promise(function (resolve, reject) {
    const req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: options.path,
      method: options.method || 'GET',
      headers: options.headers || {}
    }, function (res) {
      const chunks = [];
      res.on('data', function (chunk) { chunks.push(chunk); });
      res.on('end', function () {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function multipartBody(filename, contents) {
  const boundary = '----GenreGroupsTest';
  const body = Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="mapping"; filename="' + filename + '"\r\n' +
    'Content-Type: application/json\r\n\r\n' +
    contents + '\r\n' +
    '--' + boundary + '--\r\n'
  );
  return {
    boundary: boundary,
    body: body
  };
}

test('multipart upload keeps the JSON file bytes', function () {
  const packed = multipartBody('genre-map.json', '{"version":1,"mains":[]}');
  const file = transfer.readMultipartFile(packed.body, 'multipart/form-data; boundary=' + packed.boundary);
  assert.equal(file.toString('utf8'), '{"version":1,"mains":[]}');
});

test('mapping download and upload replace the saved map', async function () {
  let current = { version: 1, mains: [{ name: 'Hip Hop', subgenres: [{ name: 'Rap' }] }] };
  const server = transfer.createTransferServer({
    bindAddress: '127.0.0.1',
    getMap: function () { return current; },
    saveMap: function (map) { current = map; }
  });
  const port = await server.listen(0);
  try {
    const page = await request(port, { path: '/' });
    assert.equal(page.status, 200);
    assert.match(page.body, /type="file"/);
    assert.match(page.body, /Download genre-map.json/);

    const download = await request(port, { path: '/genre-map.json' });
    assert.equal(download.status, 200);
    assert.match(download.headers['content-disposition'], /attachment; filename="genre-map.json"/);
    assert.deepEqual(JSON.parse(download.body), current);

    const head = await request(port, { path: '/genre-map.json', method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
    assert.match(head.headers['content-disposition'], /attachment; filename="genre-map.json"/);

    const next = { version: 1, mains: [{ name: 'Jazz', subgenres: [{ name: 'Bebop' }] }] };
    const packed = multipartBody('genre-map.json', JSON.stringify(next));
    const uploaded = await request(port, {
      path: '/upload',
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=' + packed.boundary,
        'Content-Length': packed.body.length
      }
    }, packed.body);
    assert.equal(uploaded.status, 200);
    assert.match(uploaded.body, /Mapping imported/);
    assert.deepEqual(current, next);

    const rejected = await request(port, {
      path: '/upload',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, '{"mains":[{"name":"Other","subgenres":[]}]}');
    assert.equal(rejected.status, 400);
    assert.match(rejected.body, /Other is reserved/);
    assert.deepEqual(current, next);
    mapping.validateMap(current);
  } finally {
    await server.close();
  }
});
