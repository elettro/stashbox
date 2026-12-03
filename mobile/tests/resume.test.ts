import { describe, expect, it } from 'vitest';
import { resumeStep, RESUME_MAX_TRIES, type ResumeSeek } from '../src/lib/resume';

const p = (over: Partial<ResumeSeek> = {}): ResumeSeek => ({ key: 'song', at: 42, tries: 0, last: 0, ...over });

describe('resumeStep', () => {
  it('seeks on the first report for the right song', () => {
    expect(resumeStep(p(), { trackId: 'song', position: 0, duration: 0, now: 1000 })).toBe('seek');
  });
  it('waits for another song, and with nothing pending', () => {
    expect(resumeStep(p(), { trackId: 'other', position: 0, duration: 200, now: 1000 })).toBe('wait');
    expect(resumeStep(null, { trackId: 'song', position: 0, duration: 200, now: 1000 })).toBe('wait');
  });
  it('seeks again when the first seek was ignored, spaced out', () => {
    expect(resumeStep(p({ tries: 1, last: 1000 }), { trackId: 'song', position: 1, duration: 200, now: 1300 })).toBe('wait');
    expect(resumeStep(p({ tries: 1, last: 1000 }), { trackId: 'song', position: 1, duration: 200, now: 1800 })).toBe('seek');
  });
  it('is done once the position shows the seek took, or after enough tries', () => {
    expect(resumeStep(p({ tries: 1, last: 1000 }), { trackId: 'song', position: 41, duration: 200, now: 1800 })).toBe('done');
    expect(resumeStep(p({ tries: RESUME_MAX_TRIES, last: 1000 }), { trackId: 'song', position: 1, duration: 200, now: 9000 })).toBe('done');
  });
  it('gives up on a moment past the end of the song', () => {
    expect(resumeStep(p({ at: 300 }), { trackId: 'song', position: 1, duration: 200, now: 1000 })).toBe('done');
  });
});
