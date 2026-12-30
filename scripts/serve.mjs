// Zero-dependency local static server for FORMULA.
// Usage: node scripts/serve.mjs [port]

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const portArg = Number(process.argv[2] || process.env.PORT || 4173);
const port = Number.isFinite(portArg) && portArg > 0 ? portArg : 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  try {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = path.resolve(root, `.${pathname}`);
    if (!filePath.startsWith(root + path.sep) && filePath !== root) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    let info;
    try {
      info = await stat(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 — Not found');
      return;
    }
    let finalPath = filePath;
    if (info.isDirectory()) {
      finalPath = path.join(filePath, 'index.html');
      info = await stat(finalPath).catch(() => null);
      if (!info) {
        res.writeHead(404);
        res.end('404 — Not found');
        return;
      }
    }
    const ext = path.extname(finalPath).toLowerCase();
    const data = await readFile(finalPath);
    // Development server: never cache app code or styles. A 5-minute max-age
    // hid freshly saved gameplay fixes behind stale ES modules in the browser.
    const noStore = ['.html', '.js', '.mjs', '.css', '.json'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': noStore ? 'no-store' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    if (method === 'HEAD') res.end();
    else res.end(data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('500 — Server error');
    console.error(err);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`FORMULA static server running at http://127.0.0.1:${port}`);
});
