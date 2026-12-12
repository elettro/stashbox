import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildInitialRenderRecipe,
  buildOutputFilename,
  formatSrvfDate,
  getDimensionsForAspectRatio,
  normalizeDuration,
  sanitizeFilenameToken
} from '../video-factory/recipe.mjs';
import {
  canonicalSongFromContext,
  getVideoFactoryRouteMatch,
  nextVariation
} from '../video-factory/routes.mjs';

test('Video Factory route matcher accepts only private admin routes', () => {
  assert.deepEqual(getVideoFactoryRouteMatch(['admin', 'video-factory', 'jobs']), {
    isRoute: true,
    resource: 'jobs',
    jobId: '',
    action: ''
  });
  assert.equal(getVideoFactoryRouteMatch(['radio', 'video-factory', 'jobs']).isRoute, false);
  assert.equal(getVideoFactoryRouteMatch(['video-factory', 'jobs']).isRoute, false);
});

test('Video Factory route matcher extracts job and action segments', () => {
  assert.deepEqual(getVideoFactoryRouteMatch(['admin', 'video-factory', 'jobs', 'job-123', 'retry']), {
    isRoute: true,
    resource: 'jobs',
    jobId: 'job-123',
    action: 'retry'
  });
});

test('aspect ratio presets return expected dimensions', () => {
  assert.deepEqual(getDimensionsForAspectRatio('16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(getDimensionsForAspectRatio('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(getDimensionsForAspectRatio('3:4'), { width: 1080, height: 1440 });
  assert.deepEqual(getDimensionsForAspectRatio('4:5'), { width: 1080, height: 1350 });
  assert.deepEqual(getDimensionsForAspectRatio('1:1'), { width: 1080, height: 1080 });
  assert.throws(() => getDimensionsForAspectRatio('2:1'), /Unsupported aspect ratio/);
});

test('duration normalization supports full and timed renders', () => {
  assert.deepEqual(normalizeDuration({ duration_mode: 'full' }), {
    duration_mode: 'full',
    duration_seconds: null
  });
  assert.deepEqual(normalizeDuration({ duration_mode: 'promo', duration_seconds: 30 }), {
    duration_mode: 'promo',
    duration_seconds: 30
  });
  assert.throws(
    () => normalizeDuration({ duration_mode: 'custom', duration_seconds: 0 }),
    /positive duration_seconds/
  );
});

test('filename tokens create safe predictable mp4 names', () => {
  assert.equal(sanitizeFilenameToken('Stashbox & Friends'), 'stashbox-and-friends');
  assert.equal(buildOutputFilename(
    '{artist}_{song}_{duration}_{aspect}_v{variation}',
    {
      artist: 'Stashbox',
      song_title: 'Space Jam',
      duration_mode: 'promo',
      duration_seconds: 30,
      aspect_ratio: '9:16',
      width: 1080,
      height: 1920,
      variation: 1,
      render_date: new Date('2026-12-12T15:00:00Z')
    }
  ), 'stashbox_space-jam_30s_9x16_v01_srvf_121226.mp4');
});

test('filenames get an Eastern-time _srvf_mmddyy render date suffix', () => {
  // 02:30 UTC on Jan 1 is still Dec 31 in New York.
  assert.equal(formatSrvfDate(new Date('2027-01-01T02:30:00Z')), '123126');
  assert.equal(formatSrvfDate(new Date('2027-01-01T06:00:00Z')), '010127');
  const context = { artist: 'A', song_title: 'B', duration_mode: 'full', render_date: new Date('2026-12-12T15:00:00Z') };
  assert.equal(buildOutputFilename('{artist}-{song}.mp4', context), 'a-b_srvf_121226.mp4');
  assert.equal(buildOutputFilename('{artist}-{song}_srvf_010126', context), 'a-b_srvf_010126.mp4');
  assert.match(buildOutputFilename('', { artist: 'A', song_title: 'B' }), /_srvf_\d{6}\.mp4$/);
});

test('initial recipe includes output, overlays, metadata, and an empty timeline', () => {
  const recipe = buildInitialRenderRecipe({
    song_key: 'space-jam',
    song_title: 'Space Jam',
    artist: 'Stashbox',
    album_name: 'Cosmic Vibes',
    audio_url: 'https://example.com/space-jam.mp3',
    duration_mode: 'full',
    aspect_ratio: '16:9',
    seed: 'space-jam-seed'
  });

  assert.equal(recipe.song_key, 'space-jam');
  assert.equal(recipe.width, 1920);
  assert.equal(recipe.height, 1080);
  assert.equal(recipe.seed, 'space-jam-seed');
  assert.equal(recipe.overlays.corner_bug_enabled, true);
  assert.equal(recipe.overlays.include_artist, false);
  assert.equal(recipe.overlays.include_song, false);
  assert.equal(recipe.overlays.include_album, false);
  assert.equal(recipe.metadata.publisher, 'Elettro Incorporated');
  assert.deepEqual(recipe.timeline, []);
});

test('canonical song context supplies a LIVE song missing from the DEV schema', () => {
  assert.deepEqual(canonicalSongFromContext('house-on-the-hill-stashbox', {
    song_key: 'house-on-the-hill-stashbox',
    song_name: 'House on the Hill',
    display_title: 'House on the Hill (Samba)',
    artist: 'Stashbox',
    album_name: 'House on the Hill',
    audio_url: 'https://cdn.example.com/house-on-the-hill.mp3',
    song_artwork_url: 'https://cdn.example.com/house-on-the-hill.jpg'
  }), {
    song_key: 'house-on-the-hill-stashbox',
    song_name: 'House on the Hill',
    display_title: 'House on the Hill (Samba)',
    artist: 'Stashbox',
    album_name: 'House on the Hill',
    audio_url: 'https://cdn.example.com/house-on-the-hill.mp3',
    song_artwork_url: 'https://cdn.example.com/house-on-the-hill.jpg'
  });
});

test('canonical song context rejects mismatched keys and non-HTTPS audio', () => {
  assert.equal(canonicalSongFromContext('expected-song', {
    song_key: 'different-song',
    audio_url: 'https://cdn.example.com/song.mp3'
  }), null);
  assert.equal(canonicalSongFromContext('expected-song', {
    song_key: 'expected-song',
    audio_url: 'http://cdn.example.com/song.mp3'
  }), null);
});


test('title overlays remain available as an explicit manual opt-in', () => {
  const recipe = buildInitialRenderRecipe({
    song_key: 'manual-title-test',
    include_artist: true,
    include_song: true,
    include_album: true
  });

  assert.equal(recipe.overlays.include_artist, true);
  assert.equal(recipe.overlays.include_song, true);
  assert.equal(recipe.overlays.include_album, true);
});

test('nextVariation counts up per song, aspect ratio and length', async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ next_variation: 3 }] }; } };
  const next = await nextVariation(client, (name) => `vf.${name}`, {
    song_key: 'space-jam', aspect_ratio: '16:9', duration_mode: 'full', duration_seconds: null
  });
  assert.equal(next, 3);
  assert.match(calls[0].sql, /MAX\(variation\)/);
  assert.match(calls[0].sql, /vf\.video_render_jobs/);
  assert.deepEqual(calls[0].params, ['space-jam', '16:9', 'full', null]);

  const empty = { query: async () => ({ rows: [] }) };
  assert.equal(await nextVariation(empty, (n) => n, { song_key: 'x', aspect_ratio: '1:1', duration_mode: 'promo', duration_seconds: 30 }), 1);
});
