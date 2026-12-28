/// <reference types="node" />
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { attachRooms, localAddresses } from './attach.ts';

/** Serves the built game and its race rooms from one address: `npm run host`. */
const FOLDER = fileURLToPath(new URL('../dist/', import.meta.url));
const PORT = Number(process.env.PORT ?? 5180), HOST = process.env.HOST ?? '0.0.0.0';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
};
interface Entry { plain: Buffer; gz: Buffer | null; br: Buffer | null; tag: string }
const packed = new Map<string, Promise<Entry>>();
const compress = promisify(gzip);

if (!existsSync(join(FOLDER, 'index.html'))) {
  console.error('The game has not been built yet. Run: npm run build');
  process.exit(1);
}

const load = (file: string) => {
  let entry = packed.get(file);
  if (!entry) {
    entry = readFile(file).then(async (plain) => {
      // `npm run compress` leaves small copies beside the files; without them, zip on first use.
      const [br, gz] = await Promise.all(['.br', '.gz'].map((end) => readFile(file + end).catch(() => null)));
      return { plain, br, gz: gz ?? (/\.(html|js|css|json|glb|wasm|svg)$/.test(file) ? await compress(plain) : null), tag: `"${createHash('sha1').update(plain).digest('base64url')}"` };
    });
    entry.catch(() => packed.delete(file));
    packed.set(file, entry);
  }
  return entry;
};

const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname);
    const file = normalize(join(FOLDER, path.endsWith('/') ? `${path}index.html` : path));
    if (!file.startsWith(FOLDER.endsWith(sep) ? FOLDER : FOLDER + sep) || path.includes('\0')) throw new Error('Outside the game folder');
    const { plain, gz, br, tag } = await load(file), accepts = String(request.headers['accept-encoding']);
    const [body, encoding] = br && /\bbr\b/.test(accepts) ? [br, 'br'] : gz && /\bgzip\b/.test(accepts) ? [gz, 'gzip'] : [plain, null];
    // Files under assets/ have a new name whenever they change. The others are checked on every visit, but only sent if they are new.
    const caching = { 'Cache-Control': path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: `W/${tag}`, Vary: 'Accept-Encoding' };
    if (request.headers['if-none-match']?.includes(tag)) { response.writeHead(304, caching).end(); return; }
    response.writeHead(200, {
      ...caching, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': body.length, 'X-Content-Type-Options': 'nosniff', ...(encoding ? { 'Content-Encoding': encoding } : {}),
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});
attachRooms(server);
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the game already running?` : e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`\nCosta Aurea is running.\n  On this computer:    http://localhost:${PORT}/`);
  if (HOST === '0.0.0.0') for (const a of localAddresses()) console.log(`  On the same network: http://${a}:${PORT}/`);
  console.log('\nLeave this window open while you play. Ctrl+C stops it.');
});
