# LoopMaker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser app where a first-time user picks a genre, taps cells to make a seamless 15-second loop, picks a jacket and title, and shares a 9:16 video to TikTok / Instagram / X; member-only genres sit behind a Stripe monthly plan.

**Architecture:** Static PWA, vanilla JS ES modules, no bundler. Pure logic (genre data, song model, event scheduling, titles) is Node-testable; audio, canvas and video run in the browser and are tested with Playwright. Sound is synthesized with Web Audio and rendered offline into one 15.000 s buffer that loops. Billing and login are small serverless functions in the same repo, modelled on `Nori7000/blue-leaf-striker` (`functions/`, `paylib/`, `supabase/`) but using a separate Supabase project and Stripe account.

**Tech Stack:** JavaScript (ES modules), Web Audio (`OfflineAudioContext`), Canvas, MediaRecorder + vendored single-thread ffmpeg.wasm (only when a direct MP4 is unavailable), Supabase (auth), Stripe (subscription), `node --test`, Playwright (preinstalled Chromium).

**Spec:** `docs/superpowers/specs/2026-11-28-loop-maker-design.md`

## Global Constraints

- Loop length is exactly 15.000 s (`15 * sampleRate` samples); no seam click.
- Tempo must be a multiple of 16 BPM (bars = `bpm / 16`). **Plan refinement of spec 4.3:** also `bars % progression.length === 0`, so the chord progression repeats cleanly. This limits tempos to 64, 128 (any progression length 1/2/4) and 96 (progression length 2 or 3, 6 bars).
- Launch genres: free = lofi (64), pop (128), chiptune (128); member = edm (128), hiphop (64), citypop (96). Genres are data in `src/genres.js`; adding one must need no other code change.
- Parts: drums (kick/snare/hat), bass, chords, melody; 16 steps per bar; the one-bar pattern repeats every bar; the chord follows `progression[bar % progression.length]`.
- Every pitch is constrained by construction: melody in the genre scale, bass in {root, fifth, octave} of the current chord, chords are the chord triad.
- Jackets: 6 patterns x 8 colors, drawn on Canvas, free for everyone.
- Title: own text or random (in-browser templates, ja and en, no external AI); max 20 characters (code points).
- Video: 1080x1920 (9:16), 15 s, final file MP4; free users get a small "Made with LoopMaker" mark, switchable by one option.
- Creating, jacket, title and sharing work without login. Login and checkout only when a locked genre is tapped.
- Gating is client-side only. Draft song autosaves to localStorage.
- All UI text via `L('日本語', 'English')`.
- No secrets in the repo; Stripe/Supabase keys come from environment variables. Price shown is a config value (default 480 JPY).
- Commit after every task (`git commit` with the session trailer lines).

## Review Focus

Inputs the spec implies but does not spell out. Each has a pinning test in the task named.

1. Desktop / browsers without file sharing: share must fall back to download instead of throwing, and a cancelled share sheet is not an error (Task 9).
2. iOS blocks audio until a tap: first Play tap resumes the `AudioContext`; no sound attempt before a gesture (Task 6).
3. A song with every cell off: plays silently, does not crash, export button is disabled with a hint (Tasks 4, 6, 9).
4. Titles that are empty, 100 characters long, or contain emoji / newlines: clamped to 20 code points, empty falls back to random, text fits inside the 1080 px frame (Tasks 7, 9).
5. Corrupt or missing localStorage draft, and the entitlement call failing (offline or error): app starts with a fresh starter song, user treated as free; after login/checkout redirect the same draft is restored (Tasks 6, 10).

---

### Task 1: Scaffold, i18n, test harness

**Files:**
- Create: `package.json` (`"type": "module"`, scripts `test` = `node --test tests/`), `.gitignore`, `index.html` (empty shell with `<div id="app">`), `src/i18n.js`, `tests/i18n.test.js`, `tests/browser/server.js` (static server helper returning `{url, close}`), `README.md` (copy the repo description text; mention how to run tests)

