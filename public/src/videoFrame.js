import { drawJacket, getJacketImage, TEXT_COLORS } from './jacket.js';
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
  const color = TEXT_COLORS[jacket.textColor] ?? TEXT_COLORS[0];
  ctx.save();
  // Background: the same photo zoomed to fill the frame, darkened so the jacket and title stand out.
  const bg = getJacketImage(jacket.image);
  ctx.fillStyle = '#0b0b12'; ctx.fillRect(0, 0, W, H);
  if (bg) {
    const side = Math.min(bg.naturalWidth, bg.naturalHeight);
    const sw = side * (W / H); // a W:H slice of the square photo, centered
    ctx.drawImage(bg, (bg.naturalWidth - sw) / 2, (bg.naturalHeight - side) / 2, sw, side, 0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.62)'; ctx.fillRect(0, 0, W, H);
  }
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
