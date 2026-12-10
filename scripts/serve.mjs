// Kleiner lokaler Server für die App.
//   npm start            → http://localhost:5173
// Liefert den Ordner public/ aus und aktualisiert die Daten beim Start und danach alle 10 Minuten.
// Der Knopf "Aktualisieren" in der App ruft POST /api/update auf.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 5173;
const INTERVAL_MIN = 10;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

let running = null;
function runUpdate() {
  if (running) return running;
  running = new Promise((resolve) => {
    const child = spawn(process.execPath, [join(ROOT, 'scripts', 'update-data.mjs')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      console.log(`[${new Date().toLocaleTimeString('de-DE')}] Update ${code === 0 ? 'ok' : 'fehlgeschlagen'}`);
      if (code !== 0) console.log(out.trim());
      running = null;
      resolve({ ok: code === 0, log: out.trim().split('\n').at(-1) });
    });
  });
  return running;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/update') {
    if (req.method !== 'POST') return res.writeHead(405).end();
    const result = await runUpdate();
    res.writeHead(result.ok ? 200 : 500, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(result));
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  const file = join(PUBLIC, path);
  if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Nicht gefunden');
  }
});

server.listen(PORT, () => {
  console.log(`Handball-EM-App läuft auf http://localhost:${PORT}`);
  if (!process.env.NO_UPDATE) {
    runUpdate();
    setInterval(runUpdate, INTERVAL_MIN * 60_000);
  }
});
