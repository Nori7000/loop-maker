# Stems runbook: from generated songs to 15-second loops

For the user's Claude Code, on the user's own PC (Windows is fine). Everything runs from the repo root. Source songs, stems and
candidates live in `assets-src/<genre>/` (gitignored). Only the finished loops go to `public/audio/loops/<genre>/`.

## One-time setup

```powershell
python -m venv .venv-stems; .venv-stems\Scripts\activate
pip install -r tools/stems/requirements.txt
pip install -r tools/stems/requirements-separate.txt   # torch + demucs, large; the first run downloads the htdemucs weights
winget install ffmpeg                                  # or any ffmpeg on PATH (needs libmp3lame); open a new terminal afterwards
$env:PYTHONPATH = "tools/stems"                        # bash: export PYTHONPATH=tools/stems
python -m pytest tools/stems/tests -q                  # or: npm run test:py
```

## One command

After the songs are generated (MCP) and the MP3s downloaded to `assets-src/hiphop/songs/` (`t1.mp3`, ...) with `assets-src/hiphop/songs.json`
filled in (steps 1-3 below), everything else is one command:

```
python -m stems.auto --genre hiphop        # tempo / key come from tools/stems/genres.json; override with --bpm / --key
```

It checks the provenance fields first (stops with a per-track list before any separation), separates the songs that have no stems yet,
cuts the candidates, writes `assets-src/hiphop/picks.json` automatically (up to 3 tracks each for drums, bass, keys and lead, spread over
different tracks by the brightness of each loop; keys and lead never share a track; an existing `picks.json` is kept unless you pass
`--repick`), builds into `assets-src/hiphop/out` and writes `assets-src/hiphop/READY.md` (counts, rejected songs with reasons, picks, loudness,
warnings, and the `PREVIEW:` line to listen). Exit 2 with the reason on a provenance problem, fewer than 2 usable songs (generate more) or a
`--out` under `public/` (auto never publishes). Style prompts per genre: `tools/stems/genres.json`. The manual steps below stay for reference.

## Steps (example: hiphop, 96 BPM = 6 bars, G minor)

1. **Generate.** With ACE-Step v1.5 through `create_song` (instrumental, no vocals), 10-20 songs per genre. Put the target tempo and key in
   the style text (e.g. `hip hop, 96 bpm, G minor, instrumental`). Prefer ACE-Step v1.5 (no credits, rights independent of a plan); another
   model only while a paid plan is active. Tempo must be 64, 96 or 128 (any multiple of 16; bars = bpm / 16).
2. **Download** the MP3s into `assets-src/hiphop/songs/` as `t1.mp3`, `t2.mp3`, ... (the file name is the track id).
3. **Record provenance** in `assets-src/hiphop/songs.json` (format below). Do it now: the generation conditions decide what is allowed.
   `song_id`, `model`, `generation_date` and `plan` are required for every track you use: the build refuses without them, and refuses
   a model that is not ACE-Step on a free plan (personal / non-commercial only, spec 2.1).
4. **Separate:** `python -m stems.separate --songs assets-src/hiphop/songs --out assets-src/hiphop/stems` writes
   `stems/<track>/{drums,bass,other}.wav` (the vocals stem is dropped). Slow on CPU; already separated songs are skipped.
5. **Candidates:** `python -m stems.candidates --stems assets-src/hiphop/stems --out assets-src/hiphop/candidates --bpm 96 --key Gm`
   (add `--songs assets-src/hiphop/songs.json` if it is not next to the stems folder).
   It estimates tempo (drums) and key (bass + other), then cuts one 15 s loop per stem from the best window of the whole song
   (see "How the tool decides"), stretching within +-8 % (no stretch at all within 0.3 %).
   Tracks beyond +-8 % tempo, in another key, or with a silent / bleed-only stem (below -40 LUFS) are NOT cut: they are listed with the
   reason in `candidates/rejected.json` and printed. Output: `candidates/<track>-drums.wav`, `-bass.wav`, `-other.wav`, plus
   `analysis.json` (source tempo, chosen window start in seconds and bars, stretch ratio, overrides used).
6. **Listen.** `python -m stems.preview --genre hiphop --count 8` writes mixed WAVs of random picks to `assets-src/hiphop/preview/`.
   Also audition single candidates. Judge: separation bleed, the seam when looped, how parts sound together.
7. **Pick.** Write `assets-src/hiphop/picks.json`: 1-4 tracks per part, in the order A, B, C, D. `keys` and `lead` both come from the
   `other` stem: `<track>-keys.wav` / `<track>-lead.wav` are used when you made them by hand, otherwise `<track>-other.wav`.
   ```json
   { "drums": ["t3", "t7", "t9"], "bass": ["t3", "t7"], "keys": ["t7", "t9"], "lead": ["t9"] }
   ```
8. **Build (stage 1, for listening only):** `python -m stems.build --genre hiphop --bpm 96 --key Gm --source ace --candidates assets-src/hiphop/candidates --picks assets-src/hiphop/picks.json --out assets-src/hiphop/out`.
   `--source` accepts only `ace` (placeholder loops come from `tools/placeholder-loops.mjs`, never from this tool). Writes `drums-1.mp3` ...
   (128 kbps, each <= 350 KB, normalised to -18 LUFS, peak <= 0.97), `manifest.json`, `PROVENANCE.json`. The build stops (exit 2) when a used
   track lacks `song_id`, `model`, `generation_date` or `plan` in `songs.json`, or used a non-ACE-Step model on a free plan. Missing optional
   fields (`prompt`) are written as `null` and printed as warnings: fill them in and rebuild.