**Interfaces:**
- Produces: `L(ja: string, en: string): string`, `setLang(lang: 'ja'|'en'): void`, `getLang(): 'ja'|'en'`. Initial language: `?lang=` query, then saved choice (`localStorage` key `loopmaker.lang`), then `navigator.language`.
- Produces: `startServer(): Promise<{url: string, close(): Promise<void>}>` serving the repo root.

- [ ] **Step 1: Failing tests** in `tests/i18n.test.js`: `L('あ','a')` returns `'あ'` after `setLang('ja')` and `'a'` after `setLang('en')`; `getLang()` honours a stubbed `globalThis.location.search = '?lang=en'`; saved choice beats `navigator.language`.
- [ ] **Step 2:** Run `node --test tests/` — expect FAIL (module missing).
- [ ] **Step 3:** Implement `src/i18n.js` (tests stub `globalThis.localStorage`, `location`, `navigator`).
- [ ] **Step 4:** Run `node --test tests/` — expect PASS.
- [ ] **Step 5:** Commit.

### Task 2: Video export spike (gates the plan)

**Files:**
- Create: `src/video.js`, `vendor/ffmpeg/` (single-thread `@ffmpeg/ffmpeg` + core, installed with npm then copied; not loaded at startup), `spike/video.html`, `tests/browser/video.test.js`, `docs/spike-video.md`

**Interfaces:**
- Produces: `exportMp4(opts: { drawFrame: (ctx: CanvasRenderingContext2D, t: number) => void, audio: AudioBuffer, onProgress?: (p: number) => void }): Promise<Blob>` — renders 1080x1920 for 15 s, records canvas + audio, returns a Blob of type `video/mp4`. Uses `MediaRecorder` with `video/mp4` directly when `MediaRecorder.isTypeSupported('video/mp4')`; otherwise records WebM and converts with the vendored ffmpeg, loaded lazily on first call.

- [ ] **Step 1: Failing browser test** `exportMp4 returns an MP4`: in Chromium via Playwright, call `exportMp4` with a flat-color `drawFrame` and a 15 s 440 Hz `AudioBuffer`; assert `blob.type === 'video/mp4'`, bytes 4–8 are `ftyp`, and a `<video>` loaded from the blob reports `duration` within 15 ± 0.5 s and `videoWidth/Height` 1080/1920.
- [ ] **Step 2:** Run `node --test tests/browser/video.test.js` — expect FAIL.
- [ ] **Step 3:** Implement `exportMp4` as described. Use a real-time capture loop (`canvas.captureStream(30)` + `MediaStreamAudioDestinationNode`).
- [ ] **Step 4:** Run the test — expect PASS. Record in `docs/spike-video.md`: export wall-clock time, ffmpeg download size, and result.
- [ ] **Step 5:** Build `spike/video.html` (one button: make a test video, download it). Commit, push, and **ask the user to open it on an iPhone (Safari) and an Android phone (Chrome)**, post the result in `docs/spike-video.md`, and upload the file to TikTok / Instagram / X. If conversion is too slow or fails, stop and ask the user about the fallback before continuing (spec section 7).

### Task 3: Genre data

**Files:**
- Create: `src/genres.js`, `tests/genres.test.js`

**Interfaces:**
- Produces: `GENRES: Genre[]`, `getGenre(id: string): Genre`, `validateGenre(g: Genre): string[]` (list of error messages; empty = valid), `barsOf(g: Genre): number` (`g.bpm / 16`).
- `Genre` = `{ id, name: {ja, en}, free: boolean, bpm: number, keyMidi: number, scale: number[] /* semitone offsets, 5-7 notes */, progressions: Chord[][] /* 2-3 presets */, sound: SoundPreset, titleWords: {ja: {adj: string[], noun: string[]}, en: {adj: string[], noun: string[]}}, jacket: {pattern: number, color: number}, starter: StarterPatterns }`; `Chord` = `{ root: number /* semitones above keyMidi */, minor: boolean }`; `SoundPreset` = `{ kick, snare, hat, bass, chord, lead }` each `{ wave: OscillatorType | 'noise', attack, decay, gain, ... }` (builder defines extra fields); `StarterPatterns` = the `drums / bass / chords / melody` part of `Song` (Task 4).

