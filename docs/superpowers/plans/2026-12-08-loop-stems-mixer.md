# LoopMaker v2: Stems Mixer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the synthesized step sequencer, for genres that have recorded loops, with a mixer where the user picks one 15-second loop per part (drums, bass, keys, lead) and shares the result as before; build the offline pipeline that turns ACE Music songs into those loops.

**Architecture:** A manifest per genre (`public/audio/loops/<genre>/manifest.json`) lists loop files per part. A loader decodes them to exactly 15 s buffers; a mixer plays the chosen ones in sync with bar-quantized switching, and renders the same mix offline for the video. An offline Python tool (`tools/stems/`, run on the user's PC) separates stems with Demucs, aligns, cuts, normalizes and writes manifests and provenance. Work that needs no ACE audio is built and tested first using placeholder loops rendered from our own synth.

**Tech Stack:** JavaScript ES modules, Web Audio, Playwright + `node --test`; Python 3 (numpy, scipy, librosa, soundfile, pyloudnorm, pytest; Demucs only in the separation step).

**Spec:** `docs/superpowers/specs/2026-12-08-loop-stems-mixer-design.md` (read section 2 "Gates" first). Earlier spec/plan: `docs/superpowers/specs/2026-11-28-loop-maker-design.md`, `docs/superpowers/plans/2026-11-28-loop-maker.md`.

## Global Constraints

- Every loop is exactly `15 * sampleRate` samples (15.000 s). Tempo is a multiple of 16 BPM with `bars = bpm / 16` (64 BPM = 4 bars, 96 = 6, 128 = 8).
- Parts, in this order: `drums`, `bass`, `keys`, `lead`. Up to 4 variants per part; each part may also be "none" (`null`). Variant ids look like `d1`, `b2`, `k3`, `l4`.
- Switching a variant while playing takes effect at the next bar start, never mid-bar; a fade of 5 ms hides clicks.
- At most 8 decoded loop buffers are kept in memory at once (iPhone memory).
- Playback starts without a render step; the video uses `renderMix` (offline) and must sound like the live mix.
- **Gate:** no file under `public/audio/loops/` may have `"source": "ace"` in its manifest unless `docs/gates/ace-redistribution-confirmed.md` exists (the user creates it after ACE Music answers the email). Until then ACE-derived audio stays out of the repo's deployed folder (`assets-src/` is gitignored).
- Prefer ACE-Step v1.5 for generation (no credits, rights independent of a subscription); other models only while a paid plan is active. Record provenance for every loop (song id, model, generation date, plan at generation, prompt, source window).
- All UI text through `L('日本語', 'English')`; the existing lint test on `public/src/app.js` must stay green.
- Commit after every task with the session trailer lines.

## Review Focus

1. Memory: switching variants many times never keeps more than 8 decoded buffers (Task 2).
2. Quantized switching: two quick changes before the bar ends — the last wins; a change while stopped applies on the next start (Task 3).
3. A missing, corrupt or wrong-length loop file: that part plays silence, the rest keeps playing, no exception, a message is shown; a missing manifest falls back to the legacy sequencer for that genre (Tasks 2, 5).
4. The first Play tap must create and resume the AudioContext inside the tap; loading shows a busy state; export while loops are still loading waits for them (Task 5).
5. Live mix versus `renderMix` of the same selection: same levels, within 1 dB RMS, seamless seam, peak <= 1 (Task 3).

---

### Task 1: Manifest model and gate test

**Files:**
- Create: `public/src/loops/manifest.js`, `tests/loops-manifest.test.js`, `tests/gates.test.js`

**Interfaces:**
- Produces: `PARTS: ['drums','bass','keys','lead']`; `type Manifest = { genre: string, source: 'placeholder'|'ace', bpm: number, bars: number, key: string, seconds: 15, sampleRate: number, parts: Record<Part, Variant[]> }`; `type Variant = { id: string, file: string, label: {ja: string, en: string}, lufs: number }`; `type Mix = Record<Part, string|null>`; `validateManifest(m: unknown): string[]` (empty = valid); `manifestUrl(genreId: string): string` (`/audio/loops/<id>/manifest.json`); `loopUrl(genreId: string, file: string): string`; `defaultMix(m: Manifest): Mix` (first variant of drums, bass, keys; lead null); `randomMix(m: Manifest, rng: () => number): Mix`; `isValidMix(m: Manifest, mix: unknown): boolean`.

- [ ] **Step 1: Failing tests** (`tests/loops-manifest.test.js`): a valid sample passes; each of these yields an error: `bpm: 100`, `bars` not `bpm/16`, `seconds: 14`, a missing part, 5 variants in a part, duplicate ids, id not matching `^[dbkl]\d$` for its part, non-relative `file`, `source: 'other'`. `defaultMix` picks `d1,b1,k1,null`. `randomMix` with a seeded rng is deterministic, only picks existing ids or null. `isValidMix` rejects unknown ids and extra keys. `tests/gates.test.js`: walk `public/audio/loops/*/manifest.json`; if any has `source: 'ace'`, assert `docs/gates/ace-redistribution-confirmed.md` exists; also assert every manifest passes `validateManifest` and a `PROVENANCE.json` sits next to it.
- [ ] **Step 2:** Run `node --test tests/loops-manifest.test.js tests/gates.test.js` — expect FAIL (module missing).
- [ ] **Step 3:** Implement `manifest.js` per the interface.
- [ ] **Step 4:** Run the same command — PASS (the gate test passes vacuously while no manifests exist).
- [ ] **Step 5:** Commit.

### Task 2: Loop loader with a bounded cache

**Files:**
- Create: `public/src/loops/loader.js`, `tests/browser/loops-loader.test.js`

**Interfaces:**
- Consumes: Task 1 `Manifest`, `manifestUrl`, `loopUrl`.
- Produces: `LOOP_CACHE_MAX = 8`; `loadManifest(genreId: string): Promise<Manifest|null>` (cached; `null` and one `console.warn` on any failure or invalid manifest); `loadLoop(genreId: string, part: Part, variantId: string, sampleRate?: number /* 44100 */): Promise<AudioBuffer|null>` (decoded, mono or stereo kept, length forced to exactly `15*sampleRate`: longer files have the excess folded onto the start, shorter ones zero-padded; `null` and one warning on failure); `loopCacheSize(): number`; `clearLoopCache(): void`.

- [ ] **Step 1: Failing browser tests** (loops are served with `page.route` returning WAV bytes built inside the test): decoded length is exactly `15*44100` for files of 15 s, 15.5 s (excess folded: energy appears at the start) and 14 s; a 404 and a garbage file return `null` without throwing and warn once; loading 12 distinct loops keeps `loopCacheSize() <= 8` and the most recent 8 stay cached; a repeated load of a cached loop does not refetch (count requests); an invalid manifest returns `null`.
- [ ] **Step 2:** Run `node --test tests/browser/loops-loader.test.js` — FAIL.
- [ ] **Step 3:** Implement `loader.js` (LRU by last use; decode with `decodeAudioData` on a context at `sampleRate`).
- [ ] **Step 4:** Run — PASS. **Step 5:** Commit.

### Task 3: Mixer (live playback and offline render)

**Files:**
- Create: `public/src/loops/mixer.js`, `tests/browser/loops-mixer.test.js`

**Interfaces:**
- Consumes: Task 1 `Mix`, `Manifest`; Task 2 `loadManifest`, `loadLoop`.
- Produces: `PART_GAIN = { drums: 1, bass: 0.9, keys: 0.8, lead: 0.7 }`; `createMixer(ctx: AudioContext): { load(genreId: string): Promise<Manifest|null>; setMix(mix: Mix): Promise<void>; start(): Promise<void>; stop(): void; position(): number /* 0..1 */; readonly playing: boolean; readonly missing: string[] /* "part:variant" that failed to load */ }`; `renderMix(genreId: string, mix: Mix, sampleRate?: number): Promise<AudioBuffer>` (2 channels, exactly `15*sampleRate`, tanh soft limit, same gains as live; missing loops are silent).

- [ ] **Step 1: Failing browser tests** (routed WAV fixtures: a click track per part with distinct frequencies): all chosen parts start on the same sample (cross-correlate their onsets, offset 0); `setMix` while playing changes the sound only at the next bar boundary (check by RMS of each part in the bar before/after; the switch time is within 10 ms of a bar start); two `setMix` calls within one bar — the second wins; `setMix` while stopped applies on `start`; switching produces no click (max sample jump at the switch < 0.2); an empty mix (all `null`) is silent; a variant whose file 404s leaves `missing = ['drums:d2']`, the other parts keep playing, no exception; `renderMix` is 2-channel, `15*44100` long, peak <= 1, its seam jump < 0.2, and its RMS is within 1 dB of the sum of the live parts rendered through an OfflineAudioContext with the same gains; `renderMix` of an empty mix is exactly zero.
- [ ] **Step 2:** Run `node --test tests/browser/loops-mixer.test.js` — FAIL.
- [ ] **Step 3:** Implement `mixer.js`: per-part `GainNode`, looped `AudioBufferSourceNode`s started at one shared time, switch scheduling with `setValueCurveAtTime`/ramps of 5 ms at the next bar start computed from the start time, `bars` and `bpm`.
- [ ] **Step 4:** Run — PASS. **Step 5:** Commit.

### Task 4: Placeholder loops from our own synth

**Files:**
- Create: `tools/placeholder-loops.mjs`, `public/audio/loops/hiphop/` (manifest, loop files, `PROVENANCE.json`), `tests/placeholder-loops.test.js`

**Interfaces:**
- Consumes: `renderLoop(song, genre, sr, { only })` from `public/src/audio.js`, `randomizeSong`, Task 1 manifest rules.
- Produces: a valid hip-hop manifest with `"source": "placeholder"`, `bpm` 64, `bars` 4, 3 variants for each of drums (`kick,snare,hat`), bass (`bass`), keys (`chord`), lead (`lead`), each variant from a different seeded `randomizeSong`; files encoded to 128 kbps MP3 (or the format chosen in Task 6) and each under 350 KB. `PROVENANCE.json` marks them as generated by LoopMaker's own engine.

- [ ] **Step 1: Failing test** (`tests/placeholder-loops.test.js`): the manifest validates; every listed file exists and is < 350 KB; provenance covers each file; `source` is `placeholder`; total size of the folder < 6 MB.
- [ ] **Step 2:** Run it — FAIL (folder missing).
- [ ] **Step 3:** Implement the script: drive Chromium with Playwright, render per-part stems with `only`, write 16-bit WAV, encode with `ffmpeg` if installed, otherwise with the vendored ffmpeg.wasm in the page; write manifest and provenance. Run it.
- [ ] **Step 4:** Run the test — PASS. **Step 5:** Commit the script and the generated folder.

### Task 5: Mixer screen and app integration

**Files:**
- Modify: `public/src/app.js`, `public/src/genres.js` (hiphop gets `engine: 'loops'`), `public/src/storage.js`, `public/style.css`
- Create: `tests/browser/mixer-ui.test.js`; Modify: `tests/storage.test.js`, `tests/genres.test.js`

**Interfaces:**
- Consumes: Tasks 1–4. Genre field `engine?: 'sequencer' | 'loops'` (default `'sequencer'`).
- Produces: `Draft = { song?: Song, mix?: Mix, jacket, title }` — exactly one of `song`/`mix`; `loadDraft` validates `mix` shape (parts present, values string or null) and genre `engine`; DOM contract for tests: `[data-mix-part="drums"] [data-variant="d1"]` buttons (`aria-pressed`), a "none" button `[data-variant="none"]`, `#mix-random`, the existing `#play`, `#export-btn`, `#share-btn`.

- [ ] **Step 1: Failing tests:** (storage) a draft with `mix` round-trips; both `song` and `mix`, or neither, is rejected; a `mix` for a non-loops genre is rejected. (browser, loops served from the real placeholder folder) choosing hip-hop shows 4 part rows with 3 variants + none each; tapping a variant sets `aria-pressed`; the first Play tap creates the AudioContext and the Play button shows a busy state while loops load, then Stop (no multi-second render); `#mix-random` changes the selection; the draft survives a reload; a variant id that no longer exists in the manifest falls back to `defaultMix`; with the manifest route aborted, the genre opens the legacy sequencer editor instead and shows no error; **export while loading** waits and then produces a video with the selected mix (stubbed `exportVideo`, check it received an AudioBuffer from `renderMix`); all-none mix disables export with the existing hint; the Japanese-strings lint test still passes.
- [ ] **Step 2:** Run `node --test tests/browser/mixer-ui.test.js tests/storage.test.js tests/genres.test.js` — FAIL.
- [ ] **Step 3:** Implement: `genreOf` branches on `engine`; a `renderMixer()` view; `doExport` uses `renderMix` for loops genres; `prepare` preloads the first variants on genre open; draft migration (old drafts without `mix` for loops genres start from `defaultMix`).
- [ ] **Step 4:** Run the three files plus `tests/browser/app.test.js tests/browser/e2e.test.js` — PASS. **Step 5:** Commit.

### Task 6: Loop file format spike (needs the user's phones)

**Files:**
- Create: `public/spike/loop-format.html`, `docs/loop-format.md`

**Interfaces:**
- Produces: a page that, for the same 15.000 s test loop encoded as MP3, AAC (m4a), FLAC and Opus (Ogg and WebM), reports per format: decoded length in samples, first/last 2000-sample energy (padding silence), and whether two copies played back-to-back with the app's fold method stay click-free (max jump). Test files live under `public/spike/loop-format/` and are generated by `tools/make-format-samples.mjs`. `docs/loop-format.md` records the chosen format and the fold/trim rule the loader must apply per browser.

- [ ] **Step 1:** Write the generator and the page; verify in Chromium (headless Playwright test `tests/browser/loop-format.test.js`: the page runs and returns a result row per format that Chromium supports).
- [ ] **Step 2:** Commit and push; ask the user to open the page on iPhone Safari and Android Chrome and send the table.
- [ ] **Step 3:** Record the decision in `docs/loop-format.md`; adjust `loader.js` (extension and any trim) with a test per rule; re-run Tasks 2–3 tests. Commit.

### Task 7: Stems tool — analysis and loop cutting (Python)

**Files:**
- Create: `tools/stems/requirements.txt`, `tools/stems/stems/__init__.py`, `tools/stems/stems/analyze.py`, `tools/stems/stems/slicing.py`, `tools/stems/stems/loudness.py`, `tools/stems/tests/test_core.py`; Modify: `package.json` (`"test:py": "python -m pytest tools/stems/tests"`), `.gitignore` (`assets-src/`)

**Interfaces:**
- Produces: `estimate_tempo(y: np.ndarray, sr: int) -> float`; `find_bar_start(drums: np.ndarray, sr: int, bpm: float) -> float` (seconds of the bar start: the beat phase and bar position with the most low-frequency onset energy); `estimate_key(y: np.ndarray, sr: int) -> str` (e.g. `Gm`, `C`); `MAX_STRETCH = 0.08`; `stretch_ratio(source_bpm: float, target_bpm: float) -> float` (raises `ValueError` beyond `MAX_STRETCH`); `make_loop(stem: np.ndarray /* (ch, n) */, sr: int, source_bpm: float, target_bpm: float, bar_start_s: float, tail_s: float = 0.5) -> np.ndarray` (stretch, cut, fold the tail onto the head; shape `(ch, round(15*sr))` exactly); `normalize_lufs(y: np.ndarray, sr: int, target: float = -18.0) -> tuple[np.ndarray, float]` (returns audio and applied gain in dB); `measure_lufs(y, sr) -> float`.

- [ ] **Step 1: Failing tests** (synthetic audio generated in the test): a click track at 96 BPM is detected within 1.5 %; bar start is found within 20 ms for a track whose kick sits on beat 1 and starts 0.37 s late; a chord progression in G minor is detected as `Gm`; `stretch_ratio(100, 96)` ok and `stretch_ratio(120, 96)` raises; `make_loop` output has exactly `15*44100` samples for 4/6/8-bar targets, and its first/last 10 ms jump is small when a decaying tone rings past the cut (the fold works); `normalize_lufs` lands within 0.5 LU of -18 and returns the gain it applied.
- [ ] **Step 2:** Run `pip install -r tools/stems/requirements.txt` then `python -m pytest tools/stems/tests -q` — FAIL.
- [ ] **Step 3:** Implement with librosa (tempo/onsets/chroma/time-stretch), numpy folding, pyloudnorm.
- [ ] **Step 4:** Run pytest — PASS. **Step 5:** Commit.

### Task 8: Stems tool — separation, manifest, provenance, runbook

**Files:**
- Create: `tools/stems/stems/separate.py`, `tools/stems/stems/manifest.py`, `tools/stems/stems/build.py`, `tools/stems/tests/test_build.py`, `docs/stems-runbook.md`

**Interfaces:**
- Consumes: Task 7 functions.
- Produces: `separate(path_in: Path, out_dir: Path) -> dict[str, Path]` (keys `drums`, `bass`, `other`; runs Demucs `htdemucs`; the vocals stem is ignored); `write_manifest(out_dir: Path, genre: str, source: str, bpm: int, key: str, parts: dict) -> Path` and `write_provenance(out_dir: Path, entries: list[dict]) -> Path` (JSON files that satisfy the JS `validateManifest` and gate test); CLI `python -m stems.build --genre hiphop --bpm 96 --key Gm --source ace --candidates assets-src/hiphop/candidates --picks assets-src/hiphop/picks.json --out public/audio/loops/hiphop` where `picks.json` is `{"drums": ["t3","t7","t9"], "bass": [...], "keys": [...], "lead": [...]}` (`track-part` file names in `candidates/`); `docs/stems-runbook.md` is the step list for the user's Claude Code: generate with ACE-Step v1.5 via `create_song` (instrumental, target bpm/key in the style text), download MP3s into `assets-src/<genre>/songs/`, run `separate`, run the candidate step (tempo/key check, make_loop for every stem, files in `candidates/`), listen and write `picks.json`, run `build`, record the go/no-go in `docs/stage1-result.md`.

- [ ] **Step 1: Failing tests:** `separate` is skipped when Demucs is not installed (`pytest.importorskip`); `build` on synthetic stems (4 tracks × parts) with a `picks.json` writes `<=350 KB` files, a manifest whose JSON passes the Node validator (call `node -e` on `public/src/loops/manifest.js`), provenance entries with song id/model/date/plan/prompt, and refuses to write `source: ace` without the flag `--i-confirm-terms` plus an existing `docs/gates/ace-redistribution-confirmed.md` when `--out` is under `public/`; tracks whose tempo is beyond ±8 % or whose key differs from `--key` are listed as rejected with the reason, not silently included.
- [ ] **Step 2:** Run `python -m pytest tools/stems/tests -q` — FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Write the runbook; commit.

### Task 9: Stage 1 on the user's PC (hip-hop), go/no-go

**Files:**
- Create: `docs/stage1-result.md` (filled in by the user), `assets-src/` (not committed)

- [ ] **Step 1:** The user runs the runbook with their local Claude Code in `C:\Users\kanek\loop-music` (clone of this repo): about 10 instrumental hip-hop songs at 64 or 96 BPM, one key.
- [ ] **Step 2:** The user listens to the candidates in `candidates/` (a helper `python -m stems.preview` writes one mixed WAV per random combination) and records, per part, which tracks to keep (`picks.json`).
- [ ] **Step 3:** Build into a **local** folder, open the app locally with `python -m http.server` from `public/`, and judge the mixer: ○ / △ / × per genre and whether the combinations hold together (groove, key).
- [ ] **Step 4:** If ○ and the email answer has arrived, create `docs/gates/ace-redistribution-confirmed.md` (paste the answer), build into `public/audio/loops/hiphop/` with `--source ace`, run `npm test`, commit and push. If × or the answer is no, stop and record why in `docs/stage1-result.md`.

---

**Out of scope for this plan (separate plan after a "go"):** the other four genres, removing the sequencer and synth code, the credits page wording for ACE Music, and any change to the free/member split.

## Self-review notes
- Spec coverage: section 4 (flow) Task 5; 5 (pipeline) Tasks 7–8; 6 (runtime, format, memory) Tasks 2, 3, 6; 7 (coexistence) Task 5; 2 (gates) Tasks 1, 8, 9; 10 (stages) Task 9; 2.2 provenance Task 8.
- Types used across tasks: `Mix`, `Manifest`, `Variant`, `PARTS`, `loadManifest`, `loadLoop`, `createMixer`, `renderMix` are defined in Tasks 1–3 and used unchanged in Tasks 4–5.
