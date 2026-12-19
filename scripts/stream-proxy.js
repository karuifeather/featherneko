#!/usr/bin/env node
/**
 * Local dev proxy:
 * - /proxy?url=...&referer=...&origin=... : HLS/m3u8 & MP4 stream proxy with dynamic referer + playlist rewriting
 * - /nyaa?... : Nyaa.si search CORS bypass
 * - /torrent-fetch?url=... : Allowed torrent indexers CORS bypass
 * - /direct-fetch?url=... : Direct anime streaming provider fetch/POST CORS + header bypass
 * - /realdebrid/*, /alldebrid/*, /torbox/*, /premiumize/* : Debrid API CORS proxies
 *
 * Usage: node scripts/stream-proxy.js
 */

const http = require('http');
const https = require('https');
const url = require('url');

const PORT = parseInt(process.env.STREAM_PROXY_PORT || '3333', 10);
const REFERER = process.env.STREAM_REFERER || '';
const ORIGIN = process.env.STREAM_ORIGIN || '';
const USER_AGENT =
  process.env.STREAM_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const NYAA_USER_AGENT =
  process.env.NYAA_USER_AGENT ||
  'Mozilla/5.0 (compatible; Featherneko/1.0)';

const TORRENT_FETCH_HOSTS = new Set([
  'nyaa.si',
  'feed.animetosho.org',
  'animetosho.org',
  'subsplease.org',
  'www.tokyotosho.info',
  'tokyotosho.info',
  'apibay.org',
  'thepiratebay.org',
  'anidex.info',
  'www.anidex.info',
  'www.limetorrents.lol',
  'limetorrents.lol',
  'www.limetorrents.fun',
  'limetorrents.fun',
  'torrentgalaxy.to',
  'www.torrentgalaxy.to',
  'eztv.re',
  'kickasstorrents.to',
  'www.kickasstorrents.to',
  'katcr.co',
  'kick4ss.com',
  'www.magnetdl.com',
  'magnetdl.com',
  'rutracker.org',
  'rutracker.net',
]);

const API_PROXY_ROUTES = [
  { prefix: '/realdebrid', targetBase: 'https://api.real-debrid.com/rest/1.0', requireBearer: true },
  { prefix: '/alldebrid', targetBase: 'https://api.alldebrid.com', requireBearer: true },
  { prefix: '/torbox', targetBase: 'https://api.torbox.app', requireBearer: false },
  { prefix: '/premiumize', targetBase: 'https://www.premiumize.me/api', requireBearer: false },
];

const FORWARDABLE_DIRECT_HEADERS = new Set([
  'accept',
  'authorization',
  'content-type',
  'cookie',
  'origin',
  'referer',
  'x-aa-boot',
  'x-build-id',
  'x-csrf-token',
  'x-livewire',
  'x-requested-with',
]);

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^0\./.test(host)) return true;
  if (/^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) {
    const second = parseInt(m172[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd|fe80)/i.test(host)) return true;
  return false;
}

function validateExternalUrl(rawUrl) {
  const u = new URL(rawUrl);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http/https URLs are supported');
  }
  if (isPrivateOrLocalHost(u.hostname)) {
    throw new Error('Private or loopback hosts are blocked');
  }
  return u;
}

/**
 * Extract the target URL from `url.parse(..., true).query.url` without
 * double-decoding `%XX` tokens in signed upstream query parameters.
 */
function parseTargetUrlParam(rawUrl) {
  const first = Array.isArray(rawUrl) ? rawUrl[0] : rawUrl;
  const value = String(first ?? '').trim();
  if (!value) {
    throw new Error('Missing url query parameter');
  }
  return /^https?%3A/i.test(value) ? decodeURIComponent(value) : value;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function forwardHttpRequest(method, targetUrl, headers, body, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many redirects'));
  }
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers,
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          method !== 'HEAD'
        ) {
          const next = new URL(res.headers.location, targetUrl).href;
          return forwardHttpRequest(method, next, { ...headers, Host: new URL(next).host }, body, redirectCount + 1)
            .then(resolve)
            .catch(reject);
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode || 502,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );
    req.on('error', reject);
    if (body && body.length && method !== 'GET' && method !== 'HEAD') {
      req.write(body);
    }
    req.end();
  });
}