- [ ] **Step 1: Failing tests:** `GENRES.map(g => g.id)` equals `['lofi','pop','chiptune','edm','hiphop','citypop']`; free ids are exactly `lofi, pop, chiptune`; BPMs are `64,128,128,128,64,96`; every `validateGenre(g)` returns `[]`; `validateGenre` flags a copy with `bpm: 100` and a copy whose progression length does not divide `barsOf`; each genre has >= 2 progressions and >= 20 words in each title list.
- [ ] **Step 2:** Run tests — FAIL.
- [ ] **Step 3:** Implement the six genres as data plus `validateGenre` (rules: bpm % 16 === 0; bars % every progression length === 0; scale 5–7 ascending offsets within 0–11; names and titleWords present in both languages).
- [ ] **Step 4:** Run tests — PASS. **Step 5:** Commit.

### Task 4: Song model and event schedule

**Files:**
- Create: `src/song.js`, `tests/song.test.js`

**Interfaces:**
- Consumes: `Genre` from Task 3.
- Produces: `STEPS = 16`; `Song` = `{ genreId, progression: number, drums: {kick: boolean[16], snare: boolean[16], hat: boolean[16]}, bass: (0|1|2|null)[16] /* 0 root, 1 fifth, 2 octave */, chords: boolean[16], melody: (number|null)[16] /* index into genre.scale */ }`; `createStarterSong(genre: Genre): Song`; `randomizeSong(genre: Genre, rng: () => number): Song`; `setCell(song: Song, part: 'kick'|'snare'|'hat'|'bass'|'chords'|'melody', step: number, value: boolean|number|null): Song` (returns a new song); `isEmpty(song: Song): boolean`; `buildEvents(song: Song, genre: Genre): NoteEvent[]` where `NoteEvent = { time: number /* s */, dur: number, voice: 'kick'|'snare'|'hat'|'bass'|'chord'|'lead', midi?: number }`.

- [ ] **Step 1: Failing tests:** `buildEvents(createStarterSong(g), g)` for every genre has all `time` in `[0, 15)` and is non-empty; step time is `(bar*16 + step) * 60 / bpm / 4`; **property test**: for each genre and 200 seeded `randomizeSong` results, every melody event's pitch class is in `genre.scale` (relative to `keyMidi`), every bass event's pitch class is root/fifth of the current bar's chord, every chord event is the chord's triad; `setCell` does not mutate its input; `isEmpty` is true for an all-off song (Review Focus 3) and `buildEvents` returns `[]` for it.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit.

### Task 5: Offline render and player

**Files:**
- Create: `src/audio.js`, `tests/browser/audio.test.js`

**Interfaces:**
- Consumes: `buildEvents`, `Song`, `Genre`.
- Produces: `LOOP_SECONDS = 15`; `renderLoop(song: Song, genre: Genre, sampleRate?: number /* default 44100 */): Promise<AudioBuffer>`; `createPlayer(ctx: AudioContext): { start(buf: AudioBuffer): Promise<void>; stop(): void; position(): number /* 0..1 */; readonly playing: boolean }`.
- Seam rule: render `15 s + 2 s` tail, then add the tail samples onto the start of the buffer and cut to exactly `15 * sampleRate` samples (notes ringing past the end wrap onto the beginning). Soft-limit so every sample stays within [-1, 1].

- [ ] **Step 1: Failing browser tests** for each genre's starter song: `buffer.length === 15 * 44100`; max `|sample|` <= 1; the largest absolute difference between the last sample and the first sample (the wrap) is < 0.2; an empty song renders silence (max |sample| < 1e-6) without throwing; the buffer is not silent for the starter song (RMS > 0.01).
- [ ] **Step 2:** FAIL. **Step 3:** Implement synth voices per `genre.sound`. **Step 4:** PASS. **Step 5:** Commit.

### Task 6: App shell, editor UI, draft persistence

**Files:**
- Create: `src/app.js`, `src/storage.js`, `src/access.js` (stub always-free for now: `isGenreUnlocked(genre, ent: {member: boolean}): boolean` = `genre.free || ent.member`), `style.css`, `tests/storage.test.js`, `tests/browser/app.test.js`; Modify: `index.html`

