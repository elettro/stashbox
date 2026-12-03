import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(async () => ({ value: null })), set: vi.fn(async () => undefined) } }));

import { bundledShows, normalizeShows } from '../src/lib/shows';

describe('shows', () => {
  it('ships the three shows in order', () => {
    expect(bundledShows().map((s) => s.title)).toEqual(['Stashbox Does Dylan', 'Stashbox Does Sublime & Reggae', 'Stashbox Show']);
    expect(bundledShows()[0].flyer).toBe('https://stashbox.com/images/shows/stashbox-does-dylan-2026.jpg');
    expect(bundledShows()[2]).toMatchObject({ bookingEmail: 'booking@stashbox.com', bookingPhone: '310.408.6687' });
  });

  it('hides past dates, sorts upcoming and defaults the booking link', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    const [show] = normalizeShows({
      shows: [{
        title: 'X',
        dates: [
          { date: '2026-12-20', venue: 'B', ticket_url: '/tickets' },
          { date: '2026-11-01', venue: 'Past' },
          { date: '2026-12-03', venue: 'Tonight' },
          { date: 'not a date' }
        ]
      }]
    }, now);
    expect(show.dates.map((d) => d.venue)).toEqual(['Tonight', 'B']);
    expect(show.dates[1].ticketUrl).toBe('https://stashbox.com/tickets');
    expect(show.bookUrl).toBe('https://stashbox.com/booking/');
  });
});
