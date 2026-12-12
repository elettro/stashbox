#!/usr/bin/env node
// Builds one static share page per Radio song so link previews on Facebook,
// X, LinkedIn, iMessage, WhatsApp and Slack show the song's own artwork.
//
// stashbox.com is static GitHub Pages: a `/radio/?song=<key>` link sends every
// crawler the same generic page, and crawlers never run the player JavaScript.
// These pages carry the per-song Open Graph and Twitter tags, then send people
// straight to the player.
//
// Usage: node .github/scripts/build-song-share-pages.mjs dev|prod
// Reads only public GET routes of the Radio API. Writes under radio/.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGETS = Object.freeze({
  prod: {
    api: 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2',
    outDir: 'radio/song',
    sharePath: '/radio/song/',
    playerPath: '/radio/'
  },
  dev: {
    api: 'https://d21fbe6u80.execute-api.us-east-1.amazonaws.com/dev',
    outDir: 'radio/dev/song',
    sharePath: '/radio/dev/song/',
    playerPath: '/radio/dev/v2/'
  }
});

export const SITE_ORIGIN = 'https://stashbox.com';
export const FALLBACK_IMAGE = `${SITE_ORIGIN}/images/branding/stashbox-logo-transparent-rastacolors.png`;
// Same fallback order the Radio API uses for 16x9 (radio-api/song-artwork-routes.mjs).
export const IMAGE_PREFERENCE = Object.freeze(['16x9', '21x9', '1x1']);
const MARKER = 'stashbox-song-share-page';
const MIN_SONGS = 10;

const clean = value => String(value ?? '').trim();

