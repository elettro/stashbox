// Writes app-data/art-9x16/index.json: { song_key: 9:16 artwork URL } for every song that has one.
// The catalog list (/radio/songs) only carries the square cover; the 9:16 version is on each song's
// /radio/songs/<key>/artwork-images. The app's AR camera shows it behind the vertical clips on its
// on-screen card (instead of the square cover), and keeps the files on the phone with the other covers.
// Run from the repo root: node mobile/scripts/build-portrait-art.mjs (the "Build 3D Room covers" workflow runs it).
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = (process.env.API_ROOT || 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2').replace(/\/+$/, '');
const OUT = fileURLToPath(new URL('../../app-data/art-9x16/', import.meta.url));
const PARALLEL = 6;

const getJson = async (url) => {
  const res = await fetch(url, { headers: { Origin: 'https://stashbox.com' } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
};

export function portraitUrl(payload) {
  const media = (payload && (payload.media || payload.data?.media || payload.data)) || payload || {};
  const images = media.images || media.artwork_images || {};
  const prepared = media.prepared_artwork_images || {};
  const url = String(images['9x16'] || prepared['9x16'] || media.song_artwork_9x16_url || '').trim();
  return /^https:\/\//.test(url) ? url : '';
}

const { songs } = await getJson(`${API}/radio/songs`);
const index = {};
let missing = 0;
for (let i = 0; i < songs.length; i += PARALLEL) {
  await Promise.all(
    songs.slice(i, i + PARALLEL).map(async (song) => {
      if (!song.song_key) return;
      try {
        const url = portraitUrl(await getJson(`${API}/radio/songs/${encodeURIComponent(song.song_key)}/artwork-images`));
        if (url) index[song.song_key] = url;
        else missing += 1;
      } catch (err) {
        missing += 1;
        console.warn(`Skipped ${song.song_key}: ${err.message}`);
      }
    })
  );
}
mkdirSync(OUT, { recursive: true });
const sorted = Object.fromEntries(Object.keys(index).sort().map((k) => [k, index[k]]));
writeFileSync(`${OUT}index.json`, `${JSON.stringify(sorted)}\n`);
console.log(`${Object.keys(sorted).length} songs with 9:16 artwork, ${missing} without`);
