'use strict';

const http = require('http');
const os = require('os');
const mapping = require('./mapping');

const DEFAULT_PORT = 3091;
const PORT_TRIES = 10;
const MAX_BYTES = 1024 * 1024;

function lanAddress() {
  const nets = os.networkInterfaces();
  const preferred = ['eth0', 'wlan0', 'end0', 'enp1s0'];
  const names = preferred.concat(Object.keys(nets).filter(function (name) {
    return preferred.indexOf(name) === -1;
  }));
  for (let i = 0; i < names.length; i++) {
    const list = nets[names[i]] || [];
    for (let j = 0; j < list.length; j++) {
      const net = list[j];
      const family = net.family === 4 || net.family === 'IPv4';
      if (family && !net.internal && net.address) return net.address;
    }
  }
  return '127.0.0.1';
}

function boundaryFrom(contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(contentType || ''));
  if (!match) return '';
  return String(match[1] || match[2] || '').trim();
}

function readMultipartFile(buffer, contentType) {
  const boundary = boundaryFrom(contentType);
  if (!boundary) throw new Error('Choose a JSON file');
  const marker = Buffer.from('--' + boundary);
  let offset = buffer.indexOf(marker);
  while (offset !== -1) {
    let start = offset + marker.length;
    if (buffer[start] === 45 && buffer[start + 1] === 45) break;
    if (buffer[start] === 13 && buffer[start + 1] === 10) start += 2;
    const headerEnd = buffer.indexOf('\r\n\r\n', start);
    if (headerEnd === -1) break;
    const headers = buffer.slice(start, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const next = buffer.indexOf(marker, bodyStart);
    if (next === -1) break;
    let bodyEnd = next;
    if (bodyEnd >= 2 && buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) bodyEnd -= 2;
    if (/filename=/i.test(headers)) {
      const quoted = /filename="([^"]*)"/i.exec(headers);
      const bare = /filename=([^;\r\n]+)/i.exec(headers);
      const filename = String((quoted && quoted[1]) || (bare && bare[1]) || '').trim();
      if (!filename) throw new Error('Choose a JSON file');
      return buffer.slice(bodyStart, bodyEnd);
    }
    offset = next;
  }
  throw new Error('Choose a JSON file');
}

function parseMapText(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) throw new Error('The file is empty');
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error('The file is not valid JSON');
  }
  mapping.validateMap(parsed);
  return parsed;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pageHtml(message, isError) {
  const note = message
    ? '<p class="' + (isError ? 'error' : 'ok') + '">' + escapeHtml(message) + '</p>'
    : '';
  return '<!DOCTYPE html>\n' +
    '<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Genre Groups mapping</title>' +
    '<style>' +
    'body{font-family:sans-serif;max-width:36rem;margin:2rem auto;padding:0 1rem;line-height:1.4;color:#222}' +
    'a.button,button{display:inline-block;margin:.4rem 0;padding:.45rem .8rem;background:#2c6bed;color:#fff;border:0;border-radius:4px;text-decoration:none;cursor:pointer}' +
    '.ok{color:#176b2c}.error{color:#a32020}' +
    '</style></head><body>' +
    '<h1>Genre Groups mapping</h1>' +
    note +
    '<p><a class="button" href="/genre-map.json">Download genre-map.json</a></p>' +
    '<form method="post" action="/upload" enctype="multipart/form-data">' +
    '<p><label for="mapping">Upload a mapping file</label></p>' +
    '<p><input id="mapping" type="file" name="mapping" accept="application/json,.json" required></p>' +
    '<p><button type="submit">Upload</button></p>' +
    '</form>' +
    '<p>After a successful upload, reopen the Genre Groups settings page.</p>' +
    '</body></html>\n';
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let settled = false;
    function fail(err) {
      if (settled) return;
      settled = true;
      reject(err);
    }
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > limit) {
        fail(new Error('The file is larger than 1 MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', fail);
  });
}

function send(res, status, headers, body, headOnly) {
  res.writeHead(status, headers);
  res.end(headOnly ? undefined : body);
}

function sendPage(res, status, message, isError, headOnly) {
  const body = pageHtml(message, isError);
  send(res, status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  }, body, headOnly);
}

function requestPath(url) {
  const raw = String(url || '/').split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch (err) {
    return raw;
  }
}

function createTransferServer(options) {
  const opts = options || {};
  const getMap = opts.getMap;
  const saveMap = opts.saveMap;
  const bindAddress = opts.bindAddress || '0.0.0.0';

  function applyUpload(text) {
    const parsed = parseMapText(text);
    saveMap(parsed);
    if (typeof opts.onImported === 'function') opts.onImported();
    return parsed;
  }

  const server = http.createServer(function (req, res) {
    const pathname = requestPath(req.url);
    const headOnly = req.method === 'HEAD';
    if ((req.method === 'GET' || headOnly) && (pathname === '/' || pathname === '/upload')) {
      sendPage(res, 200, '', false, headOnly);
      return;
    }
    if ((req.method === 'GET' || headOnly) && pathname === '/genre-map.json') {
      const body = JSON.stringify(getMap(), null, 2) + '\n';
      send(res, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="genre-map.json"',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body)
      }, body, headOnly);
      return;
    }
    if (req.method === 'POST' && pathname === '/upload') {
      readBody(req, MAX_BYTES).then(function (body) {
        const type = String(req.headers['content-type'] || '');
        let text;
        if (type.indexOf('multipart/form-data') !== -1) {
          text = readMultipartFile(body, type).toString('utf8');
        } else {
          text = body.toString('utf8');
        }
        applyUpload(text);
        sendPage(res, 200, 'Mapping imported. Reopen the Genre Groups settings page.', false);
      }).catch(function (err) {
        const message = err && err.message ? err.message : 'Import failed';
        if (typeof opts.onImportFailed === 'function') opts.onImportFailed(message);
        sendPage(res, 400, 'Import failed: ' + message, true);
      });
      return;
    }
    send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found');
  });

  function listen(startPort) {
    const first = startPort === 0 ? 0 : (startPort || DEFAULT_PORT);
    return new Promise(function (resolve, reject) {
      let port = first;
      let attempts = 0;
      function tryListen() {
        function onError(err) {
          server.removeListener('listening', onListening);
          if (first !== 0 && err && err.code === 'EADDRINUSE' && attempts < PORT_TRIES - 1) {
            attempts += 1;
            port += 1;
            tryListen();
            return;
          }
          reject(err);
        }
        function onListening() {
          server.removeListener('error', onError);
          const address = server.address();
          resolve(address && address.port ? address.port : port);
        }
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, bindAddress);
      }
      tryListen();
    });
  }

  function close() {
    return new Promise(function (resolve) {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(function () { resolve(); });
    });
  }

  return {
    server: server,
    listen: listen,
    close: close
  };
}

module.exports = {
  DEFAULT_PORT: DEFAULT_PORT,
  MAX_BYTES: MAX_BYTES,
  lanAddress: lanAddress,
  readMultipartFile: readMultipartFile,
  parseMapText: parseMapText,
  createTransferServer: createTransferServer
};
