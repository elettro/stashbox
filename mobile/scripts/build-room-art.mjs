// Builds the small cover thumbnails the app's 3D Room hangs on its walls.
// The catalog's covers are 2048 px PNGs (about 3 MB each); 90 of them would be far too much
// for a phone to download and hold as textures, so the Room uses 256 px JPEGs (about 20 KB)
// served from stashbox.com/app-data/room-art/ (GitHub Pages sends CORS headers, so WebGL can use them).
//
// Output: app-data/room-art/<hash>.jpg and app-data/room-art/index.json ({ song_key: { u: cover URL, f: file } }).
// A cover with a new URL gets a new file; files no song uses any more are removed.
// Needs ImageMagick (`convert`). Run from the repo root: node mobile/scripts/build-room-art.mjs
// The "Build 3D Room covers" workflow runs this and commits the result.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = (process.env.API_ROOT || 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2').replace(/\/+$/, '');
const OUT = fileURLToPath(new URL('../../app-data/room-art/', import.meta.url));
const SIZE = 256;

mkdirSync(OUT, { recursive: true });
const res = await fetch(`${API}/radio/songs`);
if (!res.ok) throw new Error(`/radio/songs answered ${res.status}`);
const { songs } = await res.json();

const index = {};
const keep = new Set(['index.json']);
let made = 0;
let failed = 0;
for (const song of songs) {
  const url = String(song.resolved_artwork_url || song.song_artwork_url || '').trim();
  if (!song.song_key || !url) continue;
  const file = `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.jpg`;
  keep.add(file);
  const target = `${OUT}${file}`;
  if (!existsSync(target)) {
    try {
      const img = await fetch(url);
      if (!img.ok) throw new Error(`HTTP ${img.status}`);
      const tmp = `${OUT}.download`;
      writeFileSync(tmp, Buffer.from(await img.arrayBuffer()));
      execFileSync('convert', [tmp, '-resize', `${SIZE}x${SIZE}^`, '-gravity', 'center', '-extent', `${SIZE}x${SIZE}`, '-strip', '-quality', '80', target]);
      rmSync(tmp);
      made += 1;
    } catch (err) {
      failed += 1;
      console.warn(`Skipped ${song.song_key}: ${err.message}`);
      keep.delete(file);
      continue;
    }
  }
  index[song.song_key] = { u: url, f: file };
}
for (const name of readdirSync(OUT)) {
  if (!keep.has(name)) rmSync(`${OUT}${name}`);
}
writeFileSync(`${OUT}index.json`, `${JSON.stringify(index)}\n`);
console.log(`${Object.keys(index).length} covers (${made} new, ${failed} failed)`);
