/** The patterns that the Patterns panel offers and the Pattern Stamp paints with. */

const SIZE = 32;
const PAPER = '#20242c';
const INK = '#c8cdd6';

export const PATTERN_KINDS = ['stripes', 'checker', 'dots', 'grid', 'diagonal', 'cross'];

export function patternTile(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = INK;
  ctx.strokeStyle = INK;
  if (kind === 'stripes') {
    for (let x = 0; x < SIZE; x += 8) ctx.fillRect(x, 0, 4, SIZE);
  } else if (kind === 'checker') {
    for (let y = 0; y < SIZE; y += 8) {
      for (let x = 0; x < SIZE; x += 8) if (((x + y) / 8) % 2 === 0) ctx.fillRect(x, y, 8, 8);
    }
  } else if (kind === 'dots') {
    for (let y = 4; y < SIZE; y += 8) for (let x = 4; x < SIZE; x += 8) { ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill(); }
  } else if (kind === 'grid') {
    for (let i = 0; i <= SIZE; i += 8) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, SIZE); ctx.moveTo(0, i); ctx.lineTo(SIZE, i); ctx.stroke(); }
  } else if (kind === 'diagonal') {
    ctx.lineWidth = 3;
    for (let i = -SIZE; i < SIZE; i += 8) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + SIZE, SIZE); ctx.stroke(); }
  } else if (kind === 'cross') {
    ctx.fillRect(12, 0, 4, SIZE);
    ctx.fillRect(0, 12, SIZE, 4);
  }
  return canvas;
}