**Interfaces:**
- Produces: `saveDraft(d: Draft): void`, `loadDraft(): Draft | null` with `Draft = { song: Song, jacket: {pattern: number, color: number}, title: {mode: 'own'|'random', text: string} }`; key `loopmaker.draft.v1`; corrupt JSON, wrong shape or missing storage returns `null`.
- Screens: genre list (locked genres shown with a lock and a member prompt, no checkout yet) -> editor (4 part grids, play/stop with moving playhead, "おまかせ" randomize, progression preset picker, genre starter song loaded on entry) -> (jacket/title and export arrive in Tasks 8–9).
- Mobile-first, one column, tap targets >= 44 px.

- [ ] **Step 1: Failing tests:** `loadDraft` returns `null` for `'{bad'`, for `'{}'`, and when `localStorage` throws (Review Focus 5); round trip equality. Browser: tapping a kick cell toggles it and survives page reload; the first Play tap calls `AudioContext.resume()` and no `AudioContext` is `running` before any tap (Review Focus 2); tapping a locked genre shows the member prompt and does not open the editor; with all cells cleared Play does not throw and the export area shows a disabled state hint (Review Focus 3).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit.

### Task 7: Titles

**Files:**
- Create: `src/titles.js`, `tests/titles.test.js`

**Interfaces:**
- Consumes: `Genre.titleWords`.
- Produces: `generateTitle(genre: Genre, lang: 'ja'|'en', rng: () => number): string`; `clampTitle(s: string): string` (strip newlines, trim, keep at most 20 code points via `Array.from`); `resolveTitle(draftTitle: Draft['title'], genre: Genre, lang: 'ja'|'en', rng: () => number): string`.

- [ ] **Step 1: Failing tests:** `generateTitle` is deterministic for a seeded rng, uses a word from the genre list, differs across rngs for >= 8 of 10 seeds; `clampTitle('あ'.repeat(100)).length === 20`; `clampTitle('a\nb  ')` has no newline; emoji (`'😀'.repeat(30)`) clamps to 20 code points without splitting a surrogate pair; `resolveTitle({mode:'own', text:'   '}, ...)` falls back to a generated title (Review Focus 4).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Wire into the app: "own / random" toggle, "引き直す" button, 20-char input. Commit.

### Task 8: Jacket

**Files:**
- Create: `src/jacket.js`, `tests/browser/jacket.test.js`; Modify: `src/app.js`

**Interfaces:**
- Produces: `JACKET_PATTERNS: string[]` (6 ids), `JACKET_COLORS: {id: string, bg: string, fg: string}[]` (8), `drawJacket(ctx: CanvasRenderingContext2D, size: number, sel: {pattern: number, color: number}): void` (deterministic, no randomness), `recommendedJacket(genre: Genre): {pattern: number, color: number}`.

