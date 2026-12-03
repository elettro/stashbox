import { useEffect, useState } from 'react';
import { Browser } from '@capacitor/browser';
import { Share } from '@capacitor/share';
import { bundledShows, cachedShows, fetchShows, formatShowDate, type Show } from '../lib/shows';
import { Sheet } from '../components/Sheet';
import { ShareIcon } from '../components/Icons';
import { CloseIcon } from '../components/Icons2';
import { ZoomArea } from '../components/ZoomArea';
import { FilmSection } from './MultiCam';

function Flyer({ show, className }: { show: Show; className: string }) {
  const [failed, setFailed] = useState(false);
  if (show.flyer && !failed) {
    return <img className={className} src={show.flyer} alt={`${show.title} flyer`} loading="lazy" onError={() => setFailed(true)} />;
  }
  // No flyer yet: a simple branded card with the show's name.
  return (
    <div className={`${className} flyer-placeholder`} role="img" aria-label={`${show.title} flyer`}>
      <span className="eyebrow">Live</span>
      <strong>{show.title}</strong>
      {show.subtitle && <span>{show.subtitle}</span>}
    </div>
  );
}

export function Shows({ onSignIn }: { onSignIn: () => void }) {
  const [shows, setShows] = useState<Show[]>(bundledShows);
  const [open, setOpen] = useState<Show | null>(null);
  const [zoomed, setZoomed] = useState<Show | null>(null);

  useEffect(() => {
    let live = true;
    void cachedShows().then((c) => live && c?.length && setShows(c));
    fetchShows()
      .then((s) => live && s.length && setShows(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="screen shows">
      <h1 className="screen__title">Shows</h1>
      <FilmSection onSignIn={onSignIn} />
      <div className="show-list">
        {shows.map((show) => {
          const next = show.dates[0];
          return (
            <div key={show.id} className="show-card">
              {/* Tap the flyer: full screen, pinch to zoom. Tap the name: the show's dates, tickets and booking. */}
              <button
                className="show-card__open"
                onClick={() => (show.flyer ? setZoomed(show) : setOpen(show))}
                aria-label={show.flyer ? `Zoom into the ${show.title} flyer` : `Open ${show.title}`}
              >
                <Flyer show={show} className="show-card__flyer" />
              </button>
              <button className="show-card__open show-card__text" onClick={() => setOpen(show)}>
                <span className="show-card__title">{show.title}</span>
                <span className="show-card__meta">
                  {next ? `${formatShowDate(next)}${next.venue ? ` · ${next.venue}` : ''}` : 'Available to book'}
                </span>
              </button>
            </div>
          );
        })}
      </div>
      <ShowSheet show={open} onClose={() => setOpen(null)} />
      {zoomed?.flyer && <FlyerViewer src={zoomed.flyer} title={zoomed.title} onClose={() => setZoomed(null)} />}
    </div>
  );
}

/** Full-screen flyer: pinch to zoom, drag to look around, double-tap to zoom in or out. */
function FlyerViewer({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  return (
    <div className="flyer-viewer" role="dialog" aria-label={`${title} flyer`}>
      <div className="flyer-viewer__bar">
        <span className="flyer-viewer__hint">Pinch to zoom</span>
        <button className="icon-button" onClick={onClose} aria-label="Close flyer">
          <CloseIcon />
        </button>
      </div>
      <ZoomArea className="flyer-viewer__zoom" doubleTap>
        <img src={src} alt={`${title} flyer`} draggable={false} />
      </ZoomArea>
    </div>
  );
}

function ShowSheet({ show, onClose }: { show: Show | null; onClose: () => void }) {
  const [viewing, setViewing] = useState(false);
  useEffect(() => setViewing(false), [show]);
  if (!show) return null;
  const share = () =>
    Share.share({ title: show.title, text: `${show.title} with Stashbox`, url: show.moreUrl || show.bookUrl }).catch(() => undefined);
  const firstTickets = show.dates.find((d) => d.ticketUrl);
  return (
    <>
    {viewing && show.flyer && <FlyerViewer src={show.flyer} title={show.title} onClose={() => setViewing(false)} />}
    <Sheet
      open
      title={show.title}
      onClose={onClose}
      footer={
        <div className="show-actions">
          {firstTickets ? (
            <button className="cta" onClick={() => Browser.open({ url: firstTickets.ticketUrl })}>Get tickets</button>
          ) : (
            <button className="cta" onClick={() => Browser.open({ url: show.bookUrl })}>Book this show</button>
          )}
          <button className="cta cta--secondary show-actions__share" onClick={share} aria-label="Share">
            <ShareIcon />
          </button>
        </div>
      }
    >
      {show.flyer ? (
        <button className="show-flyer-button" onClick={() => setViewing(true)} aria-label="Open the full flyer">
          <Flyer show={show} className="show-flyer" />
          <span className="show-flyer-button__hint">Tap to zoom</span>
        </button>
      ) : (
        <Flyer show={show} className="show-flyer" />
      )}
      {show.description && <p className="show-description">{show.description}</p>}
      {show.dates.length > 0 && (
        <ul className="show-dates">
          {show.dates.map((d) => (
            <li key={d.date + d.venue} className="show-date">
              <span className="show-date__info">
                <strong>{formatShowDate(d)}</strong>
                <span className="muted">{[d.venue, d.city].filter(Boolean).join(', ')}</span>
              </span>
              {d.ticketUrl && (
                <button className="link-button" onClick={() => Browser.open({ url: d.ticketUrl })}>Tickets</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {(show.bookingEmail || show.bookingPhone) && (
        <p className="show-contact">
          <span className="muted">Booking</span>
          {show.bookingEmail && <a href={`mailto:${show.bookingEmail}`}>{show.bookingEmail}</a>}
          {show.bookingPhone && <a href={`tel:${show.bookingPhone.replace(/[^0-9+]/g, '')}`}>{show.bookingPhone}</a>}
        </p>
      )}
      {show.moreUrl && (
        <button className="link-button show-more" onClick={() => Browser.open({ url: show.moreUrl })}>More about this show</button>
      )}
    </Sheet>
    </>
  );
}
