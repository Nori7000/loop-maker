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

## Steps (example: hiphop, 96 BPM = 6 bars, G minor)

1. **Generate.** With ACE-Step v1.5 through `create_song` (instrumental, no vocals), 10-20 songs per genre. Put the target tempo and key in
   the style text (e.g. `hip hop, 96 bpm, G minor, instrumental`). Prefer ACE-Step v1.5 (no credits, rights independent of a plan); another
   model only while a paid plan is active. Tempo must be 64, 96 or 128 (any multiple of 16; bars = bpm / 16).
2. **Download** the MP3s into `assets-src/hiphop/songs/` as `t1.mp3`, `t2.mp3`, ... (the file name is the track id).
3. **Record provenance** in `assets-src/hiphop/songs.json` (format below). Do it now: the generation conditions decide what is allowed.
4. **Separate:** `python -m stems.separate --songs assets-src/hiphop/songs --out assets-src/hiphop/stems` writes
   `stems/<track>/{drums,bass,other}.wav` (the vocals stem is dropped). Slow on CPU; already separated songs are skipped.
5. **Candidates:** `python -m stems.candidates --stems assets-src/hiphop/stems --out assets-src/hiphop/candidates --bpm 96 --key Gm`.
   It estimates tempo (drums) and key (bass + other), cuts one 15 s loop per stem from the best bar start, stretching within +-8 %.
   Tracks beyond +-8 % tempo or in another key are NOT cut: they are listed with the reason in `candidates/rejected.json` and printed.
   Output: `candidates/<track>-drums.wav`, `-bass.wav`, `-other.wav`, plus `analysis.json` (source tempo, bar start, stretch ratio).
6. **Listen.** `python -m stems.preview --genre hiphop --count 8` writes mixed WAVs of random picks to `assets-src/hiphop/preview/`.
   Also audition single candidates. Judge: separation bleed, the seam when looped, how parts sound together.
7. **Pick.** Write `assets-src/hiphop/picks.json`: 1-4 tracks per part, in the order A, B, C, D. `keys` and `lead` both come from the
   `other` stem: `<track>-keys.wav` / `<track>-lead.wav` are used when you made them by hand, otherwise `<track>-other.wav`.
   ```json
   { "drums": ["t3", "t7", "t9"], "bass": ["t3", "t7"], "keys": ["t7", "t9"], "lead": ["t9"] }
   ```
8. **Build:** `python -m stems.build --genre hiphop --bpm 96 --key Gm --source ace --candidates assets-src/hiphop/candidates --picks assets-src/hiphop/picks.json --out public/audio/loops/hiphop`.
   Writes `drums-1.mp3` ... (128 kbps, each <= 350 KB, normalised to -18 LUFS, peak <= 0.97), `manifest.json`, `PROVENANCE.json`.
   Missing `songs.json` fields are written as `null` and printed as warnings: fill them in and rebuild.
9. **Gate.** `--source ace` with `--out` under `public/` is refused unless you pass `--i-confirm-terms` AND the non-empty file
   `docs/gates/ace-redistribution-confirmed.md` exists (create it only after ACE Music has confirmed redistribution in writing).
   Until then build into `assets-src/<genre>/out` instead, or use `--source placeholder` for test audio.
10. **Verify and decide.** `npm test` (manifest validity, PROVENANCE.json present, gate), listen in the app, then record go / no-go in
    `docs/stage1-result.md` (sound quality, bleed, seams, which genres work).

## `songs.json`

Optional, `assets-src/<genre>/songs.json`, keyed by track id (the MP3 file name without extension). Every field is optional;
a missing field becomes `null` in `PROVENANCE.json` and a warning is printed.

```json
{
  "t3": {
    "song_id": "the id/url ACE Music shows for the song",
    "model": "ace-step-v1.5",
    "generation_date": "2026-12-08",
    "plan": "free | paid-plan-name",
    "prompt": "hip hop, 96 bpm, G minor, instrumental"
  }
}
```

`PROVENANCE.json` entries add the source window the tool measured: `start_s` (bar start in the original song), `bars`, `stretch_ratio`.

## How the tool decides

- **Tempo:** onset envelope + beat-grid fit on the drums stem; half/double-time answers are folded to the closest of x0.5, x1, x2 of the target.
- **Bar start:** the beat phase / bar position (over a one-bar cycle) with the most low-frequency (< 150 Hz) onset energy in the drums stem.
- **Stretch:** `librosa.effects.time_stretch` on every channel with the same rate, applied to the whole stem before cutting.
- **Seam:** 0.5 s past the cut is added onto the start of the loop (same as `public/src/audio.js`), so the loop is exactly `15 * 44100` samples.
- **Key:** Krumhansl-Schmuckler on the chroma of bass + other; keys are compared with enharmonic spellings equal (`Bbm` = `A#m`). No transposing.

## Not verified in the build environment

Demucs separation (`stems.separate`) was written but not run: torch and the model weights were not available there.
Its test is skipped without `demucs`; run `python -m pytest tools/stems/tests -q` on your PC to execute it.