- [ ] **Step 1: Failing browser test:** for all 48 combinations, drawing on a 300 px canvas yields > 5% pixels that differ from the background color, and drawing twice gives byte-identical pixels; all 6 patterns produce different images for the same color.
- [ ] **Step 2:** FAIL. **Step 3:** Implement six patterns (builder's design; distinct shapes, e.g. circles, stripes, waves, grid, sun, stars). **Step 4:** PASS. **Step 5:** Add the pattern/color picker to the app, preselect `recommendedJacket(genre)`; commit.

### Task 9: Video from the app, and sharing

**Files:**
- Create: `src/share.js`, `src/videoFrame.js`, `tests/browser/share.test.js`; Modify: `src/app.js`

**Interfaces:**
- Consumes: `exportMp4` (Task 2), `drawJacket`, `resolveTitle`, `renderLoop`.
- Produces: `drawFrame(ctx, t, {title: string, jacket: {pattern: number, color: number}, watermark: boolean}): void` in `videoFrame.js` (jacket centered, title wrapped inside 1080 px with side margin, progress bar from `t / 15`, small "Made with LoopMaker" bottom-right when `watermark`); `shareVideo(blob: Blob, title: string): Promise<'shared'|'downloaded'|'cancelled'>` — uses `navigator.share({files})` when `navigator.canShare({files})`; otherwise downloads the file and returns `'downloaded'`; `AbortError` returns `'cancelled'`.
- App: "動画を作る" button shows progress, then a share button; disabled with a hint when `isEmpty(song)`. Watermark is on unless the user is a member (`const WATERMARK_FOR_FREE = true` in `config.js`).

- [ ] **Step 1: Failing browser tests:** with `navigator.share` undefined, `shareVideo` triggers a download and resolves `'downloaded'`; with a stub throwing `DOMException('x','AbortError')` it resolves `'cancelled'`; with a stub that succeeds it resolves `'shared'`; `drawFrame` with a 100-character title draws no title pixels outside x in [60, 1020] (Review Focus 1 and 4).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit.

### Task 10: Login, member check, Stripe, legal page

**Files:**
- Create: `functions/api/` (`me`, `checkout`, `portal`, `stripe-webhook`), `paylib/shared.js`, `supabase/schema.sql`, `src/billing.js`, `tokushoho.html`, `tests/billing.test.js`, `tests/functions.test.js`; Modify: `src/access.js`, `src/app.js`, `config.js`

- [ ] **Step 1:** Read `functions/`, `paylib/shared.js`, `supabase/2026-11-subscriptions.sql` and `tokushoho.html` in `Nori7000/blue-leaf-striker` (GitHub MCP `get_file_contents`) and follow its hosting layout and handler style. Do not reuse its Supabase project or Stripe keys; read them from environment variables.

**Interfaces:**
- Produces: `GET /api/me` -> `{ member: boolean }` (false when not logged in); `POST /api/checkout` -> `{ url: string }`; `POST /api/portal` -> `{ url: string }`; `POST /api/stripe-webhook` verifies the Stripe signature and writes subscription status to Supabase; client `getEntitlement(): Promise<{member: boolean}>` (any network or HTTP error resolves `{member: false}`), `startCheckout(): Promise<void>`, `openPortal(): Promise<void>`.

- [ ] **Step 2: Failing tests:** `getEntitlement` resolves `{member:false}` when `fetch` rejects and when it returns 500 (Review Focus 5); webhook handler rejects a bad signature with 400 and accepts a valid one (use Stripe's test signing helper with a fixed secret); `isGenreUnlocked` truth table (free/member x genre free/locked); browser test: tap locked genre while logged out -> login prompt, `loopmaker.draft.v1` unchanged, and after a simulated return from checkout (`?checkout=success`) the draft is restored and entitlement is re-fetched.
- [ ] **Step 3:** FAIL. **Step 4:** Implement, including login (Supabase magic link), the member prompt with the config price (`PRICE_JPY = 480`), a cancel/manage button, and `tokushoho.html` with clearly marked fields for the operator's business details. **Step 5:** PASS; commit.
- [ ] **Step 6:** List for the user, in the final message, what only they can supply: Supabase project URL and key, Stripe keys and price id, business details for `tokushoho.html`, final price.

### Task 11: PWA, language pass, deploy

**Files:**
- Create: `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, `service-worker.js` (cache the app shell only; never cache `/api/*`; never cache `vendor/ffmpeg`), `tests/browser/e2e.test.js`; Modify: `index.html`, `README.md`

- [ ] **Step 1: Failing e2e test (Chromium, mobile viewport 390x844):** the full free flow with no login: pick lofi -> tap three cells -> Play -> choose jacket -> random title -> make video (stub `exportMp4` for speed) -> share falls back to download; fails if any `console.error` fires or a request to an external host is made.
- [ ] **Step 2:** FAIL. **Step 3:** Implement PWA files; scan all UI strings and confirm each uses `L(ja, en)` (add a test that greps `src/app.js` for string literals passed to `textContent` without `L(`). **Step 4:** PASS. **Step 5:** Deploy config to match `blue-leaf-striker` hosting; update README (run, test, env vars); commit and push.

---

## Self-review notes

- Spec coverage: 4.1 Task 3/10; 4.2 Tasks 4/6; 4.3 Tasks 3/5; 4.4 Task 8; 4.5 Task 7; 4.6 Tasks 2/9; 4.7 Task 10; 4.8 Tasks 1/11; "first experiment" Task 2.
- One deviation from the spec: tempos are further limited by `bars % progression.length === 0` (see Global Constraints).
