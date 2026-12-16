// Preview exactly the static output, including the production 404 and cache policy.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { brotliCompress, gzip } from 'node:zlib';
import { promisify, parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../dist/', import.meta.url));
const compress = { br: promisify(brotliCompress), gzip: promisify(gzip) };
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
  '.xml': 'application/xml', '.svg': 'image/svg+xml', '.txt': 'text/plain',
  '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function encodingFor(header, compressible) {
  const weights = new Map();
  for (const item of (header || '').toLowerCase().split(',')) {
    const [name, parameter] = item.trim().split(/\s*;\s*/);
    weights.set(name, parameter ? Number(parameter.replace(/^q=/, '')) : 1);
  }
  const candidates = compressible ? ['br', 'gzip', 'identity'] : ['identity'];
  const weight = name => weights.get(name) ?? (name === 'identity' ? (weights.get('*') === 0 ? 0 : 1) : weights.get('*') ?? 0);
  return candidates.filter(name => weight(name) > 0).sort((a, b) => weight(b) - weight(a))[0];
}

export async function startPreview({ root = defaultRoot, host = '127.0.0.1', port = 4321, intercept } = {}) {
  const base = await realpath(root);
  await stat(join(base, 'index.html')); // Fail early when the build is missing.
  const cache = new Map();

  async function lookup(pathname) {
    let path = resolve(base, '.' + pathname);
    if (path !== base && !path.startsWith(base + sep)) return;
    try {
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
      path = await realpath(path);
      if (!path.startsWith(base + sep)) return;
      const info = await stat(path);
      if (info.isFile()) return { path, info };
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }

  const server = createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://preview.local').pathname);
        if (pathname.includes('\0')) throw new Error();
      } catch {
        res.writeHead(400).end();
        return;
      }
      let file = await lookup(pathname);
      const status = file ? 200 : 404;
      if (!file) file = await lookup('/404.html') ?? await lookup('/404/');
      if (!file) {
        res.writeHead(404, { 'Cache-Control': 'no-cache' }).end('Not found');
        return;
      }
      const { path, info } = file;
      const mime = types[extname(path)] || 'application/octet-stream';
      const encoding = encodingFor(req.headers['accept-encoding'], /text\/|json|xml|svg/.test(mime));
      if (!encoding) {
        res.writeHead(406, { Vary: 'Accept-Encoding' }).end();
        return;
      }
      const key = path + ':' + encoding;
      let representation = cache.get(key);
      if (!representation || representation.mtime !== info.mtimeMs || representation.size !== info.size) {
        const raw = await readFile(path);
        const body = encoding === 'identity' ? raw : await compress[encoding](raw);
        representation = { body, etag: '"' + createHash('sha256').update(body).digest('base64url') + '"', mtime: info.mtimeMs, size: info.size };
        cache.set(key, representation);
      }
      const { body, etag } = representation;
      const immutable = status === 200 && !mime.startsWith('text/html') && /[.-][a-z\d_-]{8,}\.[^./]+$/i.test(pathname);
      const headers = { 'Content-Type': mime, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', Vary: 'Accept-Encoding', ETag: etag };
      if (encoding !== 'identity') headers['Content-Encoding'] = encoding;
      if (status === 200 && req.headers['if-none-match']?.split(/,\s*/).some(tag => tag === etag || tag === '*')) {
        res.writeHead(304, headers).end();
        return;
      }
      res.writeHead(status, { ...headers, 'Content-Length': body.length });
      if (req.method === 'HEAD') return res.end();
      if (intercept?.({ pathname, req, res, body })) return;
      res.end(body);
    } catch (error) {
      console.error(error.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok));
  return { server, url: 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + server.address().port };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { host: { type: 'string' }, port: { type: 'string' }, root: { type: 'string' } } });
  const { url } = await startPreview({ ...values, port: Number(values.port ?? process.env.PORT ?? 4321) });
  console.log('Preview at ' + url);
}
