import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import path from 'path';
import { ARMY_COLORS, DEFAULT_ARMY_COLOR, fitToSurface } from './armies.ts';

// Com Tower's /odds chart: each side's chance as stacked bands over the game. Static (it is posted
// into a chat as a PNG), so everything is on its face: the chance now and each side's names at the
// right, whose turn each point starts in a strip of army colours along the bottom, "now" at the end.

// Same surface and inks as chart.ts (not imported: chart.ts's extensionless imports don't load
// under node --test, where this file is tested).
const SURFACE = '#12140f';
const INK = '#d7dbc9';
const INK_MUTED = '#8b9180';
const FONT = 'ComTowerOdds';
let fontReady = false;
function ensureFont() {
  if (fontReady) return;
  GlobalFonts.registerFromPath(path.join(process.cwd(), 'fonts', 'noto-sans-latin.ttf'), FONT);
  fontReady = true;
}

/** A point: the chances at the start of a turn. seat/seats: the mover's place in the turn order
 *  (from 0) of how many seats, so the point sits that far into its day; army: the mover's country. */
export type OddsPoint = { day: number; chances: number[]; seat?: number; seats?: number; army?: string };
export type OddsSide = { label: string; army?: string; names?: Array<{ text: string; army?: string }> };

/** Where a point sits on the day axis: day d's seats share [d, d+1) in turn order. Points without a
 *  seat (one a day, from an older service) sit at their day. */
export function oddsX(p: OddsPoint): number {
  return p.seat != null && p.seats ? p.day + Math.max(0, Math.min(p.seat, p.seats - 1)) / p.seats : p.day;
}

// The pair used when the sides' own colours are too alike to tell apart (both red, say): blue and
// amber, checked for colour-blind separation and contrast on SURFACE (dataviz validate_palette).
export const NEUTRAL_PAIR = ['#4f8fe0', '#c98a2e'];

