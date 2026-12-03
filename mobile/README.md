# Stashbox Radio mobile app

The iPhone and Android app for Stashbox Radio, built with [Capacitor](https://capacitorjs.com): a React + TypeScript web app (`src/`) inside native iOS (`ios/`) and Android (`android/`) shells.

It talks to the same API and accounts as the website (`radio-api/`, prod at `.../prod-v2`). Set `VITE_API_ROOT` (see `.env.example`) to point a build at dev.

## How playback works

Audio plays natively through [`@dwbn/capacitor-plugin-playlist`](https://www.npmjs.com/package/@dwbn/capacitor-plugin-playlist): `AVQueuePlayer` on iOS and Media3 on Android. That's what keeps music going, and moving to the next song, with the screen locked, and what puts the song on the lock screen and Control Center. The web view only draws the interface. All player logic is in `src/lib/player.ts`.

Songs stream as 320 kbps MP3s. Until prod `/radio/songs` returns `audio_stream_url`, the app uses `src/lib/audio-stream-map.json`, built from the web player's map with `node scripts/build-audio-map.mjs`. Songs with no MP3 fall back to the WAV master.

Plays count after 10 seconds of listening, like the website, and go to `POST /radio/track` with `source: mobile_app` and `device_type: ios` or `android` (`src/lib/tracker.ts`).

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
