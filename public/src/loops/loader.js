// Fetches and decodes loop files. Everything here fails soft: a problem returns null and warns once.
import { manifestUrl, loopUrl, validateManifest } from './manifest.js';

export const LOOP_CACHE_MAX = 8; // decoded buffers kept at once (iPhone memory)
const LOOP_SECONDS = 15;

const buffers = new Map(); // key -> AudioBuffer, least recently used first
const inflight = new Map(); // key -> Promise<AudioBuffer|null>
const manifests = new Map(); // genreId -> Promise<Manifest|null> (only successful loads stay)
const warned = new Set();

function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[loops] ${message}`);
}

export function loopCacheSize() { return buffers.size; }

export function clearLoopCache() {
  buffers.clear(); inflight.clear(); manifests.clear(); warned.clear();
}

export function loadManifest(genreId) {
  if (manifests.has(genreId)) return manifests.get(genreId);
  const p = (async () => {
    try {
      const res = await fetch(manifestUrl(genreId), { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m = await res.json();
      const errors = validateManifest(m);
      if (errors.length) throw new Error(`invalid manifest: ${errors[0]}`);
      return m;
    } catch (e) {
      warnOnce(`manifest:${genreId}`, `manifest for ${genreId} unavailable (${e.message})`);
      manifests.delete(genreId); // a later attempt may succeed
      return null;
    }
  })();
  manifests.set(genreId, p);
  return p;
}

// Forces exactly seconds*sampleRate samples: excess folds onto the start (a ring-out past the loop end), a short file is zero-padded.
function toExactLoop(decoded, sampleRate) {
  const n = LOOP_SECONDS * sampleRate;
  const out = new AudioBuffer({ length: n, numberOfChannels: decoded.numberOfChannels, sampleRate });
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const src = decoded.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < src.length; i++) dst[i % n] += src[i];
  }
  return out;
}

export function loadLoop(genreId, part, variantId, sampleRate = 44100) {
  const key = `${genreId}/${part}/${variantId}@${sampleRate}`;
  if (buffers.has(key)) {
    const b = buffers.get(key);
    buffers.delete(key); buffers.set(key, b); // most recently used goes last
    return Promise.resolve(b);
  }
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const m = await loadManifest(genreId);
      const variant = m?.parts?.[part]?.find((v) => v.id === variantId);
      if (!variant) throw new Error('not in the manifest');
      const res = await fetch(loopUrl(genreId, variant.file));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = await res.arrayBuffer();
      const decoded = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(bytes);
      const exact = toExactLoop(decoded, sampleRate);
      buffers.set(key, exact);
      while (buffers.size > LOOP_CACHE_MAX) buffers.delete(buffers.keys().next().value);
      return exact;
    } catch (e) {
      warnOnce(key, `loop ${variantId} (${part}) of ${genreId} unavailable (${e.message})`);
      return null;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}
