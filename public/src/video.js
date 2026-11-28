// Vertical 9:16 video export. Records canvas + audio in real time with
// MediaRecorder. Direct MP4 when the browser can; otherwise records WebM and
// converts with the vendored ffmpeg.wasm, loaded lazily on first need.

const WIDTH = 1080;
const HEIGHT = 1920;
const SECONDS = 15;
const FPS = 30;

// audioContext: pass a context that was created or resumed inside a user tap (iOS refuses to start one later).
export async function exportMp4({ drawFrame, audio, onProgress, forceConvert = false, audioContext }) {
  // forceConvert exists so tests can exercise the ffmpeg path on browsers that record MP4.
  const direct = !forceConvert && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4');
  // Recording takes the first 0.7 of progress; conversion (if any) the rest.
  const recShare = direct ? 1 : 0.7;
  const recorded = await record({
    drawFrame, audio, audioContext,
    mimeType: direct ? 'video/mp4' : pickWebmType(),
    onProgress: (p) => onProgress?.(p * recShare),
  });
  if (direct) return new Blob([recorded], { type: 'video/mp4' });
  return convertToMp4(recorded, (p) => onProgress?.(recShare + p * (1 - recShare)));
}

function pickWebmType() {
  const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
}

async function record({ drawFrame, audio, audioContext, mimeType, onProgress }) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx2d = canvas.getContext('2d');
  const actx = audioContext ?? new AudioContext();
  await actx.resume();
  const dest = actx.createMediaStreamDestination();
  const src = actx.createBufferSource();
  src.buffer = audio;
  src.loop = true; // shorter than 15 s: keep looping
  src.connect(dest);

  drawFrame(ctx2d, 0);
  const stream = canvas.captureStream(FPS);
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  const rec = new MediaRecorder(stream, {
    mimeType, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000,
  });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res, rej) => { rec.onstop = res; rec.onerror = (e) => rej(e.error ?? e); });

  rec.start(250);
  src.start();
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      const t = Math.min((performance.now() - t0) / 1000, SECONDS);
      drawFrame(ctx2d, t);
      onProgress?.(t / SECONDS);
      if (t >= SECONDS) resolve();
      else setTimeout(tick, 1000 / FPS);
    };
    tick();
  });
  rec.stop();
  await stopped;
  src.stop();
  stream.getTracks().forEach((t) => t.stop());
  if (!audioContext) await actx.close(); // a context we were handed stays open for the caller
  return new Blob(chunks, { type: mimeType.split(';')[0] });
}

// ---- WebM -> MP4 via ffmpeg.wasm (lazy; never loaded at page start) ----

let ffmpegPromise;

function loadFfmpeg() {
  ffmpegPromise ??= (async () => {
    const base = new URL('../vendor/ffmpeg/', import.meta.url);
    const { FFmpeg } = await import(new URL('index.js', base));
    const ff = new FFmpeg();
    // The 31 MB wasm is stored as two parts (hosting limit: 25 MiB per file) and joined here.
    const parts = await Promise.all(['part0', 'part1'].map(async (n) => {
      const r = await fetch(new URL(`core/ffmpeg-core.wasm.${n}`, base));
      if (!r.ok) throw new Error(`ffmpeg wasm ${n}: ${r.status}`);
      return r.arrayBuffer();
    }));
    const wasmURL = URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }));
    try {
      await ff.load({ coreURL: new URL('core/ffmpeg-core.js', base).href, wasmURL });
    } finally {
      URL.revokeObjectURL(wasmURL);
    }
    return ff;
  })();
  ffmpegPromise.catch(() => { ffmpegPromise = undefined; });
  return ffmpegPromise;
}

async function convertToMp4(webm, onProgress) {
  const ff = await loadFfmpeg();
  const onProg = ({ progress }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on('progress', onProg);
  try {
    await ff.writeFile('in.webm', new Uint8Array(await webm.arrayBuffer()));
    const code = await ff.exec([
      '-i', 'in.webm', '-t', String(SECONDS),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', 'out.mp4',
    ]);
    if (code !== 0) throw new Error('ffmpeg exited with ' + code);
    const data = await ff.readFile('out.mp4');
    onProgress?.(1);
    return new Blob([data], { type: 'video/mp4' });
  } finally {
    ff.off('progress', onProg);
    await ff.deleteFile('in.webm').catch(() => {});
    await ff.deleteFile('out.mp4').catch(() => {});
  }
}
