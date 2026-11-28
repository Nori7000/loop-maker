// Photo jackets (public/img/jackets). The drawn patterns below are only a fallback for when an image
// is not loaded yet or failed to load, so a jacket is never a blank square.
export const JACKET_IMAGES = [
  { id: 'neon-street-car', src: '/img/jackets/neon-street-car.webp', alt: { ja: '夜のネオン街とオープンカー', en: 'Convertible on a neon street' } },
  { id: 'sunset-palm', src: '/img/jackets/sunset-palm.webp', alt: { ja: '夕焼けの海とヤシの木', en: 'Palm tree at sunset' } },
  { id: 'rainy-window', src: '/img/jackets/rainy-window.webp', alt: { ja: '雨の窓辺のランプ', en: 'Lamp by a rainy window' } },
  { id: 'misty-lake', src: '/img/jackets/misty-lake.webp', alt: { ja: '霧の湖と山', en: 'Misty lake and mountains' } },
  { id: 'neon-drive', src: '/img/jackets/neon-drive.webp', alt: { ja: 'ネオン街を走るオープンカー', en: 'Convertible driving through neon lights' } },
  { id: 'purple-tunnel', src: '/img/jackets/purple-tunnel.webp', alt: { ja: '紫の光のトンネル', en: 'Tunnel of purple light' } },
  { id: 'retro-palm', src: '/img/jackets/retro-palm.webp', alt: { ja: 'レトロな夕日とヤシの木', en: 'Retro sunset with palm trees' } },
  { id: 'retro-sunglasses', src: '/img/jackets/retro-sunglasses.webp', alt: { ja: 'レトロな機械とサングラス', en: 'Sunglasses on a retro gadget' } },
  { id: 'neon-triangle', src: '/img/jackets/neon-triangle.webp', alt: { ja: 'ネオンの三角形', en: 'Neon triangles in fog' } },
  { id: 'glass-ring', src: '/img/jackets/glass-ring.webp', alt: { ja: '光るガラスのリング', en: 'Glowing glass ring' } },
  { id: 'golden-cocktail', src: '/img/jackets/golden-cocktail.webp', alt: { ja: 'ヤシの影とカクテル', en: 'Cocktail in palm shadows' } },
  { id: 'lime-mint', src: '/img/jackets/lime-mint.webp', alt: { ja: 'ライムとミントの泡', en: 'Lime and mint in bubbles' } },
  { id: 'blue-sax', src: '/img/jackets/blue-sax.webp', alt: { ja: '青い煙の中のサックス', en: 'Saxophone in blue smoke' } },
  { id: 'vinyl-whiskey', src: '/img/jackets/vinyl-whiskey.webp', alt: { ja: 'レコードとウイスキー', en: 'Vinyl record and whiskey' } },
  { id: 'upright-bass', src: '/img/jackets/upright-bass.webp', alt: { ja: 'ウッドベース', en: 'Upright bass in warm light' } },
];

// Title color choices (the photo itself is never tinted).
export const TEXT_COLORS = [
  { id: 'white', fg: '#ffffff' },
  { id: 'cream', fg: '#fff3d6' },
  { id: 'pink', fg: '#ff8fc7' },
  { id: 'cyan', fg: '#7df3ff' },
  { id: 'yellow', fg: '#ffe14d' },
  { id: 'orange', fg: '#ffa24d' },
  { id: 'mint', fg: '#8dffc4' },
  { id: 'lavender', fg: '#c9a7ff' },
];

const loaded = new Map(); // image index -> decoded HTMLImageElement

export function getJacketImage(i) {
  return loaded.get(i) ?? null;
}

// Loads every jacket photo. Never rejects: an image that fails simply stays missing and the fallback is drawn.
export async function preloadJackets() {
  await Promise.allSettled(JACKET_IMAGES.map(async (j, i) => {
    if (loaded.has(i)) return;
    const img = new Image();
    img.decoding = 'async';
    img.src = j.src;
    await img.decode();
    loaded.set(i, img);
  }));
}

