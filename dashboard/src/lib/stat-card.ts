import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import path from 'path';
import { ARMY_COLORS, DEFAULT_ARMY_COLOR, fitToSurface } from './armies';

// A turn ping's stat card (bot/src/interest.ts picks it when one thing that changed is the most
// interesting update of the turn): the headline fact big, a bar of each side's share of the
// metric it is about, and up to two more facts. Same surface, ink and font as the charts.
const SURFACE = '#12140f';
const INK = '#d7dbc9';
const INK_MUTED = '#8b9180';
const TRACK = '#22261d';
const FONT = 'ComTowerChart';
let fontReady = false;
function ensureFont() {
  if (fontReady) return;
  GlobalFonts.registerFromPath(path.join(process.cwd(), 'fonts', 'noto-sans-latin.ttf'), FONT);
  fontReady = true;
}

export type StatCard = {
  /** Small line at the top: "Day 7 · Spring Cup". */
  title: string;
  facts: Array<{ text: string; army?: string }>;
  /** Each side's value of `metric` (unitValue, unitCount, income, properties). */
  sides: Array<{ label: string; army?: string; value: number }>;
  metric: string;
};

const METRIC: Record<string, string> = { unitValue: 'Army value', unitCount: 'Units', income: 'Income a day', properties: 'Properties' };
const fmt = (metric: string, v: number) => (metric === 'unitValue' || metric === 'income')
  ? (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v))) : String(Math.round(v));

/** Lines of `text` no wider than `width` at the current font. */
function wrap(ctx: SKRSContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export function buildStatCardPng(card: StatCard, opts: { width?: number; height?: number } = {}): Buffer {
  ensureFont();
  const SCALE = 2;
  const W = opts.width ?? 600;
  // As tall as its content: the headline's lines (measured on a scratch canvas) and the extra facts.
  const measure = createCanvas(10, 10).getContext('2d') as SKRSContext2D;
  measure.font = `bold 22px ${FONT}`;
  const headLines = Math.min(3, wrap(measure, card.facts[0]?.text ?? '', W - 2 * 28 - 14).length);
  const extra = Math.min(2, Math.max(0, card.facts.length - 1));
  const H = opts.height ?? 66 + headLines * 30 + (extra ? 108 + (extra - 1) * 22 : 84) + 22;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d') as SKRSContext2D;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, H);
  const color = (army?: string) => fitToSurface((army && ARMY_COLORS[army]) || DEFAULT_ARMY_COLOR, SURFACE);
  const M = 28;

  ctx.textAlign = 'left';
  ctx.font = `12px ${FONT}`;
  ctx.fillStyle = INK_MUTED;
  ctx.fillText(card.title, M, 32);

  // The headline: the best fact, up to three lines, with its side's color as a rule beside it.
  const [head, ...rest] = card.facts;
  ctx.font = `bold 22px ${FONT}`;
  const lines = wrap(ctx, head?.text ?? '', W - 2 * M - 14).slice(0, 3);
  let y = 66;
  ctx.fillStyle = color(head?.army);
  ctx.fillRect(M, y - 20, 4, lines.length * 30 - 6);
  ctx.fillStyle = INK;
  for (const l of lines) { ctx.fillText(l, M + 14, y); y += 30; }

  // The bar: each side's share of the metric, labelled with its value.
  y += 14;
  ctx.font = `11px ${FONT}`;
  ctx.fillStyle = INK_MUTED;
  ctx.fillText(METRIC[card.metric] ?? card.metric, M, y);
  y += 10;
  const total = card.sides.reduce((a, s) => a + Math.max(0, s.value), 0);
  const barW = W - 2 * M, barH = 22;
  ctx.fillStyle = TRACK;
  ctx.fillRect(M, y, barW, barH);
  let x = M;
  card.sides.forEach((s) => {
    const w = total > 0 ? (Math.max(0, s.value) / total) * barW : barW / card.sides.length;
    ctx.fillStyle = color(s.army);
    ctx.fillRect(x, y, Math.max(0, w - 2), barH);
    x += w;
  });
  y += barH + 18;
  // Side labels under the bar: value, then name, each in its color, in bar order.
  const colW = barW / Math.max(1, card.sides.length);
  card.sides.forEach((s, i) => {
    const cx = M + i * colW;
    ctx.font = `bold 13px ${FONT}`;
    ctx.fillStyle = color(s.army);
    ctx.fillText(fmt(card.metric, s.value), cx, y);
    ctx.font = `11px ${FONT}`;
    let t = s.label;
    while (t.length > 4 && ctx.measureText(t).width > colW - 10) t = t.slice(0, -2);
    if (t !== s.label) t = `${t.slice(0, -1)}…`;
    ctx.fillText(t, cx, y + 15);
  });
  y += 44;

  // More facts, one line each, a dot in their side's color.
  ctx.font = `13px ${FONT}`;
  for (const f of rest.slice(0, 2)) {
    if (y > H - 14) break;
    ctx.fillStyle = color(f.army);
    ctx.beginPath();
    ctx.arc(M + 4, y - 4, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK;
    let t = f.text;
    while (t.length > 4 && ctx.measureText(t).width > W - 2 * M - 16) t = t.slice(0, -2);
    if (t !== f.text) t = `${t.slice(0, -1)}…`;
    ctx.fillText(t, M + 16, y);
    y += 22;
  }
  return canvas.toBuffer('image/png');
}
