// Genre data. Adding a genre = adding one entry to GENRES; no other code changes.
// Row helpers: 'x' = on, '.' = off (spaces ignored); digits = value, '.' = off.
const onoff = (s) => [...s.replaceAll(' ', '')].map((c) => c === 'x');
const nums = (s) => [...s.replaceAll(' ', '')].map((c) => (c === '.' ? null : Number(c)));
const maj = (root) => ({ root, minor: false });
const min = (root) => ({ root, minor: true });

const COMMON = {
  ja: {
    adj: ['やさしい', 'きらめく', 'ひみつの', 'まよなかの', 'はるかな', 'ちいさな', 'あたらしい', 'やわらかい', 'とおい', 'まぶしい', 'ゆれる', 'ふしぎな', 'さいごの', 'ひとりの'],
    noun: ['ひかり', 'まどべ', 'よぞら', 'ゆめ', 'かぜ', 'メロディ', 'ループ', 'きおく', 'まち', 'うみ', 'あした', 'ささやき', 'じかん', 'ばしょ'],
  },
  en: {
    adj: ['Gentle', 'Shimmering', 'Secret', 'Midnight', 'Distant', 'Tiny', 'Brand-new', 'Soft', 'Faraway', 'Bright', 'Drifting', 'Strange', 'Last', 'Lonely'],
    noun: ['Light', 'Window', 'Night Sky', 'Dream', 'Breeze', 'Melody', 'Loop', 'Memory', 'Town', 'Ocean', 'Tomorrow', 'Whisper', 'Moment', 'Place'],
  },
};
const words = (ja, en) => ({
  ja: { adj: [...ja.adj, ...COMMON.ja.adj], noun: [...ja.noun, ...COMMON.ja.noun] },
  en: { adj: [...en.adj, ...COMMON.en.adj], noun: [...en.noun, ...COMMON.en.noun] },
});

const voice = (wave, extra = {}) => ({ wave, gain: 0.5, attack: 0.005, decay: 0.3, ...extra });
const drums = (wave = 'sine') => ({
  kick: voice(wave, { gain: 0.9, f0: 150, f1: 45, decay: 0.28 }),
  snare: voice('noise', { gain: 0.5, decay: 0.18, tone: 180 }),
  hat: voice('noise', { gain: 0.22, decay: 0.05, highpass: 7000 }),
});

