import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import path from 'path';
import { ARMY_COLORS, DEFAULT_ARMY_COLOR, SERIES_DASHES, fitToSurface } from './armies';

export const SURFACE = '#12140f';
const INK = '#d7dbc9';
const INK_MUTED = '#8b9180';
const GRID = '#2a2e24';

// Register a font we ship rather than trusting the host to have one. The Vercel runtime has
// no usable system font: an earlier build rasterised every label as tofu boxes, and nothing
// about that is visible on a developer machine, where the system fonts resolve fine.
const FONT = 'ComTowerChart';
let fontReady = false;
function ensureFont() {
  if (fontReady) return;
  GlobalFonts.registerFromPath(
    path.join(process.cwd(), 'fonts', 'noto-sans-latin.ttf'),
    FONT
  );
  fontReady = true;
}

import { inTimeOrder, xDomain, type Sample, type Series } from './turn-series';
export type { Sample, Series };

/** Round to a readable axis step (1/2/5 x 10^n). */
function niceStep(range: number, targetTicks: number) {
  const raw = range / Math.max(1, targetTicks);
  const mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
}

function linearTicks(top: number): number[] {
  const step = niceStep(top, 6);
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return ticks;
}

/** 1/2/5 x 10^n inside the range, thinned to every decade when that would crowd the axis. */
function logTicks(bottom: number, top: number): number[] {
  const ticks: number[] = [];
  for (let mag = 10 ** Math.floor(Math.log10(bottom)); mag <= top; mag *= 10) {
    for (const m of [1, 2, 5]) if (m * mag >= bottom && m * mag <= top) ticks.push(m * mag);
  }
  return ticks.length > 8 ? ticks.filter((t) => Math.log10(t) % 1 === 0) : ticks;
}

const fmtK = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));

const DASH_PATTERNS: number[][] = SERIES_DASHES.map((d) =>
  d ? d.split(' ').map(Number) : []
);

/**
 * A line chart of one measure over the course of a game, one line per player.
 *
 * Static by necessity: this is posted into Signal as an image, so there is no hover layer to
 * fall back on. Everything a tooltip would have carried is on the face of the chart — every
 * line is directly labelled with its player and latest value.
 */
