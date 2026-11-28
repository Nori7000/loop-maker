import { drawJacket, JACKET_COLORS } from './jacket.js';
import { clampTitle } from './titles.js';

const W = 1080, H = 1920, MARGIN = 60, JACKET = 840, LOOP_SECONDS = 15;

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of Array.from(text)) {
    if (line && ctx.measureText(line + ch).width > maxWidth) { lines.push(line); line = ch; } else line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

export function drawFrame(ctx, t, { title, jacket, watermark }) {
  const color = JACKET_COLORS[jacket.color] ?? JACKET_COLORS[0];
  ctx.save();
  ctx.fillStyle = color.bg; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate((W - JACKET) / 2, 360); drawJacket(ctx, JACKET, jacket); ctx.restore();

  const text = clampTitle(title);
  if (text) {
    ctx.fillStyle = color.fg; ctx.font = '700 72px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    wrap(ctx, text, W - MARGIN * 2).forEach((l, i) => ctx.fillText(l, W / 2, 1300 + i * 92, W - MARGIN * 2));
  }

  const barX = (W - JACKET) / 2, barY = 1620;
  ctx.globalAlpha = 0.25; ctx.fillStyle = color.fg; ctx.fillRect(barX, barY, JACKET, 12);
  ctx.globalAlpha = 1; ctx.fillRect(barX, barY, JACKET * Math.min(1, Math.max(0, t / LOOP_SECONDS)), 12);

  if (watermark) {
    ctx.globalAlpha = 0.6; ctx.font = '600 32px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('Made with LoopMaker', W - MARGIN, H - 60);
  }
  ctx.restore();
}
