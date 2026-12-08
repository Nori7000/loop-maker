// Builds 16-bit PCM WAV bytes for test fixtures. fn(i, sampleRate, channel) -> sample in [-1, 1].
export function wavBytes({ seconds, sampleRate = 44100, channels = 1, fn }) {
  const frames = Math.round(seconds * sampleRate);
  const buf = Buffer.alloc(44 + frames * channels * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * channels * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * channels * 2, 28); buf.writeUInt16LE(channels * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * channels * 2, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const x = Math.max(-1, Math.min(1, fn(i, sampleRate, c)));
      buf.writeInt16LE(Math.round(x * 32767), o); o += 2;
    }
  }
  return buf;
}

// A valid manifest for tests (hiphop-like: 64 BPM, 4 bars) whose files are .wav.
export function testManifest(genre = 'testg', extra = {}) {
  const v = (id) => ({ id, file: `${id}.wav`, label: { ja: id, en: id }, lufs: -18 });
  return {
    genre, source: 'placeholder', bpm: 64, bars: 4, key: 'Gm', seconds: 15, sampleRate: 44100,
    parts: { drums: [v('d1'), v('d2'), v('d3')], bass: [v('b1'), v('b2'), v('b3')], keys: [v('k1'), v('k2'), v('k3')], lead: [v('l1'), v('l2'), v('l3')] },
    ...extra,
  };
}