export const GENRES = [
  {
    id: 'lofi', name: { ja: 'ローファイ', en: 'Lo-fi' }, free: true, bpm: 64, keyMidi: 57,
    scale: [0, 2, 3, 5, 7, 8, 10],
    progressions: [
      [min(0), maj(8), maj(3), maj(10)],
      [min(0), min(5), maj(10), maj(3)],
      [maj(8), maj(10), min(0), min(0)],
    ],
    sound: { ...drums(), bass: voice('triangle', { gain: 0.6, decay: 0.5 }), chord: voice('triangle', { gain: 0.16, attack: 0.03, decay: 1.2, lowpass: 1400 }), lead: voice('sine', { gain: 0.3, attack: 0.01, decay: 0.6 }) },
    titleWords: words(
      { adj: ['雨あがりの', 'ねむたい', 'ほろ苦い', 'くもり空の', 'レトロな', 'ぬくもりの'], noun: ['カフェ', 'ベランダ', 'カセット', 'ひるね', 'ノート', '雨音'] },
      { adj: ['Rainy', 'Sleepy', 'Bittersweet', 'Cloudy', 'Vintage', 'Cozy'], noun: ['Cafe', 'Balcony', 'Cassette', 'Nap', 'Notebook', 'Raindrops'] },
    ),
    jacket: { image: 2, textColor: 0 },
    starter: {
      drums: { kick: onoff('x... .... x.x. ....'), snare: onoff('.... x... .... x...'), hat: onoff('x.x. x.x. x.x. x.x.') },
      bass: nums('0... .... 0... ..1.'), chords: onoff('x... .... .... ....'), melody: nums('.... 4... .... 2.3.'),
    },
  },
  {
    id: 'pop', name: { ja: 'ポップ', en: 'Pop' }, free: true, bpm: 128, keyMidi: 60,
    scale: [0, 2, 4, 5, 7, 9, 11],
    progressions: [
      [maj(0), maj(7), min(9), maj(5)],
      [min(9), maj(5), maj(0), maj(7)],
      [maj(0), min(9), maj(5), maj(7)],
    ],
    sound: { ...drums(), bass: voice('sawtooth', { gain: 0.35, decay: 0.25, lowpass: 900 }), chord: voice('triangle', { gain: 0.2, attack: 0.01, decay: 0.45, lowpass: 3000 }), lead: voice('square', { gain: 0.16, decay: 0.28, lowpass: 3500 }) },
    titleWords: words(
      { adj: ['キラキラの', 'まっすぐな', 'はじまりの', 'にじいろの', 'ときめく', 'とびきりの'], noun: ['スマイル', 'ハート', 'パレード', '青春', 'ステージ', '約束'] },
      { adj: ['Sparkling', 'Straight', 'Starting', 'Rainbow', 'Fluttering', 'Super'], noun: ['Smile', 'Heart', 'Parade', 'Youth', 'Stage', 'Promise'] },
    ),
    jacket: { image: 6, textColor: 0 },
    starter: {
      drums: { kick: onoff('x... x... x... x...'), snare: onoff('.... x... .... x...'), hat: onoff('..x. ..x. ..x. ..x.') },
      bass: nums('0.0. 0.0. 0.0. 0.2.'), chords: onoff('x... x... x... x...'), melody: nums('2.4. 5.4. 2.4. 6...'),
    },
  },
  {
    id: 'edm', name: { ja: 'EDM / ハウス', en: 'EDM / House' }, free: false, bpm: 128, keyMidi: 57,
    scale: [0, 2, 3, 5, 7, 8, 10],
    progressions: [
      [min(0), maj(8), maj(3), maj(10)],
      [min(0), maj(10), maj(8), maj(10)],
      [min(0), min(7), maj(8), maj(10)],
    ],
    // engine:'rich' -> public/src/synth/rich.js, driven by `rich`. The plain voice entries stay for validateGenre.
    sound: {
      ...drums(), bass: voice('sawtooth', { gain: 0.4, decay: 0.2, lowpass: 700 }), chord: voice('sawtooth', { gain: 0.1, attack: 0.01, decay: 0.3, lowpass: 2200 }), lead: voice('sawtooth', { gain: 0.14, decay: 0.25, lowpass: 4000 }),
      engine: 'rich',
      rich: {
        tailSeconds: 4, masterGain: 0.65,
        comp: { threshold: -16, knee: 10, ratio: 3, attack: 0.012, release: 0.2 },
        kick: { gain: 1, f0: 150, f1: 45, sweep: 0.09, decay: 0.36, drive: 2.2, click: 0.35, clickHz: 2500, clickDur: 0.007 },
        clap: { gain: 0.55, bandHz: 1500, q: 1.1, spacing: 0.01, decay: 0.16, bodyHz: 190, body: 0.35, bodyDecay: 0.09, send: 0.35 },
        hat: { gain: 0.9, highpass: 6500, air: 6, closedDecay: 0.04, openDecay: 0.22, velocity: 0.35, width: 0.5 },
        bass: { sawGain: 0.11, subGain: 0.34, q: 3, cutoffHi: 1400, cutoffLo: 220, filterDecay: 0.16, release: 0.06 },
        chord: { holdMul: 1.8, voices: 5, detuneCents: 12, spread: 0.85, gain: 0.44, attack: 0.008, release: 0.28, q: 1.2, cutoffHi: 5200, cutoffLo: 1300, filterDecay: 0.4, send: 0.3 },
        lead: { gain: 0.27, squareMix: 0.4, detuneCents: 8, spread: 0.35, attack: 0.005, release: 0.14, q: 2, cutoffHi: 5500, cutoffLo: 2400, filterDecay: 0.25, send: 0.22, delaySend: 0.5,
          delay: { taps: 5, feedback: 0.35, level: 0.7, width: 0.8, lowpass: 3200, highpass: 300 } },
        sidechain: {
          chord: { depth: 0.2, hold: 0.03, recover: 0.27 },
          bass: { depth: 0.12, hold: 0.025, recover: 0.2 },
          lead: { depth: 0.55, hold: 0.02, recover: 0.2 },
        },
        reverb: { seconds: 1.8, decayDb: 60, lowpassHz: 6500, endLowpassHz: 1500, predelay: 0.014, highpass: 250, return: 0.9 },
      },
    },
    titleWords: words(
      { adj: ['ネオンの', 'フロアの', '加速する', 'レーザーの', 'ドロップの', '眠らない'], noun: ['クラブ', 'ビート', 'フェス', 'ダンスフロア', 'シンセ', '夜明け'] },
      { adj: ['Neon', 'Dancefloor', 'Accelerating', 'Laser', 'Drop', 'Sleepless'], noun: ['Club', 'Beat', 'Festival', 'Floor', 'Synth', 'Daybreak'] },
    ),
    jacket: { image: 5, textColor: 0 },
    starter: {
      drums: { kick: onoff('x... x... x... x...'), snare: onoff('.... x... .... x...'), hat: onoff('..x. ..x. ..x. ..x.') },
      bass: nums('.0.0 .0.0 .0.0 .0.0'), chords: onoff('x... .... x... ....'), melody: nums('4.2. 3.5. 4.2. 6...'),
    },
  },
  {
    id: 'hiphop', name: { ja: 'ヒップホップ', en: 'Hip-hop' }, free: false, bpm: 64, keyMidi: 55,
    engine: 'loops', // recorded loops in public/audio/loops/hiphop; the step sequencer below is the fallback
    scale: [0, 3, 5, 7, 10],
    progressions: [
      [min(0), min(0), maj(8), maj(10)],
      [min(0), min(5), min(0), maj(10)],
      [min(0), maj(8), min(0), min(7)],
    ],
    // engine:'rich' with real samples (FluidR3 GM, CC BY 3.0: public/audio/fluidr3, credits.html) for chords and lead,
    // an 808 with saturated harmonics for small speakers, swung 16ths and a vinyl bed. The synth params under
    // rich.chord / rich.lead are the fallback when the samples cannot be loaded.
    sound: {
      ...drums(), bass: voice('sine', { gain: 0.8, decay: 0.6 }), chord: voice('triangle', { gain: 0.14, attack: 0.02, decay: 0.8, lowpass: 1200 }), lead: voice('triangle', { gain: 0.25, decay: 0.4 }),
      engine: 'rich',
      rich: {
        tailSeconds: 3, masterGain: 0.7, swing: 0.58, humanize: { snareLag: 0.008 },
        comp: { threshold: -18, knee: 8, ratio: 4, attack: 0.01, release: 0.18 },
        kick: { gain: 1.3, f0: 170, f1: 50, sweep: 0.07, decay: 0.5, drive: 4.5, bias: 0.25, click: 0.25, clickHz: 2200, clickDur: 0.006 },
        clap: { gain: 0.6, bandHz: 1300, q: 0.9, spacing: 0.011, decay: 0.14, bodyHz: 200, body: 0.2, bodyDecay: 0.08, send: 0.25 },
        snare: { gain: 1.5, send: 0.3, ghost: 0.35, toneHz: 185, tone: 0.55, toneDecay: 0.14, bodyLow: 900, bodyHigh: 8000, body: 0.6, noiseDecay: 0.2, crackHz: 3500, crack: 0.5, crackDecay: 0.04 },
        hat: { gain: 0.6, highpass: 5500, air: 4, closedDecay: 0.035, openDecay: 0.25, velocity: 0.45, width: 0.4, openSteps: [14], accent: 0.7, choke: true },
        bass: { type: '808', transpose: -12, subGain: 0.65, drive: 12, harmHp: 200, harmLp: 1800, harmGain: 1.4, gritGain: 0.2, gritLp: 900, attack: 0.004, sustain: 0.12, decayTau: 0.3, releaseTau: 0.09, holdMul: 1.9, glide: 1.35, glideTime: 0.035 },
        chord: {
          holdMul: 1.7, voices: 3, detuneCents: 7, spread: 0.5, gain: 0.3, attack: 0.01, release: 0.4, q: 0.8, cutoffHi: 2200, cutoffLo: 700, filterDecay: 0.6, send: 0.2,
          sampler: { set: 'electric_piano_1', gain: 0.9, drive: 1.6, highpass: 140, lowpass: 3800, attack: 0.004, release: 0.45, holdMul: 1.7, detune: 5, spread: 0.5 },
        },
        lead: {
          gain: 0.2, squareMix: 0.2, detuneCents: 6, spread: 0.3, attack: 0.008, release: 0.25, q: 1, cutoffHi: 3000, cutoffLo: 1200, filterDecay: 0.3, send: 0.25, delaySend: 0.25,
          delay: { taps: 4, feedback: 0.4, level: 0.6, width: 0.6, lowpass: 2800, highpass: 400 },
          sampler: { set: 'vibraphone', gain: 2.2, drive: 1.3, highpass: 250, lowpass: 5000, attack: 0.003, release: 0.5, holdMul: 1.6, detune: 4, spread: 0.2 },
        },
        sidechain: {
          chord: { depth: 0.75, hold: 0.03, recover: 0.2 },
          bass: { depth: 0.3, hold: 0.05, recover: 0.2 },
          lead: { depth: 0.85, hold: 0.03, recover: 0.2 },
        },
        reverb: { seconds: 2, decayDb: 60, lowpassHz: 5500, endLowpassHz: 1500, predelay: 0.02, highpass: 300, return: 0.8 },
        drumReverb: { seconds: 0.55, decayDb: 55, lowpassHz: 7000, endLowpassHz: 3000, predelay: 0.004, highpass: 350, return: 0.8 },
        vinyl: { hiss: 0.0035, hissHz: 6500, hissLowHz: 500, crackleRate: 14, crackle: 0.05 },
      },
    },
    titleWords: words(
      { adj: ['ストリートの', 'ブルックリンの', 'ゴールドの', 'ダートな', 'ストイックな', '真夜中の'], noun: ['サイファー', 'ブロック', 'ターンテーブル', 'フロウ', 'ネオン街', 'ルーフトップ'] },
      { adj: ['Street', 'Brooklyn', 'Golden', 'Dirty', 'Stoic', 'After-hours'], noun: ['Cypher', 'Block', 'Turntable', 'Flow', 'Boulevard', 'Rooftop'] },
    ),
    jacket: { image: 8, textColor: 0 },
    starter: {
      drums: { kick: onoff('x... ..x. ..x. ....'), snare: onoff('.... x... .... x...'), hat: onoff('x.xx x.x. x.xx x.xx') },
      bass: nums('0... ..0. ..0. ....'), chords: onoff('x... .... .... ....'), melody: nums('.... 2... ..1. 0...'),
    },
  },
  {
    id: 'citypop', name: { ja: 'シティポップ', en: 'City pop' }, free: false, bpm: 96, keyMidi: 60,
    scale: [0, 2, 4, 5, 7, 9, 11],
    progressions: [
      [maj(5), maj(7)],
      [maj(5), maj(7), min(9)],
      [min(2), maj(7)],
    ],
    sound: { ...drums(), bass: voice('triangle', { gain: 0.6, decay: 0.28 }), chord: voice('sawtooth', { gain: 0.09, attack: 0.01, decay: 0.5, lowpass: 2600 }), lead: voice('sawtooth', { gain: 0.13, attack: 0.01, decay: 0.45, lowpass: 3200 }) },
    titleWords: words(
      { adj: ['真夏の', '港町の', 'ドライブの', 'ネオン街の', 'ほろ酔いの', '潮風の'], noun: ['ハイウェイ', 'ベイエリア', 'サマー', 'リゾート', 'カーラジオ', 'ナイトクルーズ'] },
      { adj: ['Midsummer', 'Harbor', 'Driving', 'Neon-lit', 'Tipsy', 'Salty'], noun: ['Highway', 'Bay Area', 'Summer', 'Resort', 'Car Radio', 'Night Cruise'] },
    ),
    jacket: { image: 0, textColor: 0 },
    starter: {
      drums: { kick: onoff('x... ..x. x... ..x.'), snare: onoff('.... x... .... x...'), hat: onoff('x.x. x.x. x.x. x.x.') },
      bass: nums('0.0. 2.0. 0.0. 1.0.'), chords: onoff('x... ..x. .x.. ....'), melody: nums('4.5. 6.4. 2... 3.4.'),
    },
  },
];