export function recommendedJacket(genre) {
  return { image: genre.jacket.image, textColor: genre.jacket.textColor };
}

// ---- fallback drawing (old pattern art) ----
const FALLBACK_PATTERNS = ['circles', 'stripes', 'waves', 'grid', 'sun', 'stars'];
const FALLBACK_COLORS = [
  { bg: '#1b1f3b', fg: '#f2c14e' }, { bg: '#ffd6e0', fg: '#d6336c' }, { bg: '#d3f9e8', fg: '#087f5b' },
  { bg: '#0b3954', fg: '#bfd7ea' }, { bg: '#fff3b0', fg: '#e09f3e' }, { bg: '#3c1642', fg: '#d7a1f9' },
  { bg: '#ff6b6b', fg: '#fff1e6' }, { bg: '#f1f1f1', fg: '#222222' },
];

const painters = {
  circles(ctx, s) {
    ctx.lineWidth = s * 0.035;
    for (let i = 1; i <= 5; i++) { ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.09 * i, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.06, 0, Math.PI * 2); ctx.fill();
  },
  stripes(ctx, s) {
    ctx.lineWidth = s * 0.07; ctx.lineCap = 'butt';
    for (let i = -8; i <= 8; i++) {
      const x = s / 2 + i * s * 0.14;
      ctx.beginPath(); ctx.moveTo(x - s, s * 1.1); ctx.lineTo(x + s, -s * 0.1); ctx.stroke();
    }
  },
  waves(ctx, s) {
    ctx.lineWidth = s * 0.04; ctx.lineCap = 'round';
    for (let r = 0; r < 6; r++) {
      const y0 = s * (0.12 + r * 0.15);
      ctx.beginPath();
      for (let x = 0; x <= s; x += s / 60) {
        const y = y0 + Math.sin((x / s) * Math.PI * 4 + r) * s * 0.04;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  },
  grid(ctx, s) {
    const n = 6, cell = s / n, pad = cell * 0.12;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if ((x + y) % 2 === 0) ctx.fillRect(x * cell + pad, y * cell + pad, cell - pad * 2, cell - pad * 2);
    }
  },
  sun(ctx, s) {
    const cx = s / 2, cy = s * 0.62;
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.22, Math.PI, 0); ctx.fill();
    ctx.lineWidth = s * 0.03; ctx.lineCap = 'round';
    for (let i = 0; i < 11; i++) {
      const a = Math.PI + (i / 10) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * s * 0.28, cy + Math.sin(a) * s * 0.28);
      ctx.lineTo(cx + Math.cos(a) * s * 0.42, cy + Math.sin(a) * s * 0.42);
      ctx.stroke();
    }
    ctx.fillRect(0, cy + s * 0.04, s, s * 0.05);
    ctx.fillRect(0, cy + s * 0.14, s, s * 0.035);
    ctx.fillRect(0, cy + s * 0.22, s, s * 0.02);
  },
  stars(ctx, s) {
    let seed = 12345; // fixed seed: the layout never changes
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let i = 0; i < 10; i++) {
      const cx = s * (0.12 + rnd() * 0.76), cy = s * (0.12 + rnd() * 0.76), r = s * (0.07 + rnd() * 0.05);
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 === 0 ? r : r * 0.45;
        const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fill();
    }
  },
};

// Draws the jacket square at (0,0)..(size,size). sel = { image, textColor } (textColor is used by the video frame).
export function drawJacket(ctx, size, sel) {
  const img = getJacketImage(sel.image);
  ctx.save();
  if (img) {
    const side = Math.min(img.naturalWidth, img.naturalHeight); // cover-fit, centered crop
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
  } else {
    const color = FALLBACK_COLORS[sel.image % FALLBACK_COLORS.length] ?? FALLBACK_COLORS[0];
    const paint = painters[FALLBACK_PATTERNS[sel.image % FALLBACK_PATTERNS.length]] ?? painters.circles;
    ctx.fillStyle = color.bg; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = color.fg; ctx.strokeStyle = color.fg;
    paint(ctx, size);
  }
  ctx.restore();
}