export function esc(value) {
  return clean(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isSafeSongKey(key) {
  return /^[a-z0-9][a-z0-9._-]{0,180}$/i.test(clean(key)) && !clean(key).includes('..');
}

export function dimensionsFromUrl(url) {
  const match = /[_-](\d{3,5})x(\d{3,5})\.(?:png|jpe?g|webp)(?:$|\?)/i.exec(clean(url));
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

export function imageType(url) {
  const ext = /\.(png|jpe?g|webp)(?:$|\?)/i.exec(clean(url))?.[1]?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return '';
}

export function pickShareImage(media = {}) {
  const images = media.artwork_images || {};
  for (const ratio of IMAGE_PREFERENCE) {
    const field = ratio === '1x1' ? 'song_artwork_url' : `song_artwork_${ratio}_url`;
    const url = clean(images[ratio] || media[field] || (ratio === '1x1' ? media.song_artwork_1x1_url : ''));
    if (/^https:\/\//i.test(url)) return { url, ratio };
  }
  return { url: FALLBACK_IMAGE, ratio: 'fallback' };
}

// Reads width/height from the first bytes of a PNG or JPEG when the file name
// does not carry them. Best effort: returns null on any failure.
export function dimensionsFromBytes(bytes) {
  const b = Buffer.from(bytes);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      const length = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + length;
    }
  }
  return null;
}

async function probeDimensions(url) {
  try {
    const response = await fetch(url, { headers: { Range: 'bytes=0-65535' } });
    if (!response.ok) return null;
    return dimensionsFromBytes(new Uint8Array(await response.arrayBuffer()));
  } catch (_) {
    return null;
  }
}

export function songTitle(song) {
  return clean(song.display_title || song.song_name) || 'Untitled';
}

export function buildSharePage({ song, image, dimensions, target }) {
  const key = clean(song.song_key);
  const title = songTitle(song);
  const artist = clean(song.artist);
  const heading = artist ? `${title} by ${artist}` : title;
  const description = artist
    ? `Listen to ${title} by ${artist} on Stashbox Radio.`
    : `Listen to ${title} on Stashbox Radio.`;
  const shareUrl = `${SITE_ORIGIN}${target.sharePath}${encodeURIComponent(key)}/`;
  const playerUrl = `${target.playerPath}?song=${encodeURIComponent(key)}`;
  const type = imageType(image.url);
  const wide = image.ratio === '16x9' || image.ratio === '21x9';
  const alt = `${title} artwork`;

  const meta = [
    ['property', 'og:site_name', 'Stashbox Radio'],
    ['property', 'og:type', 'music.song'],
    ['property', 'og:title', heading],
    ['property', 'og:description', description],
    ['property', 'og:url', shareUrl],
    ['property', 'og:image', image.url],
    ['property', 'og:image:secure_url', image.url],
    type ? ['property', 'og:image:type', type] : null,
    dimensions ? ['property', 'og:image:width', String(dimensions.width)] : null,
    dimensions ? ['property', 'og:image:height', String(dimensions.height)] : null,
    ['property', 'og:image:alt', alt],
    ['name', 'twitter:card', wide ? 'summary_large_image' : 'summary'],
    ['name', 'twitter:title', heading],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', image.url],
    ['name', 'twitter:image:alt', alt]
  ].filter(Boolean)
    .map(([attr, name, content]) => `  <meta ${attr}="${name}" content="${esc(content)}">`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="/radio/icons/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="32x32" href="/radio/icons/favicon-32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/radio/icons/favicon-16.png">
  <link rel="apple-touch-icon" href="/radio/icons/apple-touch-icon.png">
  <meta name="generator" content="${MARKER}">
  <meta name="robots" content="noindex, follow">
  <title>${esc(heading)} | Stashbox Radio</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(shareUrl)}">
${meta}
  <script>
    (function () {
      var target = new URL(${JSON.stringify(playerUrl)}, location.origin);
      new URLSearchParams(location.search).forEach(function (value, name) {
        if (name !== 'song') target.searchParams.set(name, value);
      });
      target.hash = location.hash;
      location.replace(target.href);
    })();
  </script>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #050607; color: #f4f4f4; font: 16px/1.4 system-ui, sans-serif; text-align: center; }
    main { padding: 24px; max-width: 640px; }
    img { width: 100%; height: auto; border-radius: 12px; }
    a { color: #f6c945; }
  </style>
</head>
<body>
  <main>
    <img src="${esc(image.url)}" alt="${esc(alt)}">
    <h1>${esc(heading)}</h1>
    <p><a href="${esc(playerUrl)}">Listen on Stashbox Radio</a></p>
  </main>
</body>
</html>
`;
}

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  let body = await response.json();
  if (typeof body?.body === 'string') body = JSON.parse(body.body);
  return body;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}

async function isGeneratedPage(file) {
  try {
    return (await fs.readFile(file, 'utf8')).includes(`content="${MARKER}"`);
  } catch (_) {
    return false;
  }
}

export async function buildTarget(name, { root = process.cwd(), log = console.log } = {}) {
  const target = TARGETS[name];
  if (!target) throw new Error(`Unknown target "${name}". Use one of: ${Object.keys(TARGETS).join(', ')}`);

  const list = await getJson(`${target.api}/radio/songs`);
  const songs = (Array.isArray(list) ? list : list.songs || [])
    .filter(song => isSafeSongKey(song.song_key))
    .filter(song => !song.public_visibility || song.public_visibility === 'visible');
  if (songs.length < MIN_SONGS) {
    throw new Error(`Only ${songs.length} songs came back from ${target.api}; refusing to rebuild share pages.`);
  }

  const outDir = path.join(root, target.outDir);
  await fs.mkdir(outDir, { recursive: true });

  const summary = { target: name, songs: songs.length, written: 0, unchanged: 0, kept: 0, removed: 0, byRatio: {} };

  const results = await mapLimit(songs, 6, async song => {
    const key = clean(song.song_key);
    const file = path.join(outDir, key, 'index.html');
    let media;
    try {
      media = (await getJson(`${target.api}/radio/songs/${encodeURIComponent(key)}/artwork-images`)).media || {};
    } catch (error) {
      log(`[share-pages] ${key}: artwork lookup failed (${error.message}); keeping any existing page`);
      return { key, kept: true };
    }
    const image = pickShareImage({ ...song, ...media });
    const dimensions = dimensionsFromUrl(image.url) || await probeDimensions(image.url);
    const html = buildSharePage({ song: { ...song, ...media, song_key: key }, image, dimensions, target });
    let previous = '';
    try { previous = await fs.readFile(file, 'utf8'); } catch (_) {}
    if (previous !== html) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, html);
    }
    return { key, ratio: image.ratio, written: previous !== html };
  });

  const current = new Set();
  for (const result of results) {
    current.add(result.key);
    if (result.kept) { summary.kept += 1; continue; }
    summary.byRatio[result.ratio] = (summary.byRatio[result.ratio] || 0) + 1;
    if (result.written) summary.written += 1; else summary.unchanged += 1;
  }

  // Remove pages for songs that are no longer public. Only touches folders this
  // script generated.
  for (const entry of await fs.readdir(outDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || current.has(entry.name)) continue;
    const file = path.join(outDir, entry.name, 'index.html');
    if (await isGeneratedPage(file)) {
      await fs.rm(path.join(outDir, entry.name), { recursive: true, force: true });
      summary.removed += 1;
    }
  }

  log(`[share-pages] ${JSON.stringify(summary)}`);
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  if (!names.length) {
    console.error('Usage: node .github/scripts/build-song-share-pages.mjs dev|prod [...]');
    process.exit(2);
  }
  try {
    for (const name of names) await buildTarget(name);
  } catch (error) {
    console.error(`[share-pages] ${error.message}`);
    process.exit(1);
  }
}
