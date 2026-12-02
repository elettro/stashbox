# SR-BUG-0029 - Shared song links show no song artwork in social previews

Status: Closed
Severity: High
Area: Player / Share / SEO
Environment: DEV V2 (fixed) / PROD (rollout pending)
Date reported: 2026-12-02
Date fixed: 2026-12-02
Date closed: 2026-12-02
Reported by: Dean

## Symptom

Sharing a song link such as `https://stashbox.com/radio/?song=streets-of-new-york-03b-stashbox` to Facebook showed only the generic title "Stashbox Radio | Streaming Player" with no song image. X, LinkedIn, iMessage, WhatsApp and Slack showed the same generic card.

## Reproduction

1. Share any song from Stashbox Radio (mobile or desktop share button).
2. Paste the link into the Facebook Sharing Debugger or a post composer.
3. Expected: the song title, artist and song artwork.
4. Actual: "Stashbox Radio | Streaming Player", no image.

## Root cause

stashbox.com is static GitHub Pages. Every `/radio/?song=<key>` link serves the same `radio/index.html`, and link crawlers do not run the player JavaScript that loads the song. `radio/index.html` and `radio/desktop/index.html` had no `og:` or `twitter:` tags at all, so crawlers fell back to the page `<title>` with no image.

Secondary cause found during rollout: pushes made with `GITHUB_TOKEN` do not start `pages-deploy.yml`, so pages committed by a workflow never reached the live site.

## Fix

- `.github/scripts/build-song-share-pages.mjs` reads the public Radio API (`/radio/songs` and `/radio/songs/{key}/artwork-images`) and writes one static page per song at `radio/dev/song/<key>/` (DEV) or `radio/song/<key>/` (PROD). Each page has `og:title`, `og:description`, `og:url`, `og:image` (+ type, width, height, alt) and `twitter:card`. Image choice: 16x9 artwork (1672x941 or 1920x1080), then 21x9, then 1x1, matching the API's 16x9 fallback order. The page forwards people to the player with `?song=<key>`.
- `.github/workflows/build-song-share-pages.yml` rebuilds hourly (DEV only on schedule; PROD by manual run) and starts `pages-deploy.yml` after publishing.
- DEV V2 share buttons (mobile and desktop) copy `https://stashbox.com/radio/dev/song/<key>/`.
- Root `404.html` forwards `/radio/song/<key>/` and `/radio/dev/song/<key>/` for songs whose page is not built yet to the player.

## Files changed

- `.github/scripts/build-song-share-pages.mjs`
- `.github/scripts/build-song-share-pages.test.mjs`
- `.github/workflows/build-song-share-pages.yml`
- `404.html`
- `radio/dev/song/*/index.html` (generated)
- `radio/dev/v2/v2-recovery.js`
- `radio/dev/v2/v2-share-count.js`
- `radio/dev/v2/desktop/desktop-share-isolation.js`
- `radio/dev/v2/index.html`, `radio/dev/v2/desktop/index.html` (cache busters)

## Commits

- `1073ec49e2f95df9f90154b10f9e6d67d87d0d1b` (PR #1145)
- `03d92069bc00370ff9e20ad2c6ef9eaac79ff319` (PR #1147)

## Verification

- Unit tests: `node --test .github/scripts/build-song-share-pages.test.mjs` (5/5).
- Local Playwright: share page forwards to the DEV player; DEV mobile and desktop share buttons copy the new link.
- Workflow run 46946971186 built DEV pages and started the site deploy (run 46947055567, success).
- Facebook Sharing Debugger on `https://stashbox.com/radio/dev/song/streets-of-new-york-03b-stashbox/` returned 206 with the share page as canonical URL (206 is normal: Facebook sends a range request). The preview image itself was not yet confirmed when Dean asked for this record to be closed on 2026-12-02.

## Regression risks

- PROD still uses `?song=` links until PROD pages are built and PROD share buttons are switched.
- Facebook caches previews; old links need "Scrape Again" in the Sharing Debugger.
- Songs missing 16x9 artwork (2026-12-02 PROD: dirty-bird-20a, marie-claude, fyahball-07a) fall back to 1x1 and get a small card.
- If merges to `main` stop triggering `pages-deploy.yml` (seen 2026-12-02 after 16:53 UTC), new pages stay unpublished until the deploy is run.

## Related bugs

- `SR-BUG-0005`, `SR-BUG-0020` (share counting and share click paths)

## Future repair procedure

1. Run the Sharing Debugger on the `/radio/song/<key>/` (or DEV) URL, not the `?song=` URL.
2. 404 with GitHub's "Page not found": the page is not deployed. Check that the file exists on `main`, then the latest `Deploy stashbox.com to GitHub Pages` run.
3. Wrong or missing image: call `{API}/radio/songs/<key>/artwork-images` and check the 16x9 URL, then re-run `Build Song Share Pages`.
4. Never add `og:url` pointing at `/radio/?song=`; Facebook would re-scrape that generic page.
