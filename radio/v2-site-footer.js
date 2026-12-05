/* Stashbox Radio: adds the stashbox.com global footer below the player's
   scrolling content (mobile /radio/ and /radio/desktop/).

   The footer is appended to <body>, outside #v2App, so the player's own
   re-renders never remove it. Markup mirrors the footer on stashbox.com
   (index.html) plus the Legal column that /main-core.js adds site-wide.
   Styles: /radio/v2-site-footer.css (scoped to .sbx-site-footer). */
(() => {
  'use strict';
  if (window.__sbxSiteFooter) return;
  window.__sbxSiteFooter = true;

  const LEGAL_LINKS = [
    ['/support/', 'Support'],
    ['/legal/terms-of-use/', 'Terms of Use'],
    ['/legal/privacy-policy/', 'Privacy Policy'],
    ['/legal/cookie-policy/', 'Cookie Policy'],
    ['/legal/copyright-dmca/', 'Copyright and DMCA'],
    ['/legal/content-license-release/', 'Content License and Release']
  ];

  const ext = 'target="_blank" rel="noopener noreferrer"';
  const icon = (label, href, path, viewBox = '0 0 24 24') =>
    `<a href="${href}" class="footer__social-link" ${ext} aria-label="${label}"><svg viewBox="${viewBox}" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg></a>`;

  const SOCIAL = [
    ['YouTube', 'https://www.youtube.com/@stashboxband', 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z'],
    ['Facebook', 'https://www.facebook.com/Stashboxcom/', 'M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z'],
    ['Instagram', 'https://www.instagram.com/stashboxmusic', 'M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z'],
    ['Spotify', 'https://open.spotify.com/artist/0QMZNPEj7A2MFnT9zJGERa', 'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z'],
    ['TikTok', 'https://www.tiktok.com/@stashboxmusic', 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z'],
    ['X (Twitter)', 'https://x.com/stashboxmusic', 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.747l7.73-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z'],
    ['Threads', 'https://www.threads.com/@stashboxmusic', 'M141.537 88.988c-1.399-.589-2.83-1.136-4.266-1.663-2.356-23.915-17.33-37.756-43.717-37.929h-.617c-15.623 0-28.603 6.668-36.622 18.803l13.595 9.333c5.989-9.088 15.399-11.024 22.45-11.024h.39c8.875.057 15.576 2.637 19.919 7.67 3.168 3.707 5.287 8.745 6.324 15.048-7.894-1.34-16.428-1.765-25.43-1.263-24.54 1.416-40.321 15.78-39.22 35.745.558 10.126 5.773 18.853 14.693 24.602 7.538 4.915 17.25 7.322 27.298 6.783 13.327-.77 23.775-5.959 31.053-15.441 5.606-7.064 9.139-16.238 10.673-27.844 6.405 3.864 11.142 8.965 13.767 15.112 4.483 10.332 4.748 27.034-9.028 40.81-12.11 12.11-26.675 17.365-48.687 17.53-24.411-.178-42.859-8.006-54.921-23.268-11.265-14.417-17.082-35.136-17.274-61.566.192-26.43 6.009-47.149 17.274-61.566 12.062-15.262 30.51-23.09 54.921-23.268 24.596.179 43.381 8.048 55.833 23.394 6.127 7.582 10.769 17.2 13.892 28.827l17.13-4.569c-3.747-14.003-9.617-25.892-17.557-35.577C152.752 9.64 130.18-.246 96.944 0h-.16C63.738.195 41.6 10.232 26.51 29.97 13.169 47.564 6.253 72.192 6.021 96.973l-.001.027.001.027c.232 24.781 7.148 49.409 20.49 67.003C41.6 183.768 63.738 193.805 96.784 194h.16c29.73-.217 49.78-7.987 66.826-25.027 22.215-22.204 21.573-50.078 13.943-66.9-5.622-12.265-16.35-22.193-36.176-33.085z', '0 0 192 192']
  ];

  const here = location.pathname.replace(/index\.html$/, '');
  const legalItems = LEGAL_LINKS.map(([href, label]) =>
    `<li><a href="${href}"${here === href ? ' aria-current="page"' : ''}>${label}</a></li>`).join('');

  const html = `
  <div class="footer__inner">
    <div class="footer__brand">
      <a href="/" class="footer__logo" aria-label="Stashbox">
        <img src="/images/branding/stashbox-logo-transparent-rastacolors.png" alt="Stashbox" class="footer__logo-img" loading="lazy" decoding="async">
      </a>
      <p class="footer__tagline">Rock · Reggae · Blues · Originals · South Florida</p>
      <div class="footer__contact">
        <a href="tel:3104086687">310.408.6687</a>
        <a href="mailto:booking@stashbox.com">booking@stashbox.com</a>
      </div>
    </div>
    <div class="footer__nav-cols">
      <div class="footer__col">
        <h4 class="footer__col-title">Tribute Shows</h4>
        <ul>
          <li><a href="/booking/">Stashbox Does Dylan</a></li>
          <li><a href="/booking/">Stashbox Does Sublime</a></li>
          <li><a href="/booking/">Classic Reggae Show</a></li>
        </ul>
      </div>
      <div class="footer__col">
        <h4 class="footer__col-title">Music</h4>
        <ul>
          <li><a href="/radio/">Radio</a></li>
          <li><a href="/blog/01/">What Is Stashbox Radio?</a></li>
          <li><a href="/videos/">Videos</a></li>
          <li><a href="/sessions/">Sessions</a></li>
          <li><a href="/setlists/">Setlists</a></li>
        </ul>
      </div>
      <div class="footer__col">
        <h4 class="footer__col-title">More</h4>
        <ul>
          <li><a href="/about/">About</a></li>
          <li><a href="/past-shows/">Past Shows</a></li>
          <li><a href="https://stashbox.ai/collections/stashbox" ${ext}>Merch Store</a></li>
          <li><a href="/custom/">Custom Music</a></li>
          <li><a href="/radio/report">Report</a></li>
          <li><a href="https://elettro.com" ${ext}>Elettro.com</a></li>
        </ul>
      </div>
      <div class="footer__col" data-global-legal-links="true">
        <h4 class="footer__col-title">Legal</h4>
        <ul>${legalItems}</ul>
      </div>
    </div>
    <div class="footer__social" aria-label="Social links">
      ${SOCIAL.map(([label, href, path, vb]) => icon(label, href, path, vb)).join('')}
    </div>
    <div class="footer__bottom">
      <p class="footer__copy">© ${new Date().getFullYear()} Stashbox · South Florida Live Music · Dean Palermo</p>
      <p class="footer__credit">Built by <a href="https://elettro.com" ${ext}>Elettro.com</a></p>
    </div>
  </div>`;

  function ensureFont() {
    if (document.querySelector('link[data-sbx-footer-font]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700&family=Barlow:wght@400&family=JetBrains+Mono:wght@400&display=swap';
    link.setAttribute('data-sbx-footer-font', 'true');
    document.head.appendChild(link);
  }

  // Keep the last footer row clear of anything pinned to the bottom of the
  // screen (desktop transport bar, mobile mini player, ad bars).
  function bottomOverlayHeight(footer) {
    const vh = window.innerHeight;
    let max = 0;
    document.querySelectorAll('body *').forEach(el => {
      if (footer.contains(el)) return;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') return;
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
      const r = el.getBoundingClientRect();
      if (r.height <= 0 || r.width < window.innerWidth * 0.5) return;
      if (r.height > vh * 0.4) return; // full-screen layers are not bars
      if (Math.abs(r.bottom - vh) > 4) return;
      max = Math.max(max, r.height);
    });
    return Math.ceil(max);
  }

  function mount() {
    if (document.querySelector('.sbx-site-footer')) return;
    ensureFont();
    const footer = document.createElement('footer');
    footer.className = 'sbx-site-footer';
    footer.setAttribute('role', 'contentinfo');
    footer.innerHTML = html;
    document.body.appendChild(footer);

    let pending = false;
    const update = () => {
      pending = false;
      footer.style.paddingBottom = `calc(32px + ${bottomOverlayHeight(footer)}px + env(safe-area-inset-bottom, 0px))`;
    };
    const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(update); } };

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) schedule();
      }).observe(footer);
    }
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('load', schedule, { once: true });
    schedule();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
