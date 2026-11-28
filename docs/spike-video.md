# Spike: video export (Task 2)

Implementation: `src/video.js` (`exportMp4`), test: `tests/browser/video.test.js`, manual page: `public/spike/video.html`.

## Results (Chromium via Playwright, headless, Linux sandbox)

| Path | Wall-clock for 15 s video | Result |
|---|---|---|
| Direct MP4 (`MediaRecorder` `video/mp4`; this Chromium supports it) | 15.0 s (real-time capture) | PASS: `ftyp`, 1080x1920, duration 15.01 s, 3.2 MB |
| Forced WebM + ffmpeg.wasm conversion (`forceConvert: true`) | 35.8 s (15 s recording + about 20.8 s ffmpeg load and convert) | PASS: `ftyp`, 1080x1920, duration 15.01 s, 4.3 MB |

Notes:
- The sandbox Chromium already records MP4 directly, so the conversion path was exercised with the test-only option `forceConvert`.
- ffmpeg is fetched only on the conversion path (test asserts 0 `/vendor/ffmpeg/` requests on the direct path).
- Conversion settings: libx264 `ultrafast`, yuv420p, 30 fps, AAC 128k, `+faststart`, single thread.

## ffmpeg download size

`vendor/ffmpeg/core/ffmpeg-core.wasm` is 32,232,419 bytes (about 10.2 MB gzipped); `ffmpeg-core.js` 111,804 bytes; the `@ffmpeg/ffmpeg` ESM wrapper about 16.7 KB. Total on disk 32,360,894 bytes. It is downloaded only when direct MP4 recording is unavailable. The server/CDN must serve `.wasm` as `application/wasm` and should gzip/brotli it.

## Result of the test

PASSED in Chromium for both paths. NOT tested on iPhone Safari or Android Chrome (no device available to the builder). The user still needs to open `public/spike/video.html` on both and try uploading to TikTok / Instagram / X; record results below.

| Device | Path used | Time | Plays | Accepted by TikTok / IG / X |
|---|---|---|---|---|
| iPhone Safari | (pending) | | | |
| Android Chrome | (pending) | | | |

## Risks seen

- iPhone Safari: the AudioContext must be resumed inside a user gesture (the button click does this, but the export must start from the tap). Safari MP4 recording from `captureStream` may produce fragmented MP4 or variable frame rate; canvas capture while the tab is backgrounded or the screen locks stalls, so the export must stay in the foreground. Memory limits on iOS could break loading a 32 MB wasm plus a 1080x1920 encode if Safari ever falls to the conversion path. The Web Share API with files needs a user gesture.
- Android Chrome: records WebM only if `video/mp4` is unsupported (recent Chrome versions do support MP4), so the ffmpeg path is probable on older versions. Single-thread libx264 at 1080x1920 on a mid-range phone will be several times slower than this machine (here about 20 s); expect 1 minute or more, plus a 10 MB (gzipped) download over mobile data. Consider lower resolution or fallback if too slow.
- Real-time capture means export always takes at least 15 s and drops frames if the main thread is busy; `drawFrame` must stay cheap.
- Direct MP4 from MediaRecorder may use codecs (e.g. VP9 or Opus in MP4) that some uploaders reject; check on the real services.
