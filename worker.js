import http from 'node:http';

const { IncomingMessage, ServerResponse } = http;

// CJS bundle chạy trong Worker không có __dirname/__filename.
globalThis.__dirname = '.';
globalThis.__filename = './worker.js';

let app = null;

function applyEnv(env = {}) {
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') process.env[key] = value;
  }
  // server/app.js dùng cờ này để bỏ qua express.static (fs không có trong Worker)
  // và chờ persistNow() trước khi trả response.
  process.env.VERCEL = '1';
}

function makeNodeRequest(request) {
  const url = new URL(request.url);
  const req = new IncomingMessage(null);

  const headers = {};
  const rawHeaders = [];
  for (const [key, value] of request.headers) {
    headers[key.toLowerCase()] = value;
    rawHeaders.push(key, value);
  }

  req.headers = headers;
  req.rawHeaders = rawHeaders;
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.httpVersion = '1.1';
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;
  req.complete = true;
  const socket = {
    remoteAddress: request.headers.get('cf-connecting-ip') || '127.0.0.1',
    encrypted: url.protocol === 'https:'
  };
  Object.defineProperty(req, 'socket', { value: socket, configurable: true });
  Object.defineProperty(req, 'connection', { value: socket, configurable: true });

  return req;
}

function makeNodeResponse(req) {
  const res = new ServerResponse(req);
  const chunks = [];
  const headers = new Headers();

  const addHeader = (name, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, String(item));
    } else {
      headers.set(name, String(value));
    }
  };

  res.setHeader = (name, value) => {
    addHeader(name, value);
    return res;
  };
  res.getHeader = (name) => headers.get(name) ?? undefined;
  res.getHeaders = () => Object.fromEntries(headers.entries());
  res.getHeaderNames = () => [...headers.keys()];
  res.hasHeader = (name) => headers.has(name);
  res.removeHeader = (name) => {
    headers.delete(name);
    return res;
  };
  res.flushHeaders = () => {};

  res.writeHead = (statusCode, reason, obj) => {
    if (typeof statusCode === 'number') res.statusCode = statusCode;
    else if (statusCode && typeof statusCode === 'object') obj = statusCode;

    if (reason && typeof reason === 'object') obj = reason;
    if (obj) {
      for (const [key, value] of Object.entries(obj)) addHeader(key, value);
    }
    return res;
  };

  res.write = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
    }
    if (typeof callback === 'function') callback();
    return true;
  };

  res.end = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
    }
    if (typeof callback === 'function') callback();
    if (!res.headersSent) res.writeHead(res.statusCode);
    res.emit('finish');
    return res;
  };

  return { res, chunks, headers };
}

async function runExpress(request) {
  const req = makeNodeRequest(request);
  const { res, chunks, headers } = makeNodeResponse(req);

  const body = request.body ? Buffer.from(await request.arrayBuffer()) : Buffer.alloc(0);

  const done = new Promise((resolve) => {
    res.once('finish', resolve);
    res.once('close', resolve);
  });

  Promise.resolve()
    .then(() => app(req, res))
    .catch((error) => {
      console.error('[worker] express error:', error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Lỗi máy chủ' }));
      } else {
        res.end();
      }
    });

  if (body.length) req.push(body);
  req.push(null);

  await done;
  return new Response(Buffer.concat(chunks), {
    status: res.statusCode,
    statusText: res.statusMessage || undefined,
    headers
  });
}

async function serveAsset(request, env) {
  if (!env.ASSETS || !['GET', 'HEAD'].includes(request.method)) return null;

  const url = new URL(request.url);
  let response = await env.ASSETS.fetch(new Request(url, request));
  if (response.status === 404 && !url.pathname.includes('.')) {
    const indexUrl = new URL('/index.html', url);
    response = await env.ASSETS.fetch(new Request(indexUrl, request));
  }
  return response;
}

export default {
  async fetch(request, env) {
    applyEnv(env);
    if (!app) {
      const module = await import('./server/app.js');
      app = module.default || module;
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api') && !url.pathname.startsWith('/uploads/')) {
      const asset = await serveAsset(request, env);
      if (asset && asset.status !== 404) return asset;
    }

    return runExpress(request);
  }
};
