// Runs the whole app on your computer: npm start, then open http://localhost:3000
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { GET, POST } from './agent-api.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:' + PORT);
  try {
    if (url.pathname === '/api/agent') {
      const answer = req.method === 'POST' ? await POST(new Request(url, { method: 'POST', headers: req.headers, body: Readable.toWeb(req), duplex: 'half' })) : GET();
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      const body = Readable.fromWeb(answer.body); res.on('close', () => body.destroy()); return body.on('error', () => {}).pipe(res);
    }
    const path = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
    if (!/^[\\/](index\.html|css[\\/][\w.-]+\.css|js[\\/][\w.-]+\.js)$/.test(path)) throw new Error('not found');
    const file = await readFile(join(ROOT, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] + '; charset=utf-8' }); res.end(file);
  } catch (e) { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, () => console.log('Open http://localhost:' + PORT + (process.env.GEMINI_API_KEY ? '' : '  (no GEMINI_API_KEY, so saved answers only)')));
