// Builds src/lib/audio-stream-map.json from the web player's WAV -> MP3 map
// (radio/desktop/browser-audio-map.js). Keys are URL paths, so the same file
// served from either CloudFront distribution resolves to its MP3.
// Run: node scripts/build-audio-map.mjs
// Remove once prod /radio/songs returns audio_stream_url for every song.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const source = readFileSync(`${here}../../radio/desktop/browser-audio-map.js`, 'utf8');
const pairs = [...source.matchAll(/"(https:\/\/[^"]+)":\s*"(https:\/\/[^"]+)"/g)];
const map = {};
for (const [, master, stream] of pairs) {
  map[new URL(master).pathname] = stream;
}
writeFileSync(`${here}../src/lib/audio-stream-map.json`, `${JSON.stringify(map, null, 2)}\n`);
console.log(`Wrote ${Object.keys(map).length} entries`);