function openHttpStream(targetUrl, headers, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many redirects'));
  }
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(targetUrl, { headers }, (upstreamRes) => {
      if (
        upstreamRes.statusCode >= 300 &&
        upstreamRes.statusCode < 400 &&
        upstreamRes.headers.location
      ) {
        upstreamRes.resume();
        const next = new URL(upstreamRes.headers.location, targetUrl).href;
        return openHttpStream(next, { ...headers, Host: new URL(next).host }, redirectCount + 1)
          .then(resolve)
          .catch(reject);
      }
      resolve({ upstreamRes, finalUrl: targetUrl });
    });
    req.on('error', reject);
  });
}

function resolveUrl(baseUrl, line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return trimmed;
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed;
  }
}

function buildProxyLink(proxyBase, targetUrl, extraQuery) {
  return `${proxyBase}${encodeURIComponent(targetUrl)}${extraQuery || ''}`;
}

function rewriteM3u8(playlistBody, baseUrl, proxyBase, extraQuery = '') {
  const base = baseUrl.replace(/\/[^/]*$/, '/');
  const lines = playlistBody.split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) {
      const rewrittenTag = line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
        const abs = resolveUrl(baseUrl, uri);
        return `URI="${buildProxyLink(proxyBase, abs, extraQuery)}"`;
      });
      out.push(rewrittenTag);
      continue;
    }
    const absolute = resolveUrl(base, trimmed);
    out.push(buildProxyLink(proxyBase, absolute, extraQuery));
  }
  return out.join('\n');
}

function corsHeaders(origin, api = false) {
  const o = origin || '*';
  return {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Methods': api ? 'GET, POST, PUT, DELETE, OPTIONS' : 'GET, POST, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': api
      ? 'Content-Type, Authorization'
      : 'Content-Type, Authorization, Range, x-proxy-headers',
    'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, x-proxy-set-cookie',
  };
}

async function handleApiProxy(req, res, parsed, origin, route) {
  let subPath = parsed.pathname.slice(route.prefix.length);
  if (!subPath) subPath = '/';
  if (!subPath.startsWith('/')) subPath = `/${subPath}`;
  const targetUrl = `${route.targetBase}${subPath}${parsed.search || ''}`;

  const auth = req.headers.authorization;
  if (route.requireBearer && (!auth || !String(auth).startsWith('Bearer '))) {
    res.writeHead(401, {
      'Content-Type': 'application/json',
      ...corsHeaders(origin, true),
    });
    res.end(JSON.stringify({ error: 'Missing Authorization: Bearer <token>' }));
    return;
  }

  const method = req.method || 'GET';
  const body = method !== 'GET' && method !== 'HEAD' ? await readRequestBody(req) : undefined;
  const forwardHeaders = {
    Accept: 'application/json',
    'User-Agent': 'Featherneko/1.0',
  };
  if (auth) forwardHeaders.Authorization = auth;
  if (req.headers['content-type']) forwardHeaders['Content-Type'] = req.headers['content-type'];
  if (body && body.length) forwardHeaders['Content-Length'] = String(body.length);

  try {
    const { status, headers, body: responseBody } = await forwardHttpRequest(
      method,
      targetUrl,
      forwardHeaders,
      body
    );
    res.writeHead(status || 502, {
      ...corsHeaders(origin, true),
      'Content-Type': headers['content-type'] || 'application/json',
    });
    res.end(responseBody);
  } catch (err) {
    console.error(`[stream-proxy] ${route.prefix}`, err.message);
    res.writeHead(502, { 'Content-Type': 'application/json', ...corsHeaders(origin, true) });
    res.end(JSON.stringify({ error: `Proxy failed: ${err.message}` }));
  }
}

