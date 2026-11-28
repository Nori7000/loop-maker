# Audio sample licenses

## public/audio/fluidr3/*

Instrument samples (`electric_piano_1`, `vibraphone`) are a subset of notes (A2 to Eb6, every third semitone)
taken unmodified from the **FluidR3 GM SoundFont** (Frank Wen), as converted to MP3 by
[gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts).

- License: Creative Commons Attribution 3.0 (CC BY 3.0) - https://creativecommons.org/licenses/by/3.0/
- Source: https://github.com/gleitz/midi-js-soundfonts (FluidR3_GM, "Released under Creative Commons Attribution 3.0 license")
- Attribution is shown in the app (Credits link) and at /credits.html.
- Changes: only a subset of notes was copied; the app re-pitches them at playback time (playbackRate) and processes them
  (filtering, saturation, reverb).

All other sound in the app is synthesized in code and carries no third-party license.
