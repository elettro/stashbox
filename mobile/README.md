# Stashbox Radio mobile app

The iPhone and Android app for Stashbox Radio, built with [Capacitor](https://capacitorjs.com): a React + TypeScript web app (`src/`) inside native iOS (`ios/`) and Android (`android/`) shells.

It talks to the same API and accounts as the website (`radio-api/`, prod at `.../prod-v2`). Set `VITE_API_ROOT` (see `.env.example`) to point a build at dev.

## How playback works

Audio plays natively through [`@dwbn/capacitor-plugin-playlist`](https://www.npmjs.com/package/@dwbn/capacitor-plugin-playlist): `AVQueuePlayer` on iOS and Media3 on Android. That's what keeps music going, and moving to the next song, with the screen locked, and what puts the song on the lock screen and Control Center. The web view only draws the interface. All player logic is in `src/lib/player.ts`.

Songs stream as 320 kbps MP3s. Until prod `/radio/songs` returns `audio_stream_url`, the app uses `src/lib/audio-stream-map.json`, built from the web player's map with `node scripts/build-audio-map.mjs`. Songs with no MP3 fall back to the WAV master.

Plays count after 10 seconds of listening, like the website, and go to `POST /radio/track` with `source: mobile_app` and `device_type: ios` or `android` (`src/lib/tracker.ts`).

## Multi-Cam (film a show)

Listeners turn their phone into one of the band's cameras (Shows tab → *Film the show*). Shows, the band's *Start song* cue and the clips live in Elettro OS MultiCam (elettro/elettro-brand-os, `docs/multicam/ELETTRO-MULTICAM-SPEC.md`). The app calls `https://os.elettro.com/api/multicam/app` with the listener's Stashbox access token (`src/lib/multicam.ts`; override with `VITE_MULTICAM_API`).

- **In builds that set `VITE_MULTICAM=1`** (the TestFlight workflow's Multi-Cam switch; v1.0 shipped without it).
- **On/off from Elettro OS, no app update.** The Shows tab shows *Film the show* only while a show is ticked *Public in the Stashbox app* at os.elettro.com/multicam (open, or taking late clips). The app asks the signed-out `app-config` op when it opens and every minute on the Shows tab, and keeps the last answer.
- **Camera:** `@capgo/camera-preview` behind the web view (HEVC, HD or 4K, stabilization). While the camera is open the app polls the cue about once a second, corrects for the phone's clock, counts down and records; *Stop* on the host page stops it. Exact sync happens in the edit, by sound.
- **Uploads:** `src/lib/multicam-uploads.ts`. Each clip is copied to `Library/multicam/`, then sent as one signed PUT by `@capgo/capacitor-uploader` (iOS background `URLSession`), so it keeps going with the phone locked. The queue is saved and resumes when the app opens.
- **Camera roll:** `@capawesome/capacitor-file-picker` (`pickVideos`).

## AR tab: lenses (web, iPhone and Android)

- **Jump Meter** (Off The Wall, 2026-12-12): a card under the scanner opens `https://ar.elettro.com/offthewall/jump?app=stashbox` in the in-app browser. Point at a jumper: live height and hang time (estimates), jump count and best, then *Save my best jump* makes a branded slow-mo clip to share. Same page as on ar.elettro.com (source: elettro/elettro-brand-os `apps/ar-viewer/src/lens/jump-meter/`), so lens changes need no app update. List in `AR_LENSES` (`src/lib/ar.ts`).
- **Shown only in builds with `VITE_AR_LENSES=1`**: the TestFlight workflow's *AR lenses* switch (on by default) and the Android release workflow's (off by default).

## AR tab: native scanner (iPhone, ARKit)

- **Off unless the build sets `VITE_ARKIT=1`** (the iOS TestFlight workflow's *Native AR* switch). Without it, and always on Android, the AR tab opens the web scanner (`https://ar.stashbox.com/stashbox/radio?app=stashbox`) in the in-app browser.
- **Same covers as the web scanner.** `src/lib/ar-native.ts` reads `ar.stashbox.com/domains.json`, each brand's `manifest.json` and its cover sets (Stashbox Radio set first, then every brand in `_scan`). Its pure helpers mirror `apps/ar-viewer/src/logic.js` in elettro/elettro-brand-os; keep them in step. New covers need no app update.
- **Native part:** `ios/App/App/StashboxARPlugin.swift` (registered in `MainViewController.swift`). It downloads each trigger's luminance image (cached in Caches/ar-targets), makes ARKit reference images and runs `ARImageTrackingConfiguration` in an `ARSCNView` behind the see-through web view. Up to 100 covers are watched at once; more take turns every 3 s while none is in view. The other brands' covers (the 20 demo covers on elettro.com/ar) are in every turn; the Radio songs rotate. It draws only what sits on a cover (video, gallery, a song's artwork and VEC clips); `src/screens/ARCamera.tsx` draws the buttons, the scan tip, the Playlist and the panels.
- Songs play in the app's own player. The built-in 3D models (vinyl, solar panel) are drawn natively in SceneKit (they stay in front of the camera when the cover leaves the frame), the scratch card is `src/components/ScratchCard.tsx` and the SolarMeister savings calculator is `src/components/SavingsCalculator.tsx` (same math as the web scanner). Forms aren't native yet: those covers show *Open in web AR*.

## Develop

```
npm install
npm run dev        # the interface in a browser (plays through HTML audio)
npm test
npm run sync       # build and copy into ios/ and android/
npm run ios        # open in Xcode (Mac only)
npm run android    # open in Android Studio
```

No Mac? The `Mobile app build` GitHub workflow builds both apps on every change to `mobile/`, and the Android APK is downloadable from the run.

## Versions

Capacitor 8 (the playlist plugin targets Capacitor 8), iOS 17+, Android 7+ (API 24).