async function handleDirectFetch(req, res, parsed, origin) {
  const rawUrl = parsed.query.url;
  if (!rawUrl) {
    res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end('Missing url query parameter');
    return;
  }

  let targetUrl;
  let u;
  try {
    targetUrl = parseTargetUrlParam(rawUrl);
    u = validateExternalUrl(targetUrl);
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end(err.message);
    return;
  }

  const method = (req.method || 'GET').toUpperCase();
  const body = method !== 'GET' && method !== 'HEAD' ? await readRequestBody(req) : undefined;
  const forwardHeaders = {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
    Host: u.host,
  };

  const rawProxyHeaders = req.headers['x-proxy-headers'];
  if (typeof rawProxyHeaders === 'string' && rawProxyHeaders.trim()) {
    try {
      const parsedHdrs = JSON.parse(rawProxyHeaders);
      for (const [k, v] of Object.entries(parsedHdrs)) {
        if (typeof v === 'string' && FORWARDABLE_DIRECT_HEADERS.has(k.toLowerCase())) {
          forwardHeaders[k] = v;
        }
      }
    } catch {
      // Ignore malformed x-proxy-headers
    }
  }
  if (req.headers['content-type'] && !forwardHeaders['Content-Type']) {
    forwardHeaders['Content-Type'] = req.headers['content-type'];
  }
  if (body && body.length) {
    forwardHeaders['Content-Length'] = String(body.length);
  }

  try {
    const { status, headers, body: responseBody } = await forwardHttpRequest(
      method,
      targetUrl,
      forwardHeaders,
      body
    );
    const outHeaders = {
      'Content-Type': headers['content-type'] || 'text/plain; charset=utf-8',
      ...corsHeaders(origin),
    };
    if (headers['set-cookie']) {
      outHeaders['x-proxy-set-cookie'] = Array.isArray(headers['set-cookie'])
        ? headers['set-cookie'].join(', ')
        : String(headers['set-cookie']);
    }
    res.writeHead(status, outHeaders);
    res.end(method === 'HEAD' ? undefined : responseBody);
  } catch (err) {
    console.error('[stream-proxy] direct-fetch', err.message);
    res.writeHead(502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end('Direct fetch failed: ' + err.message);
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const parsed = url.parse(req.url, true);

  const apiRoute = API_PROXY_ROUTES.find(
    (r) => parsed.pathname === r.prefix || parsed.pathname.startsWith(`${r.prefix}/`)
  );

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin, Boolean(apiRoute)));
    res.end();
    return;
  }

  if (apiRoute) {
    await handleApiProxy(req, res, parsed, origin, apiRoute);
    return;
  }

  if (parsed.pathname === '/direct-fetch' || parsed.pathname === '/direct-fetch/') {
    await handleDirectFetch(req, res, parsed, origin);
    return;
  }

  if (parsed.pathname === '/torrent-fetch' || parsed.pathname === '/torrent-fetch/') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Method not allowed');
      return;
    }

    const rawUrl = parsed.query.url;
    if (!rawUrl) {
      res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Missing url query parameter');
      return;
    }

    let targetUrl;
    let u;
    try {
      targetUrl = parseTargetUrlParam(rawUrl);
      u = new URL(targetUrl);
      if (!TORRENT_FETCH_HOSTS.has(u.hostname)) {
        res.writeHead(403, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
        res.end('Host not allowed');
        return;
      }
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Invalid url');
      return;
    }

    try {
      const headers = {
        'User-Agent': NYAA_USER_AGENT,
        Accept: '*/*',
        Host: u.host,
      };
      if (u.hostname.includes('rutracker') && process.env.RUTRACKER_COOKIE) {
        headers.Cookie = process.env.RUTRACKER_COOKIE;
      }
      const { status, headers: resHeaders, body } = await forwardHttpRequest('GET', targetUrl, headers);
      if (status !== 200) {
        res.writeHead(status || 502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
        res.end(`Upstream returned ${status}`);
        return;
      }
      res.writeHead(200, {
        'Content-Type': resHeaders['content-type'] || 'application/octet-stream',
        ...corsHeaders(origin),
      });
      res.end(body);
    } catch (err) {
      console.error('[stream-proxy] torrent-fetch', err.message);
      res.writeHead(502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Torrent fetch failed: ' + err.message);
    }
    return;
  }

  if (parsed.pathname === '/nyaa' || parsed.pathname === '/nyaa/') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Method not allowed');
      return;
    }

    const targetUrl = parsed.search ? `https://nyaa.si${parsed.search}` : 'https://nyaa.si/';
    try {
      const { status, headers, body } = await forwardHttpRequest('GET', targetUrl, {
        'User-Agent': NYAA_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        Host: 'nyaa.si',
      });
      if (status !== 200) {
        res.writeHead(status || 502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
        res.end(`Upstream returned ${status}`);
        return;
      }
      res.writeHead(200, {
        'Content-Type': headers['content-type'] || 'text/html; charset=utf-8',
        ...corsHeaders(origin),
      });
      res.end(body);
    } catch (err) {
      console.error('[stream-proxy] Nyaa', err.message);
      res.writeHead(502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end('Nyaa proxy fetch failed: ' + err.message);
    }
    return;
  }

  if (parsed.pathname !== '/proxy' || !parsed.query.url) {
    res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end(
      'Use /proxy?url=..., /nyaa?..., /torrent-fetch?url=..., /direct-fetch?url=..., or /realdebrid|/alldebrid|/torbox|/premiumize'
    );
    return;
  }

  let targetUrl;
  let u;
  try {
    targetUrl = parseTargetUrlParam(parsed.query.url);
    u = validateExternalUrl(targetUrl);
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end('Invalid url: ' + err.message);
    return;
  }

  const reqReferer =
    (typeof parsed.query.referer === 'string' && parsed.query.referer.trim()) ||
    REFERER ||
    `${u.origin}/`;
  const reqOrigin =
    (typeof parsed.query.origin === 'string' && parsed.query.origin.trim()) ||
    ORIGIN ||
    u.origin;
  const reqUa =
    (typeof parsed.query.ua === 'string' && parsed.query.ua.trim()) ||
    USER_AGENT;

  const forwardHeaders = {
    Referer: reqReferer,
    Origin: reqOrigin,
    Host: u.host,
    'User-Agent': reqUa,
    Accept: '*/*',
  };
  if (req.headers.range) {
    forwardHeaders.Range = req.headers.range;
  }

  try {
    const { upstreamRes, finalUrl } = await openHttpStream(targetUrl, forwardHeaders);
    const status = upstreamRes.statusCode || 502;
    const headers = upstreamRes.headers;
    if (status < 200 || status >= 300) {
      upstreamRes.resume();
      res.writeHead(status, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
      res.end(`Upstream returned ${status}`);
      return;
    }

    const contentType = (headers['content-type'] || '').toLowerCase();
    const isM3u8 =
      finalUrl.includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('m3u8');

    if (isM3u8) {
      const chunks = [];
      for await (const chunk of upstreamRes) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const hostHeader = req.headers.host || `127.0.0.1:${PORT}`;
      const proxyBase = `http://${hostHeader}/proxy?url=`;
      let extraQuery = '';
      if (parsed.query.referer) extraQuery += `&referer=${encodeURIComponent(String(parsed.query.referer))}`;
      if (parsed.query.origin) extraQuery += `&origin=${encodeURIComponent(String(parsed.query.origin))}`;
      if (parsed.query.ua) extraQuery += `&ua=${encodeURIComponent(String(parsed.query.ua))}`;
      const rewritten = rewriteM3u8(body.toString('utf8'), finalUrl, proxyBase, extraQuery);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', ...corsHeaders(origin) });
      res.end(rewritten);
    } else {
      const outHeaders = {
        'Content-Type': headers['content-type'] || 'application/octet-stream',
        ...corsHeaders(origin),
      };
      if (headers['content-range']) outHeaders['Content-Range'] = headers['content-range'];
      if (headers['accept-ranges']) outHeaders['Accept-Ranges'] = headers['accept-ranges'];
      if (headers['content-length']) outHeaders['Content-Length'] = headers['content-length'];
      upstreamRes.on('error', (streamErr) => {
        console.error('[stream-proxy] upstream stream', streamErr.message);
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
        }
        if (!res.writableEnded) res.end();
      });
      req.on('close', () => {
        if (!upstreamRes.destroyed) upstreamRes.destroy();
      });
      res.writeHead(status, outHeaders);
      upstreamRes.pipe(res);
    }
  } catch (err) {
    console.error('[stream-proxy]', err.message);
    res.writeHead(502, { 'Content-Type': 'text/plain', ...corsHeaders(origin) });
    res.end('Proxy fetch failed: ' + err.message);
  }
});

if (require.main === module) {
  const host = process.env.STREAM_PROXY_HOST || '0.0.0.0';
  server.listen(PORT, host, () => {
    const listenHost = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`[stream-proxy] Listening on http://${listenHost}:${PORT}`);
    console.log(`[stream-proxy] Stream HLS/MP4 proxy: /proxy?url=...&referer=...`);
    console.log(`[stream-proxy] Torrent indexers: /nyaa?... & /torrent-fetch?url=...`);
    console.log(`[stream-proxy] Direct streaming CORS proxy: /direct-fetch?url=...`);
    console.log(`[stream-proxy] Debrid API proxies: /realdebrid, /alldebrid, /torbox, /premiumize`);
  });
}

module.exports = {
  isPrivateOrLocalHost,
  parseTargetUrlParam,
  rewriteM3u8,
  TORRENT_FETCH_HOSTS,
};
