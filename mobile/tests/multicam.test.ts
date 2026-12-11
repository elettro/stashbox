import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(async () => ({ value: null })), set: vi.fn(async () => undefined) } }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Library: 'LIBRARY' }, Filesystem: {} }));
vi.mock('@capgo/capacitor-uploader', () => ({ Uploader: {} }));
vi.mock('../src/lib/auth', () => ({ getAccessToken: vi.fn(async () => 'token') }));

import { clockOffset, codeFromScan, cueAction, msUntilStart, showStatus, formatBytes, pinchZoom, zoomLabel } from '../src/lib/multicam';
import { contentTypeFor, extensionFor, resumeAction, visibleClips, STALE_UPLOAD_MS, type QueuedClip } from '../src/lib/multicam-uploads';

describe('Multi-Cam helpers', () => {
  it('reads the session code from the band QR link or from what someone typed', () => {
    expect(codeFromScan('https://os.elettro.com/mc/ABCDEFGHJK')).toBe('ABCDEFGHJK');
    expect(codeFromScan('https://os.elettro.com/mc/ABCDEFGHJK/?x=1')).toBe('ABCDEFGHJK');
    expect(codeFromScan(' abcde-fghjk ')).toBe('ABCDEFGHJK');
    expect(codeFromScan('ABCDEFGHJ0')).toBeNull(); // 0 is never issued
    // 6-digit codes (2026-12-11): typed with or without a space, or from the QR link.
    expect(codeFromScan('482 913')).toBe('482913');
    expect(codeFromScan('048213')).toBe('048213');
    expect(codeFromScan('https://os.elettro.com/mc/048213')).toBe('048213');
    expect(codeFromScan('12345')).toBeNull();
    expect(codeFromScan('1234567')).toBeNull();
    expect(codeFromScan('https://example.com/something-else')).toBeNull();
    expect(codeFromScan('')).toBeNull();
  });

  it('corrects for the phone clock and counts down to the cue', () => {
    // Server says 12:00:10.000 when the phone thinks it is 12:00:00.100 (request took 200 ms).
    const sent = Date.parse('2026-12-03T12:00:00.000Z');
    const offset = clockOffset('2026-12-03T12:00:10.000Z', sent, sent + 200);
    expect(offset).toBe(9900);
    expect(clockOffset('not a time', 0, 0)).toBe(0);

    const cue = { songId: 's', songTitle: 'Simple Twist', startAt: '2026-12-03T12:00:15.000Z' };
    const phoneNow = sent + 200;
    expect(msUntilStart(cue, offset, phoneNow)).toBe(4900);
    expect(cueAction(cue, false, offset, phoneNow)).toBe('countdown');
    expect(cueAction(cue, false, offset, phoneNow + 5000)).toBe('record');
    expect(cueAction(null, true, offset, phoneNow)).toBe('stop');
    expect(cueAction(null, false, offset, phoneNow)).toBe('wait');
  });

  it('labels shows and sizes', () => {
    expect(showStatus({ live: true, cue: true, uploadsUntil: null })).toBe('Filming now');
    expect(showStatus({ live: true, cue: false, uploadsUntil: null })).toBe('On now');
    expect(showStatus({ live: false, cue: false, uploadsUntil: '2026-12-17T12:00:00Z' })).toMatch(/^Add clips until /);
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
  });
});

describe('Multi-Cam upload queue', () => {
  const base = { status: 'uploading', updatedAt: 0, createdAt: 0 } as QueuedClip;

  it('picks up saved clips when the app reopens', () => {
    const now = 1_000_000_000;
    expect(resumeAction({ ...base, status: 'queued' }, now)).toBe('send');
    expect(resumeAction({ ...base, status: 'finishing' }, now)).toBe('check');
    expect(resumeAction({ ...base, updatedAt: now - 1000 }, now)).toBe('wait');
    expect(resumeAction({ ...base, updatedAt: now - STALE_UPLOAD_MS - 1 }, now)).toBe('check');
    expect(resumeAction({ ...base, status: 'done' }, now)).toBe('none');
    expect(resumeAction({ ...base, status: 'failed' }, now)).toBe('none');
  });

  it('shows newest first and lets finished clips drop off after two days', () => {
    const now = 10 * 86400 * 1000;
    const list = visibleClips([
      { ...base, key: 'old-done', status: 'done', createdAt: 1, updatedAt: now - 3 * 86400 * 1000 },
      { ...base, key: 'old-failed', status: 'failed', createdAt: 2, updatedAt: now - 3 * 86400 * 1000 },
      { ...base, key: 'new', status: 'uploading', createdAt: 3, updatedAt: now }
    ], now);
    expect(list.map((c) => c.key)).toEqual(['new', 'old-failed']);
  });

  it('sends the right content type and keeps a video extension', () => {
    expect(contentTypeFor('IMG_1.MOV')).toBe('video/quicktime');
    expect(contentTypeFor('clip.mp4', 'video/mp4')).toBe('video/mp4');
    expect(contentTypeFor('noext', 'application/octet-stream')).toBe('video/mp4');
    expect(extensionFor('IMG_1.MOV')).toBe('mov');
    expect(extensionFor('weird.exe')).toBe('mp4');
  });
});

describe('camera zoom', () => {
  it('pinch scales from the starting zoom and stays inside the lens range', () => {
    expect(pinchZoom(1, 100, 200, 0.5, 10)).toBe(2);
    expect(pinchZoom(1, 200, 100, 0.5, 10)).toBe(0.5);
    expect(pinchZoom(1, 200, 50, 0.5, 10)).toBe(0.5);
    expect(pinchZoom(4, 100, 400, 0.5, 10)).toBe(10);
    expect(pinchZoom(1.5, 0, 100, 0.5, 10)).toBe(1.5);
  });
  it('labels zoom like the Camera app', () => {
    expect(zoomLabel(0.5)).toBe('0.5×');
    expect(zoomLabel(1)).toBe('1×');
    expect(zoomLabel(2.34)).toBe('2.3×');
  });
});