9. **Listen (stage 1).** Build into `assets-src/<genre>/out` only, never into `public/` before the gate file exists. Listen with the
   local-only server: `node tools/local-preview.mjs --genre hiphop --loops assets-src/hiphop/out`. It serves `public/` on
   http://localhost:8080 but maps `/audio/loops/hiphop/` to the folder you give. Open that address and judge the loops in the app.
   **Never commit raw ACE songs, separated stems, candidates or previews**: they stay under `assets-src/` (gitignored). Building into
   `public/` (`--out public/audio/loops/<genre>`) is refused unless you pass `--i-confirm-terms` AND the non-empty file
   `docs/gates/ace-redistribution-confirmed.md` exists (create it only after ACE Music has confirmed redistribution in writing).
10. **Verify and decide.** After the gate: build into `public/audio/loops/<genre>` with `--i-confirm-terms`, run `npm test`
    (manifest validity, PROVENANCE.json present, gate), then record go / no-go in `docs/stage1-result.md` (sound quality, bleed, seams,
    which genres work). Without the gate file, stop at step 9 and keep the loops in `assets-src/`.

## `songs.json`

`assets-src/<genre>/songs.json`, keyed by track id (the MP3 file name without extension). `song_id`, `model`, `generation_date`, `plan`
are required for every track used in a `--source ace` build; `prompt` is optional (`null` + warning). `bar_offset_beats` (0-3: shifts the
bar start by that many beats, to fix a wrong downbeat) and `window_start_bar` (force the window to start at that bar of the grid) are optional
candidate-step overrides; rerun step 5 after changing them.

```json
{
  "t3": {
    "song_id": "the id/url ACE Music shows for the song",
    "model": "ace-step-v1.5",
    "generation_date": "2026-12-08",
    "plan": "free | paid-plan-name",
    "prompt": "hip hop, 96 bpm, G minor, instrumental",
    "bar_offset_beats": 0,
    "window_start_bar": 12
  }
}
```

`PROVENANCE.json` entries add the source window the tool measured: `start_s` (window start in the original song), `window_start_bar`, `bars`, `stretch_ratio`.

## Full-mix loops (listen without separation)

Separation costs quality (stems sound muffled). To hear what the finished songs sound like as 15-second loops, cut them straight from the full mix:

```
python -m stems.fullmix --genre hiphop        # bpm / key from tools/stems/genres.json; override with --bpm 96 --key Gm --assets assets-src --count 3
```

Run it from `tools/stems` (or with `PYTHONPATH=tools/stems`). It reads every song in `assets-src/hiphop/songs/` (wav preferred over flac over mp3; `songs.json` is not needed),
rejects songs more than 8 % from the target tempo (with the reason; the key is not checked), and cuts up to `--count` (default 3) different, non-overlapping
windows of `bpm / 16` bars per song, loudest first (not in the first or last 2 bars, not below -40 LUFS). Each loop is 20 ms equal-power crossfaded at the seam,
normalised to -16 LUFS with a 0.97 peak limit and written as 16-bit PCM stereo 44.1 kHz to `assets-src/hiphop/fullmix/<song>-<n>.wav`, plus `index.md`
(file, song, window start bar, source tempo, stretch ratio, LUFS). Open the wav in a player with repeat on. Exit 2 with the reason when there is no usable song
or a path is under `public/` (it never publishes).

## How the tool decides

- **Tempo:** onset envelope + beat-grid fit on the drums stem; half/double-time answers are folded to the closest of x0.5, x1, x2 of the target.
- **Bar start:** the beat phase / bar position (over a one-bar cycle) with the most low-frequency (< 150 Hz) onset energy in the drums stem.
- **Window:** the bar grid (bar start + k * bar) is extended through the whole song; the window of `bpm / 16` bars with the highest mean
  energy over drums + bass + other wins (ties: the earliest). Windows starting in the first or ending in the last 2 bars, and windows whose drums are
  below -40 LUFS, are skipped unless nothing else fits. A stem below -40 LUFS is rejected (`silent_or_bleed_only`), never normalised up.
- **Stretch:** within 0.3 % of the target tempo the ratio is exactly 1.0 and nothing is stretched; otherwise `librosa.effects.time_stretch` on every
  channel with the same rate, applied to the whole stem before cutting.
- **Seam:** an equal-power crossfade of 20 ms: the first 20 ms of the loop are `start * sin + (material right after the cut) * cos`, so the end continues
  smoothly into the start and no level is added. The loop is exactly `15 * 44100` samples.
- **Key:** Krumhansl-Schmuckler on the chroma of bass + other; keys are compared with enharmonic spellings equal (`Bbm` = `A#m`). No transposing.

## Not verified in the build environment

Demucs separation (`stems.separate`) was written but not run: torch and the model weights were not available there.
Its test is skipped without `demucs`; run `python -m pytest tools/stems/tests -q` on your PC to execute it.
