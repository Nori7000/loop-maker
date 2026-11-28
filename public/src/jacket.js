export const JACKET_PATTERNS = ['circles', 'stripes', 'waves', 'grid', 'sun', 'stars'];

export const JACKET_COLORS = [
  { id: 'midnight', bg: '#1b1f3b', fg: '#f2c14e' },
  { id: 'sakura', bg: '#ffd6e0', fg: '#d6336c' },
  { id: 'mint', bg: '#d3f9e8', fg: '#087f5b' },
  { id: 'ocean', bg: '#0b3954', fg: '#bfd7ea' },
  { id: 'lemon', bg: '#fff3b0', fg: '#e09f3e' },
  { id: 'grape', bg: '#3c1642', fg: '#d7a1f9' },
  { id: 'coral', bg: '#ff6b6b', fg: '#fff1e6' },
  { id: 'mono', bg: '#f1f1f1', fg: '#222222' },
];

export function recommendedJacket(genre) {
  return { pattern: genre.jacket.pattern, color: genre.jacket.color };
}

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

export function drawJacket(ctx, size, sel) {
  const color = JACKET_COLORS[sel.color] ?? JACKET_COLORS[0];
  const paint = painters[JACKET_PATTERNS[sel.pattern]] ?? painters.circles;
  ctx.save();
  ctx.fillStyle = color.bg; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = color.fg; ctx.strokeStyle = color.fg;
  paint(ctx, size);
  ctx.restore();
}