export function buildChartPng(opts: {
  series: Series[];
  title: string;
  subtitle?: string;
  yLabel: string;
  /** Log y axis: one player far ahead flattens everyone else on a linear one, while a log
   *  axis keeps equal ratios equal apart at any size. */
  logScale?: boolean;
  width?: number;
  height?: number;
}): Buffer {
  ensureFont();
  // With a single sample there is no change over time to draw, and a line chart of one point
  // per player is a scatter of dots pretending to be a trend. The job is then comparing
  // magnitudes between players, which is a bar chart.
  const samplesPerSeries = Math.max(0, ...opts.series.map((s) => s.points.length));
  if (samplesPerSeries === 1) return buildSnapshotPng(opts);
  // Nothing at or below zero has a place on a log axis.
  const series = opts.series.map((s) => ({
    ...s,
    points: inTimeOrder(opts.logScale ? s.points.filter((p) => p.value > 0) : s.points),
  }));
  // 2x for a crisp image on phone screens, where these are actually read.
  const SCALE = 2;
  const W = opts.width ?? 900;
  const H = opts.height ?? 470;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d') as SKRSContext2D;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, H);

  const all = series.flatMap((s) => s.points);
  if (all.length === 0) {
    ctx.font = `14px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.textAlign = 'center';
    ctx.fillText('No turns recorded yet', W / 2, H / 2);
    return canvas.toBuffer('image/png');
  }

  // Measured, not guessed: a fixed right margin clips the moment someone has a long username.
  ctx.font = `11px ${FONT}`;
  const labels = series.map((s) => {
    const last = s.points[s.points.length - 1];
    return `${s.label}${s.eliminated ? ' (out)' : ''}  ${last ? fmtK(last.value) : ''}`;
  });
  const labelW = Math.max(80, ...labels.map((t) => ctx.measureText(t).width));
  const M = { top: 54, right: Math.ceil(labelW) + 22, bottom: 44, left: 66 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const minDay = Math.min(...all.map((p) => p.day));
  const maxDay = Math.max(...all.map((p) => p.day));
  const domain = xDomain(all);
  const maxVal = Math.max(...all.map((p) => p.value));
  // Baseline at zero: this is a magnitude, and a truncated axis would overstate every swing.
  // A log axis has no zero, so it starts just under the smallest value instead.
  const yTop = Math.max(1, maxVal * (opts.logScale ? 1.15 : 1.08));
  const yBottom = opts.logScale ? Math.min(yTop / 10, Math.min(...all.map((p) => p.value)) / 1.15) : 0;
  const ticks = opts.logScale ? logTicks(yBottom, yTop) : linearTicks(yTop);

  // Fractional day so several samples within one day (one per player's turn) stay in order
  // instead of stacking on the same x.
  const x = (p: Sample) =>
    M.left + ((p.day + p.turn - domain.start) / (domain.end - domain.start)) * plotW;
  const y = (v: number) =>
    M.top +
    plotH -
    (opts.logScale ? Math.log(v / yBottom) / Math.log(yTop / yBottom) : v / yTop) * plotH;

  ctx.textAlign = 'left';
  ctx.font = `15px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(opts.title, M.left, 26);
  if (opts.subtitle) {
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.fillText(opts.subtitle, M.left, 43);
  }

  // Recessive grid: horizontal only, so it never competes with the lines.
  ctx.lineWidth = 1;
  ctx.font = `10px ${FONT}`;
  for (const v of ticks) {
    const gy = y(v);
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(M.left, gy);
    ctx.lineTo(M.left + plotW, gy);
    ctx.stroke();
    ctx.fillStyle = INK_MUTED;
    ctx.textAlign = 'right';
    ctx.fillText(fmtK(v), M.left - 8, gy + 3.5);
  }

  ctx.save();
  ctx.translate(M.left - 48, M.top + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = INK_MUTED;
  ctx.fillText(opts.logScale ? `${opts.yLabel} · log scale` : opts.yLabel, 0, 0);
  ctx.restore();

  // X ticks on day boundaries, thinned so labels never collide.
  const dayStep = Math.max(1, Math.ceil((maxDay - minDay + 1) / 12));
  ctx.textAlign = 'center';
  ctx.fillStyle = INK_MUTED;
  for (let d = minDay; d <= maxDay; d += dayStep) {
    ctx.fillText(String(d), x({ day: d, turn: 0, value: 0 }), M.top + plotH + 18);
  }
  ctx.fillText('Day', M.left + plotW / 2, H - 8);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M.left, M.top + plotH);
  ctx.lineTo(M.left + plotW, M.top + plotH);
  ctx.stroke();

  // Lines, then direct labels. Drawn in a stable order so colour follows the player, never
  // their current rank.
  const slots: Array<{ yWanted: number; text: string; color: string }> = [];
  series.forEach((s, i) => {
    const pts = s.points;
    if (pts.length === 0) return;
    const color = fitToSurface((s.army && ARMY_COLORS[s.army]) || DEFAULT_ARMY_COLOR, SURFACE);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.globalAlpha = s.eliminated ? 0.45 : 1;
    ctx.setLineDash(DASH_PATTERNS[i % DASH_PATTERNS.length]);
    ctx.beginPath();
    pts.forEach((p, k) => (k ? ctx.lineTo(x(p), y(p.value)) : ctx.moveTo(x(p), y(p.value))));
    ctx.stroke();
    ctx.setLineDash([]);

    // A marker on the latest point only — a dot on every sample would be noise.
    const last = pts[pts.length - 1];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(last), y(last.value), 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = SURFACE;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 1;
    slots.push({ yWanted: y(last.value), text: labels[i], color });
  });

  // Nudge labels apart so two players at similar values do not overprint.
  slots.sort((a, b) => a.yWanted - b.yWanted);
  ctx.textAlign = 'left';
  ctx.font = `11px ${FONT}`;
  let prev = -Infinity;
  for (const slot of slots) {
    const ly = Math.max(slot.yWanted, prev + 14);
    prev = ly;
    ctx.fillStyle = slot.color;
    ctx.fillText(slot.text, M.left + plotW + 10, ly + 3.5);
  }

  return canvas.toBuffer('image/png');
}


/** Current standing, one bar per player — used when only a single sample exists. */
function buildSnapshotPng(opts: {
  series: Series[];
  title: string;
  subtitle?: string;
  yLabel: string;
  width?: number;
  height?: number;
}): Buffer {
  ensureFont();
  const SCALE = 2;
  const W = opts.width ?? 900;
  const rows = opts.series.filter((s) => s.points.length > 0);
  const ROW_H = 42;
  const H = Math.max(200, 96 + rows.length * ROW_H);
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d') as SKRSContext2D;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, H);

  const M = { top: 72, left: 24, right: 24 };
  ctx.textAlign = 'left';
  ctx.font = `15px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(opts.title, M.left, 30);
  if (opts.subtitle) {
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.fillText(opts.subtitle, M.left, 48);
  }

  // Sorted by magnitude because that is the comparison being made. Colour still follows the
  // player's army, never their position in this ordering.
  const sorted = [...rows].sort((a, b) => b.points[0].value - a.points[0].value);
  const maxVal = Math.max(1, ...sorted.map((s) => s.points[0].value));

  ctx.font = `12px ${FONT}`;
  const nameW = Math.max(90, ...sorted.map((s) => ctx.measureText(s.label).width)) + 12;
  const valueW = 66;
  const barMax = W - M.left - M.right - nameW - valueW;

  sorted.forEach((s, i) => {
    const v = s.points[0].value;
    const top = M.top + i * ROW_H;
    const color = fitToSurface((s.army && ARMY_COLORS[s.army]) || DEFAULT_ARMY_COLOR, SURFACE);

    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = s.eliminated ? INK_MUTED : INK;
    ctx.fillText(`${s.label}${s.eliminated ? ' (out)' : ''}`, M.left, top + 16);

    const barX = M.left + nameW;
    const barW = Math.max(2, (v / maxVal) * barMax);
    const barY = top + 5;
    const barH = 15;
    // Rounded at the data end only — the other end is anchored to the baseline.
    ctx.fillStyle = color;
    ctx.globalAlpha = s.eliminated ? 0.45 : 1;
    ctx.beginPath();
    const r = Math.min(4, barW);
    ctx.moveTo(barX, barY);
    ctx.lineTo(barX + barW - r, barY);
    ctx.quadraticCurveTo(barX + barW, barY, barX + barW, barY + r);
    ctx.lineTo(barX + barW, barY + barH - r);
    ctx.quadraticCurveTo(barX + barW, barY + barH, barX + barW - r, barY + barH);
    ctx.lineTo(barX, barY + barH);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.textAlign = 'left';
    ctx.fillStyle = INK_MUTED;
    ctx.fillText(fmtK(v), barX + barW + 8, barY + 12);
  });

  return canvas.toBuffer('image/png');
}

/**
 * Each side's chance to win over the game, stacked to 100%: one band per side (a team, or a
 * player in a 1v1) in its army colour, so the split reads at any point and the bands always fill
 * the chart. Points are evenly spaced in recorded order, labelled by day.
 */
export function buildOddsPng(opts: {
  title: string;
  subtitle?: string;
  sides: Array<{ label: string; army?: string; names?: Array<{ text: string; army?: string }> }>;
  points: Array<{ day: number; chances: number[] }>;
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

  // Each point normalised to sum to 1 (rounding can leave it a hair off).
  const pts = opts.points
    .map((p) => {
      const c = opts.sides.map((_, i) => Math.max(0, Number(p.chances[i]) || 0));
      const sum = c.reduce((a, b) => a + b, 0);
      return sum > 0 ? { day: p.day, chances: c.map((v) => v / sum) } : null;
    })
    .filter((p): p is { day: number; chances: number[] } => !!p);
  // One point: a flat band, so it still reads as a split.
  const series = pts.length === 1 ? [pts[0], pts[0]] : pts;

  const colors = opts.sides.map((s) => fitToSurface((s.army && ARMY_COLORS[s.army]) || DEFAULT_ARMY_COLOR, SURFACE));
  const last = series[series.length - 1];
  // Each side's label is a short list at the right: its chance now, then one name per line (a
  // team's "a & b & c" would run off the chart on one line).
  ctx.font = `11px ${FONT}`;
  // A name is in its player's own army colour when sent (team games: each player has one), else
  // the side's.
  const labels = opts.sides.map((s, i) => [
    { text: `${last ? Math.round(last.chances[i] * 100) : 0}%`, color: colors[i] },
    ...(s.names?.length ? s.names : s.label.split(' & ').map((text) => ({ text: text.trim(), army: undefined as string | undefined })))
      .filter((n) => n.text)
      .map((n) => ({ text: n.text, color: n.army && ARMY_COLORS[n.army] ? fitToSurface(ARMY_COLORS[n.army], SURFACE) : colors[i] })),
  ]);
  const labelW = Math.min(170, Math.max(60, ...labels.flat().map((t) => ctx.measureText(t.text).width)));
  const M = { top: 54, right: Math.ceil(labelW) + 22, bottom: 44, left: 56 };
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
  if (!series.length) {
    ctx.font = `14px ${FONT}`;
    ctx.fillStyle = INK_MUTED;
    ctx.textAlign = 'center';
    ctx.fillText('No odds recorded yet', W / 2, H / 2);
    return canvas.toBuffer('image/png');
  }

  const x = (i: number) => M.left + (series.length === 1 ? 0 : (i / (series.length - 1)) * plotW);
  const y = (v: number) => M.top + plotH - v * plotH;

  // Bands, bottom up: side 0 at the bottom.
  let below = series.map(() => 0);
  opts.sides.forEach((_, s) => {
    const above = series.map((p, i) => below[i] + p.chances[s]);
    ctx.fillStyle = colors[s];
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    series.forEach((_, i) => (i ? ctx.lineTo(x(i), y(above[i])) : ctx.moveTo(x(i), y(above[i]))));
    for (let i = series.length - 1; i >= 0; i--) ctx.lineTo(x(i), y(below[i]));
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    below = above;
  });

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

  // Day labels under the first point of each day, thinned so they never collide.
  ctx.textAlign = 'center';
  ctx.fillStyle = INK_MUTED;
  let lastX = -Infinity;
  series.forEach((p, i) => {
    if (i > 0 && series[i - 1].day === p.day) return;
    if (x(i) - lastX < 28) return;
    lastX = x(i);
    ctx.fillText(String(p.day), x(i), M.top + plotH + 18);
  });
  ctx.fillText('Day', M.left + plotW / 2, H - 8);

  // Labels at the right, each block centred beside its band at the latest point, pushed apart
  // so blocks never overlap and kept inside the chart.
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
  let ceil = H - 6;   // overflowed at the bottom: shift up from there
  for (const b of [...blocks].reverse()) { b.top = Math.min(b.top, ceil - b.h); ceil = b.top - 6; }
  ctx.textAlign = 'left';
  for (const b of blocks) {
    b.lines.forEach((line, j) => {
      ctx.font = j === 0 ? `bold 12px ${FONT}` : `11px ${FONT}`;
      ctx.fillStyle = line.color;
      let t = line.text;
      while (t.length > 4 && ctx.measureText(t).width > labelW) t = t.slice(0, -2);
      if (t !== line.text) t = t.replace(/.{1}$/, '…');
      ctx.fillText(t, M.left + plotW + 10, b.top + j * LINE + 10);
    });
  }
  return canvas.toBuffer('image/png');
}
