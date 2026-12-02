# editit 🎬

A **VN-style professional video editor** that runs 100% in the browser and installs on Android like a native app.
Multi-track timeline, filters, transitions, text, stickers, speed control, canvas ratios and real export — built entirely on
**open web technology** (Canvas 2D, WebAudio, MediaRecorder, IndexedDB). No uploads, no accounts: every byte of your media
stays on your device.

> Inspired by the VN Video Editor UX. Built from scratch with open-source libraries — no proprietary code or assets copied.

## ✨ Features

**Timeline & editing**
- Multi-track timeline: video/photo track, audio track, text track, sticker track
- Drag to reorder, edge-handles to trim, split at playhead, delete
- Ripple re-flow of the video track (no black gaps), transition-aware overlaps
- Undo / redo history (50 steps) + autosave to IndexedDB
- Pinch-free zoom controls, ruler scrubbing, auto-follow playhead

**Effects & looks**
- 14 VN-style filter presets (Vivid, Cinema, Retro, Noir, Cool, Warm, Golden, Fade, Cyber, Teal&Orange, Dream, VHS…) with intensity + custom adjustments (brightness, contrast, saturation, tint)
- 7 transitions: Cross Fade, White Flash, Slide, Zoom, Wipe, Blur
- Global effects: vignette, film grain, camera shake, glow
- Per-clip rotate / flip H / flip V, fade in/out (video + audio)

**Text & stickers**
- Styled text: 6 fonts, colors, box/bar backgrounds, bold/italic, alignment, shadow, outline
- Text animations: Fade, Rise, Pop, Typewriter, Slide
- Drag text & emoji stickers directly on the preview
- 72 emoji stickers with size/rotation controls

**Speed & canvas**
- Speed 0.1×–5× (slow-mo & time-lapse), timeline length updates live
- Aspect ratios: 9:16, 16:9, 1:1, 4:5, 4:3, Original
- Background modes: Fill (crop), Blur (blurred cover), Color

**Audio**
- Add music, per-clip volume, fade in/out, mute original video sound
- Waveform display on audio clips

**Export**
- SD 480p / HD 720p / FHD 1080p / Original resolution, 24/30/60 fps
- MP4 when the browser supports it (modern Android Chrome), else WebM
- Progress ring, cancel, download, native share, saved to an in-app Exports library

**App-like experience**
- PWA: installable ("Add to home screen"), offline app-shell, standalone display, Android back-button support (Capacitor)
- Dark premium UI, safe-area aware, touch-first, haptic feedback on key actions
- Keyboard shortcuts on desktop (space, S, Del, Ctrl+Z/Y, arrows)

## 🚀 Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Production build + preview:

```bash
npm run build
npm run preview    # serves dist/ (PWA + service worker active)
```

Regenerate app icons (PWA + Android):

```bash
npm run icons
```

## 📱 Use it as an Android app

### Option A — PWA (no build tools needed)
1. Open the app in Chrome on Android (or run `npm run build && npm run preview` and open it from your phone).
2. Chrome menu → **Add to home screen** (the in-app **Install app** button also works).
3. Launches standalone, full-screen, works offline. Media lives in IndexedDB, so projects persist.

### Option B — Real APK (auto-built on GitHub, no tools needed)
Every push to `main` (or a manual **Actions → Build Android APK → Run workflow**) builds a
installable debug APK on GitHub's servers and attaches it to the run:

1. Open the repo → **Actions** tab → latest "Build Android APK" run.
2. Scroll to **Artifacts** → download `editit-debug-apk`.
3. Unzip → `app-debug.apk` → copy to your phone → tap to install
   (allow "Install unknown apps" when asked).

Releases also carry the APK: **Releases → editit v1.2.0 → Downloads**.

### Option C — Build the APK yourself (Capacitor + Android Studio)
The `android/` platform project is already generated (Capacitor 8):

```bash
npm run android:sync     # rebuild web assets + sync into android/
npm run android:open     # opens the project in Android Studio
```

Then in Android Studio: **Build → Build Bundle(s)/APK(s) → Build APK(s)**.
Or from the CLI with an Android SDK installed:

```bash
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Requires: Node 20+ (Capacitor 8), Android Studio / SDK 34+. The app id is `com.editit.videoeditor`
(see `capacitor.config.ts`).

## 🧠 How it works (open-source engine)

| Layer | Tech |
| --- | --- |
| UI | React 18 + TypeScript + Vite, custom dark CSS (VN-inspired) |
| State | zustand + immer, snapshot history, debounced autosave |
| Timeline model | `Project → Tracks(video/audio/text/sticker) → Clips` in `src/lib/types.ts` |
| Renderer | Pure Canvas-2D frame renderer `src/engine/render.ts` — filters via `ctx.filter`, transitions, text animation, stickers, grain/vignette/shake/glow |
| Playback | Master rAF clock `src/engine/playback.ts`; hidden pooled `<video>/<audio>` elements kept in sync (rate, seek-drift correction, WebAudio gain fades) |
| Audio graph | WebAudio: element → gain → master → monitor + export tap |
| Export | `src/engine/exporter.ts` — renders the timeline once in real time to an offscreen canvas, captures `canvas.captureStream()` + audio stream with **MediaRecorder** (MP4/H.264 when supported, else VP9/Opus WebM) |
| Storage | IndexedDB (projects, asset blobs, thumbnails, waveforms, exports) via `src/lib/db.ts` |
| App shell | PWA manifest + service worker (`public/sw.js`), Capacitor for APK builds |

Everything is deterministic and local — the same code path powers preview and export.

## 📂 Project structure

```
src/
  lib/        types, constants (filters/ratios/presets), helpers, IndexedDB layer
  engine/     media pool + audio graph, canvas renderer, playback clock, exporter
  state/      zustand store (all editing actions, history, autosave)
  components/
    home/     projects + exports library
    editor/   preview stage, timeline, tool panels, sheets
    common/   sheets, sliders, chips, toggles
scripts/      zero-dependency PNG icon generator
android/      Capacitor platform project (APK builds)
public/       PWA manifest, service worker, icons
```

## 🗺️ Roadmap ideas

- Keyframe animation (position/scale/opacity over time)
- Picture-in-picture / multi video tracks
- Record voice-over & camera clips in-app
- ffmpeg.wasm offline transcode for guaranteed MP4 on every browser
- LUT (.cube) import for advanced color

## 📄 License

MIT — see `LICENSE`. Built with open-source software: React, Vite, TypeScript, zustand, immer, Capacitor.