export function getGenre(id) {
  const g = GENRES.find((x) => x.id === id);
  if (!g) throw new Error(`unknown genre: ${id}`);
  return g;
}

export const barsOf = (g) => g.bpm / 16;

const VOICES = ['kick', 'snare', 'hat', 'bass', 'chord', 'lead'];

export function validateGenre(g) {
  const e = [];
  if (!g.id) e.push('id missing');
  if (!g.name?.ja || !g.name?.en) e.push('name must have ja and en');
  if (!Number.isInteger(g.bpm) || g.bpm % 16 !== 0) e.push(`bpm ${g.bpm} must be a multiple of 16`);
  const bars = g.bpm / 16;
  const sc = g.scale ?? [];
  if (sc.length < 5 || sc.length > 7 || sc.some((n, i) => !Number.isInteger(n) || n < 0 || n > 11 || (i && n <= sc[i - 1]))) {
    e.push('scale must be 5-7 ascending semitone offsets within 0-11');
  }
  if (!g.progressions?.length) e.push('progressions missing');
  for (const p of g.progressions ?? []) {
    if (!p.length || bars % p.length !== 0) e.push(`progression length ${p.length} must divide ${bars} bars`);
    if (p.some((c) => !Number.isInteger(c.root) || c.root < 0 || c.root > 11)) e.push('chord root must be 0-11');
  }
  for (const v of VOICES) if (!g.sound?.[v]?.wave) e.push(`sound.${v} missing`);
  for (const lang of ['ja', 'en']) {
    for (const k of ['adj', 'noun']) if (!g.titleWords?.[lang]?.[k]?.length) e.push(`titleWords.${lang}.${k} missing`);
  }
  const s = g.starter;
  const rows = s ? [s.drums?.kick, s.drums?.snare, s.drums?.hat, s.bass, s.chords, s.melody] : [];
  if (rows.length !== 6 || rows.some((r) => !Array.isArray(r) || r.length !== 16)) e.push('starter rows must each have 16 steps');
  else {
    if (s.melody.some((n) => n !== null && (n < 0 || n >= sc.length))) e.push('starter melody index out of scale');
    if (s.bass.some((n) => n !== null && ![0, 1, 2].includes(n))) e.push('starter bass must be 0, 1, 2 or null');
  }
  if (!(Number.isInteger(g.jacket?.image) && g.jacket.image >= 0 && Number.isInteger(g.jacket?.textColor) && g.jacket.textColor >= 0 && g.jacket.textColor < 8)) e.push('jacket indexes out of range');
  return e;
}
