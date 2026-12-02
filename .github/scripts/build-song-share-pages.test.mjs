import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TARGETS,
  FALLBACK_IMAGE,
  buildSharePage,
  dimensionsFromBytes,
  dimensionsFromUrl,
  isSafeSongKey,
  pickShareImage
} from './build-song-share-pages.mjs';

const art = ratio => `https://media.example/song-${ratio}_1672x941.png`;

test('prefers the 16x9 artwork, then 21x9, then 1x1', () => {
  assert.deepEqual(pickShareImage({ artwork_images: { '1x1': art('1x1'), '16x9': art('16x9'), '21x9': art('21x9') } }), { url: art('16x9'), ratio: '16x9' });
  assert.deepEqual(pickShareImage({ song_artwork_21x9_url: art('21x9'), song_artwork_url: art('1x1') }), { url: art('21x9'), ratio: '21x9' });
  assert.deepEqual(pickShareImage({ song_artwork_url: art('1x1') }), { url: art('1x1'), ratio: '1x1' });
  assert.deepEqual(pickShareImage({}), { url: FALLBACK_IMAGE, ratio: 'fallback' });
});

test('reads image size from the file name or the file header', () => {
  assert.deepEqual(dimensionsFromUrl('https://x/a_16x9_1920x1080.png'), { width: 1920, height: 1080 });
  assert.equal(dimensionsFromUrl('https://x/a-16x9.png'), null);
  const png = Buffer.alloc(24);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(1672, 16);
  png.writeUInt32BE(941, 20);
  assert.deepEqual(dimensionsFromBytes(png), { width: 1672, height: 941 });
});

test('rejects unsafe song keys', () => {
  assert.equal(isSafeSongKey('streets-of-new-york-03b-stashbox'), true);
  assert.equal(isSafeSongKey('../etc'), false);
  assert.equal(isSafeSongKey('a/b'), false);
  assert.equal(isSafeSongKey(''), false);
});

test('builds a page with per-song preview tags that forwards to the player', () => {
  const html = buildSharePage({
    song: { song_key: 'streets-of-new-york-03b-stashbox', display_title: 'Streets of "New" York', artist: 'Stashbox' },
    image: { url: art('16x9'), ratio: '16x9' },
    dimensions: { width: 1672, height: 941 },
    target: TARGETS.prod
  });
  assert.match(html, /<meta property="og:title" content="Streets of &quot;New&quot; York by Stashbox">/);
  assert.match(html, new RegExp(`<meta property="og:image" content="${art('16x9')}">`));
  assert.match(html, /<meta property="og:image:width" content="1672">/);
  assert.match(html, /<meta property="og:image:height" content="941">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/stashbox.com\/radio\/song\/streets-of-new-york-03b-stashbox\/">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /new URL\("\/radio\/\?song=streets-of-new-york-03b-stashbox", location.origin\)/);
  assert.doesNotMatch(html, /http-equiv="refresh"/);
});

test('uses a small card when only square artwork exists, and the DEV player for DEV pages', () => {
  const html = buildSharePage({
    song: { song_key: 'dirty-bird-20a-stashbox', song_name: 'Dirty Bird', artist: 'Stashbox' },
    image: { url: art('1x1'), ratio: '1x1' },
    dimensions: null,
    target: TARGETS.dev
  });
  assert.match(html, /<meta name="twitter:card" content="summary">/);
  assert.doesNotMatch(html, /og:image:width/);
  assert.match(html, /https:\/\/stashbox.com\/radio\/dev\/song\/dirty-bird-20a-stashbox\//);
  assert.match(html, /new URL\("\/radio\/dev\/v2\/\?song=dirty-bird-20a-stashbox"/);
});