const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
function oklab(hex: string): number[] {
  const lin = hexRgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const [r, g, b] = lin;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** OKLab distance x100 (the dataviz validator's ΔE). */
export const deltaE = (a: string, b: string) => {
  const [p, q] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

/** Each side's band colour: its first seat's army colour (lifted to read on the surface), unless two
 *  sides come out closer than ΔE 20 (Orange Star and Red Fire are both red), then NEUTRAL_PAIR for
 *  two sides. */
export function sideColors(sides: OddsSide[]): string[] {
  const own = sides.map((s) => fitToSurface((s.army && ARMY_COLORS[s.army]) || DEFAULT_ARMY_COLOR, SURFACE));
  const clash = own.some((a, i) => own.some((b, j) => j > i && deltaE(a, b) < 20));
  return clash && sides.length === 2 ? [...NEUTRAL_PAIR] : own;
}

export function buildOddsPng(opts: {
  title: string;
  subtitle?: string;
  sides: OddsSide[];
  points: OddsPoint[];
  width?: number;
  height?: number;
}): Buffer {
  ensureFont();
  const SCALE = 2;
  const W = opts.width ?? 900;
  const H = opts.height ?? 470;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d') as SKRSContext2D;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, H);

  // Each point normalised to sum to 1 (rounding can leave it a hair off), in time order.
  const pts = opts.points
    .map((p) => {
      const c = opts.sides.map((_, i) => Math.max(0, Number(p.chances[i]) || 0));
      const sum = c.reduce((a, b) => a + b, 0);
      return sum > 0 ? { ...p, chances: c.map((v) => v / sum) } : null;
    })
    .filter((p): p is OddsPoint => !!p);
  const colors = sideColors(opts.sides);
  const last = pts[pts.length - 1];

  // Each side's label is a short list at the right: its chance now, then one name per line in the
  // player's own army colour (a team's "a & b & c" would run off the chart on one line).
  ctx.font = `11px ${FONT}`;
  const nameColor = (army: string | undefined, i: number) => (army && ARMY_COLORS[army] ? fitToSurface(ARMY_COLORS[army], SURFACE) : colors[i]);
  const labels = opts.sides.map((s, i) => [
    { text: `${last ? Math.round(last.chances[i] * 100) : 0}%`, color: INK, swatch: colors[i] },
    ...(s.names?.length ? s.names : s.label.split(' & ').map((text) => ({ text: text.trim(), army: undefined as string | undefined })))
      .filter((n) => n.text)
      .map((n) => ({ text: n.text, color: nameColor(n.army, i), swatch: undefined as string | undefined })),
  ]);
  const labelW = Math.min(170, Math.max(60, ...labels.flat().map((t) => ctx.measureText(t.text).width + (t.swatch ? 16 : 0))));
  const M = { top: 54, right: Math.ceil(labelW) + 22, bottom: 58, left: 56 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  ctx.textAlign = 'left';
  ctx.font = `15px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(opts.title, M.left, 26);
  if (opts.subtitle) {
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.fillText(opts.subtitle, M.left, 43);
  }
  if (!pts.length) {
    ctx.font = `14px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.textAlign = 'center';
    ctx.fillText('No odds recorded yet', W / 2, H / 2);
    return canvas.toBuffer('image/png');
  }

  // x by day: a point sits at its day plus its seat's share of the day. The axis runs from the first
  // point to the last ("now"); one point gets a day.
  const xs = pts.map(oddsX);
  const x0 = xs[0];
  const x1 = Math.max(xs[xs.length - 1], x0 + (pts.length === 1 ? 1 : 0.25));
  const x = (v: number) => M.left + ((v - x0) / (x1 - x0)) * plotW;
  const y = (v: number) => M.top + plotH - v * plotH;
  // One point: a flat band to the axis end, so it still reads as a split.
  const series = pts.length === 1 ? [{ x: xs[0], p: pts[0] }, { x: x1, p: pts[0] }] : pts.map((p, i) => ({ x: xs[i], p }));

  // Bands, bottom up: side 0 at the bottom; a 2px surface line between them.
  let below = series.map(() => 0);
  const edges: number[][] = [];
  opts.sides.forEach((_, s) => {
    const above = series.map((q, i) => below[i] + q.p.chances[s]);
    ctx.fillStyle = colors[s];
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    series.forEach((q, i) => (i ? ctx.lineTo(x(q.x), y(above[i])) : ctx.moveTo(x(q.x), y(above[i]))));
    for (let i = series.length - 1; i >= 0; i--) ctx.lineTo(x(series[i].x), y(below[i]));
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    if (s < opts.sides.length - 1) edges.push(above);
    below = above;
  });
  ctx.strokeStyle = SURFACE;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (const e of edges) {
    ctx.beginPath();
    series.forEach((q, i) => (i ? ctx.lineTo(x(q.x), y(e[i])) : ctx.moveTo(x(q.x), y(e[i]))));
    ctx.stroke();
  }

  // 25% gridlines over the bands, faint, with the even split stronger.
  ctx.font = `10px ${FONT}`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    ctx.strokeStyle = v === 0.5 ? 'rgba(18,20,15,0.75)' : 'rgba(18,20,15,0.35)';
    ctx.lineWidth = v === 0.5 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(M.left, y(v));
    ctx.lineTo(M.left + plotW, y(v));
    ctx.stroke();
    ctx.fillStyle = INK_MUTED;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(v * 100)}%`, M.left - 8, y(v) + 3.5);
  }

  // Day boundaries: a faint line through the bands at each new day.
  const firstDay = Math.ceil(x0), lastDay = Math.floor(x1);
  ctx.strokeStyle = 'rgba(18,20,15,0.3)';
  ctx.lineWidth = 1;
  for (let d = firstDay + (firstDay === x0 ? 1 : 0); d <= lastDay; d++) {
    if (x(d) >= M.left + plotW - 1) continue;
    ctx.beginPath();
    ctx.moveTo(x(d), M.top);
    ctx.lineTo(x(d), M.top + plotH);
    ctx.stroke();
  }

  // Whose turn: a strip of army colours under the plot, each point's mover from its point to the
  // next (that span is its turn), at most one seat's share of a day (turns missing from the history
  // stay blank); the last, the turn going on now, a chip at its point.
  const stripY = M.top + plotH + 6;
  const stripH = 8;
  const seatColor = (p: OddsPoint) => (p.army && ARMY_COLORS[p.army] ? fitToSurface(ARMY_COLORS[p.army], SURFACE) : INK_MUTED);
  const hasSeats = pts.some((p) => p.army);
  if (hasSeats) {
    pts.forEach((p, i) => {
      if (!p.army) return;
      const a = x(xs[i]);
      const share = p.seats ? x(xs[i] + 1 / p.seats) : Infinity;
      const b = i + 1 < pts.length ? Math.min(x(xs[i + 1]), share) : a + Math.min(10, Math.max(6, plotW / Math.max(8, pts.length)));
      const gap = b - a > 4 ? 1 : 0;
      ctx.fillStyle = seatColor(p);
      ctx.fillRect(a, stripY, Math.max(1, b - a - gap), stripH);
    });
  }
  // "now" beside the last point's chip (or under the last point without a strip).
  ctx.font = `10px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  const nowX = x(xs[xs.length - 1]) + (hasSeats ? Math.min(10, Math.max(6, plotW / Math.max(8, pts.length))) + 4 : 4);
  ctx.fillText('now', nowX, stripY + stripH - 0.5);

  // Day numbers under the strip, centred in each day's span (thinned so they never collide).
  ctx.textAlign = 'center';
  ctx.fillStyle = INK_MUTED;
  const labelY = stripY + stripH + 15;
  let lastRight = -Infinity;
  const dayW = x(x0 + 1) - x(x0);
  const every = Math.max(1, Math.ceil(26 / Math.max(1, dayW)));
  for (let d = Math.floor(x0); d <= Math.floor(x1); d++) {
    if ((d - Math.floor(x0)) % every) continue;
    const mid = x((Math.max(d, x0) + Math.min(d + 1, x1)) / 2);   // the middle of the day's visible span
    if (mid < M.left || mid > M.left + plotW + 2) continue;
    const w = ctx.measureText(String(d)).width;
    if (mid - w / 2 < lastRight + 6) continue;
    ctx.fillText(String(d), mid, labelY);
    lastRight = mid + w / 2;
  }
  ctx.textAlign = 'right';
  ctx.fillText('Day', M.left - 8, labelY);

  // Labels at the right, each block centred beside its band at the latest point, pushed apart so
  // blocks never overlap and kept inside the chart. The chance line carries the band's swatch.
  const LINE = 13;
  let start = 0;
  const blocks = opts.sides.map((_, s) => {
    const mid = start + last.chances[s] / 2;
    start += last.chances[s];
    const lines = labels[s];
    return { lines, h: lines.length * LINE, top: y(mid) - (lines.length * LINE) / 2 };
  });
  blocks.sort((a, b) => a.top - b.top);
  let floor = M.top - 6;
  for (const b of blocks) { b.top = Math.max(b.top, floor); floor = b.top + b.h + 6; }
  let ceil = M.top + plotH + 4; // overflowed at the bottom: shift up from there (the strip's "now" is below)
  for (const b of [...blocks].reverse()) { b.top = Math.min(b.top, ceil - b.h); ceil = b.top - 6; }
  ctx.textAlign = 'left';
  const lx = M.left + plotW + 10;
  for (const b of blocks) {
    b.lines.forEach((line, j) => {
      ctx.font = j === 0 ? `bold 12px ${FONT}` : `11px ${FONT}`;
      let tx = lx;
      if (line.swatch) {
        ctx.fillStyle = line.swatch;
        ctx.fillRect(lx, b.top + j * LINE + 1, 10, 10);
        tx += 16;
      }
      ctx.fillStyle = line.color;
      let t = line.text;
      while (t.length > 4 && ctx.measureText(t).width > labelW - (tx - lx)) t = t.slice(0, -2);
      if (t !== line.text) t = t.replace(/.{1}$/, '…');
      ctx.fillText(t, tx, b.top + j * LINE + 10);
    });
  }
  return canvas.toBuffer('image/png');
}
