import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import path from 'path';
import { ARMY_COLORS, DEFAULT_ARMY_COLOR, fitToSurface } from './armies.ts';

// A turn ping's news picture (bot/src/news.ts picks what it says): the pacts between a game's bots, a
// law passed or broken with its vote, or who holds the voting power. Drawn 400 wide, so its text is
// about as big as a chat's own on a phone. Same surface, ink and font as the charts and the stat card.
const SURFACE = '#12140f';
const INK = '#d7dbc9';
const INK_MUTED = '#9aa08e';
const TRACK = '#22261d';
const GRID = '#2a2e24';
const GOOD = '#8fd694';
const BAD = '#ff7a6b';
const FONT = 'ComTowerChart';
const W = 400;
const M = 16;
const SCALE = 3;
let fontReady = false;
function ensureFont() {
  if (fontReady) return;
  GlobalFonts.registerFromPath(path.join(process.cwd(), 'fonts', 'noto-sans-latin.ttf'), FONT);
  fontReady = true;
}

type Seat = { label: string; army?: string };
type Cell = '' | 'self' | 'both' | 'to' | 'from' | 'broke';
export type NewsCard =
  | { kind: 'pacts'; lines: Array<{ text: string; bad?: boolean }>; seats: Seat[]; cells: Cell[][]; fresh: number[][] }
  | { kind: 'vote'; tag: string; bad?: boolean; headline: string; text: string; quote?: string; basis: string; yes: Array<Seat & { share: number }>;
      no: Array<Seat & { share: number }>; yesShare?: number }
  | { kind: 'power'; tag: string; headline: string; rows: Array<Seat & { share: number; was?: number; vote?: 'yes' | 'no' | 'none' }> };

// ---- input: this route takes text written by bots, so every field is checked and cut to length ---

/** What the font can't draw would come out as empty boxes. */
const clean = (x: unknown, max: number) => [...String(typeof x === 'string' ? x : '')
  .replace(/[^\u0020-\u007e\u00a0-\u024f\u2010-\u2027\u2030-\u205e]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
const arr = (x: unknown, max: number): Record<string, unknown>[] => (Array.isArray(x) ? x.slice(0, max).map((v) => (v && typeof v === 'object' ? v : {})) : []);
const pct = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : undefined);
const seatOf = (x: Record<string, unknown>): Seat => ({ label: clean(x.label, 24) || '?', army: typeof x.army === 'string' ? x.army.slice(0, 4) : undefined });
const CELLS = new Set(['', 'self', 'both', 'to', 'from', 'broke']);

export function parseNewsCard(raw: unknown): NewsCard | null {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (c.kind === 'pacts') {
    const seats = arr(c.seats, 16).map(seatOf), n = seats.length;
    const rows = Array.isArray(c.cells) ? c.cells : [];
    const lines = arr(c.lines, 4).map((l) => ({ text: clean(l.text, 160), bad: l.bad === true })).filter((l) => l.text);
    if (n < 2 || !lines.length) return null;
    return { kind: 'pacts', lines, seats,
      cells: seats.map((_, i) => seats.map((_, j) => { const v = Array.isArray(rows[i]) ? rows[i][j] : ''; return (CELLS.has(v) ? v : '') as Cell; })),
      fresh: (Array.isArray(c.fresh) ? c.fresh.slice(0, 256) : []).filter((f): f is number[] => Array.isArray(f) && f.length === 2 && f.every((v) => Number.isInteger(v) && v >= 0 && v < n)) };
  }
  const tag = clean(c.tag, 40), headline = clean(c.headline, 160);
  if (!headline) return null;
  if (c.kind === 'vote') {
    const side = (x: unknown) => arr(x, 16).map((v) => ({ ...seatOf(v), share: pct(v.share) ?? 0 }));
    return { kind: 'vote', tag, bad: c.bad === true, headline, text: clean(c.text, 400), quote: clean(c.quote, 400) || undefined, basis: clean(c.basis, 40), yes: side(c.yes), no: side(c.no), yesShare: pct(c.yesShare) };
  }
  if (c.kind === 'power') {
    const rows = arr(c.rows, 16).map((r) => ({ ...seatOf(r), share: pct(r.share) ?? 0, was: pct(r.was),
      vote: r.vote === 'yes' || r.vote === 'no' || r.vote === 'none' ? (r.vote as 'yes' | 'no' | 'none') : undefined }));
    return rows.length ? { kind: 'power', tag, headline, rows } : null;
  }
  return null;
}

// ---- drawing --------------------------------------------------------------------------------------

const color = (army?: string) => fitToSurface((army && ARMY_COLORS[army]) || DEFAULT_ARMY_COLOR, SURFACE);
const font = (ctx: SKRSContext2D, px: number, bold = false) => { ctx.font = `${bold ? 'bold ' : ''}${px}px ${FONT}`; };
const percent = (v: number) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`);

function fit(ctx: SKRSContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** At most `max` lines of `text`, the last one cut with an ellipsis when there is more. */
function wrap(ctx: SKRSContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ').filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return (out.length > max ? [...out.slice(0, max - 1), out.slice(max - 1).join(' ')] : out).map((l) => fit(ctx, l, width));
}

/** Runs `draw` once to learn its height, then for real. */
function sheet(draw: (ctx: SKRSContext2D) => number): Buffer {
  ensureFont();
  const height = Math.ceil(draw(createCanvas(W, 10).getContext('2d') as SKRSContext2D));
  const canvas = createCanvas(W * SCALE, height * SCALE);
  const ctx = canvas.getContext('2d') as SKRSContext2D;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, height);
  draw(ctx);
  return canvas.toBuffer('image/png');
}

function heading(ctx: SKRSContext2D, title: string, tag?: string, bad?: boolean): number {
  ctx.textAlign = 'left';
  font(ctx, 13);
  ctx.fillStyle = INK_MUTED;
  ctx.fillText(fit(ctx, title, W - 2 * M), M, 26);
  if (!tag) return 40;
  font(ctx, 14, true);
  ctx.fillStyle = bad ? BAD : GOOD;
  ctx.fillText(tag, M, 50);
  return 58;
}

function paragraph(ctx: SKRSContext2D, text: string, y: number, px: number, max: number, bold: boolean, fill: string): number {
  font(ctx, px, bold);
  ctx.fillStyle = fill;
  const step = Math.round(px * 1.32);
  for (const l of wrap(ctx, text, W - 2 * M, max)) { y += step; ctx.fillText(l, M, y - Math.round(px * 0.28)); }
  return y;
}

/** The pact marks, in a box of side `s` at (x, y): a tick for both ways, an arrow from who promised. */
function mark(ctx: SKRSContext2D, kind: Cell, x: number, y: number, s: number) {
  const p = (pts: number[][]) => { ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(x + (a * s) / 18, y + (b * s) / 18) : ctx.moveTo(x + (a * s) / 18, y + (b * s) / 18))); ctx.stroke(); };
  ctx.lineWidth = s * 0.12;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'both') { ctx.strokeStyle = GOOD; p([[4, 9.5], [7.6, 13], [14, 5.2]]); }
  if (kind === 'to') { ctx.strokeStyle = '#f0c75e'; p([[3.5, 9], [14, 9]]); p([[9.5, 4.5], [14, 9], [9.5, 13.5]]); }
  if (kind === 'from') { ctx.strokeStyle = '#f0c75e'; p([[14.5, 9], [4, 9]]); p([[8.5, 4.5], [4, 9], [8.5, 13.5]]); }
  if (kind === 'broke') { ctx.strokeStyle = BAD; p([[4.5, 4.5], [13.5, 13.5]]); p([[13.5, 4.5], [4.5, 13.5]]); }
}

function drawPacts(ctx: SKRSContext2D, title: string, c: Extract<NewsCard, { kind: 'pacts' }>): number {
  let y = heading(ctx, title);
  c.lines.forEach((l, i) => { y = paragraph(ctx, l.text, y, i ? 15 : 18, 2, i === 0, l.bad ? BAD : INK) + 3; });
  const n = c.seats.length;
  font(ctx, 14);
  const label = Math.min(110, Math.max(...c.seats.map((s) => ctx.measureText(s.label).width)) + 16);
  const s = Math.min(32, (W - 2 * M - label) / n), x0 = M + label;
  // Column names stand on end over their columns.
  const px = Math.min(14, s - 7);
  font(ctx, px);
  const names = c.seats.map((seat) => fit(ctx, seat.label, 80));
  y += 12 + Math.max(...names.map((t) => ctx.measureText(t).width));
  names.forEach((t, i) => {
    ctx.save();
    ctx.translate(x0 + i * s + s / 2, y - 8);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = INK;
    ctx.fillText(t, 0, px * 0.36);
    ctx.restore();
    ctx.fillStyle = color(c.seats[i].army);
    ctx.fillRect(x0 + i * s + 2, y - 4, s - 4, 3);
  });
  const fresh = new Set(c.fresh.map(([i, j]) => i * 16 + j));
  c.seats.forEach((seat, i) => {
    const ry = y + i * s;
    font(ctx, Math.min(14, s - 7));
    ctx.fillStyle = color(seat.army);
    ctx.fillRect(M, ry + 3, 4, s - 6);
    ctx.fillStyle = INK;
    ctx.fillText(fit(ctx, seat.label, label - 14), M + 9, ry + s / 2 + 5);
    c.cells[i].forEach((cell, j) => {
      const cx = x0 + j * s, isNew = fresh.has(i * 16 + j);
      ctx.fillStyle = cell === 'self' ? GRID : isNew ? '#4a5136' : cell ? TRACK : '#181b14';
      ctx.fillRect(cx + 1, ry + 1, s - 2, s - 2);
      if (isNew) { ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.strokeRect(cx + 1.75, ry + 1.75, s - 3.5, s - 3.5); }
      mark(ctx, cell, cx + s * 0.12, ry + s * 0.12, s * 0.76);
    });
  });
  y += n * s + 20;
  // The key, only for the marks on this picture.
  const flat = c.cells.flat();
  const key: Array<[Cell | 'new', string]> = [];
  if (flat.includes('both')) key.push(['both', 'Both promised']);
  if (flat.includes('to')) key.push(['to', 'One-way promise']);
  if (flat.includes('broke')) key.push(['broke', 'Broken']);
  if (c.fresh.length) key.push(['new', 'Changed']);
  let x = M;
  font(ctx, 13);
  for (const [k, text] of key) {
    const w = 19 + ctx.measureText(text).width;
    if (x > M && x + w > W - M) { x = M; y += 20; }
    if (k === 'new') { ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.strokeRect(x + 1, y - 11, 12, 12); } else mark(ctx, k, x - 1, y - 12, 16);
    ctx.fillStyle = INK_MUTED;
    ctx.fillText(text, x + 19, y);
    x += w + 14;
  }
  return y + 14;
}

function drawVote(ctx: SKRSContext2D, title: string, c: Extract<NewsCard, { kind: 'vote' }>): number {
  let y = heading(ctx, title, c.tag, c.bad);
  y = paragraph(ctx, c.headline, y, 21, 3, true, INK) + 2;
  if (c.text) y = paragraph(ctx, c.text, y, 15, 4, false, INK) + 2;
  if (c.quote) y = paragraph(ctx, `“${c.quote}”`, y + 4, 15, 4, false, INK_MUTED) + 2;
  if (c.yesShare == null) return y + 14;
  const bar = W - 2 * M, yesW = (bar * c.yesShare) / 100, H = 26;
  y += 26;
  font(ctx, 18, true);
  const yes = `${percent(c.yesShare)} yes`, no = `${percent(100 - Math.round(c.yesShare))} no`;
  ctx.fillStyle = INK;
  ctx.fillText(yes, M, y);
  if (c.yesShare < 100) { ctx.textAlign = 'right'; ctx.fillText(no, W - M, y); ctx.textAlign = 'left'; }
  const at = M + ctx.measureText(yes).width + 8;
  font(ctx, 13);
  ctx.fillStyle = INK_MUTED;
  ctx.fillText(c.basis, at, y);
  y += 9;
  // Each voter's part in its army's color, yes from the left and no from the right, with a gap between.
  ctx.fillStyle = TRACK;
  ctx.fillRect(M, y, bar, H);
  const parts = (list: Array<Seat & { share: number }>, from: number, dir: 1 | -1) => {
    let x = from;
    for (const v of list) {
      const w = (bar * v.share) / 100;
      ctx.fillStyle = color(v.army);
      ctx.fillRect(dir > 0 ? x : x - w, y, Math.max(1, w - 2), H);
      x += dir * w;
    }
  };
  if (c.yes.length + c.no.length) { parts(c.yes, M, 1); parts(c.no, W - M, -1); } else { ctx.fillStyle = GOOD; ctx.fillRect(M, y, yesW, H); }
  if (c.yesShare > 0 && c.yesShare < 100) {
    ctx.fillStyle = SURFACE;
    ctx.fillRect(M + yesW - 3, y - 4, 5, H + 8);
  }
  y += H + 6;
  // Who voted what, two columns: yes on the left, no on the right.
  const row = (v: Seat & { share: number }, x: number, ry: number, width: number) => {
    ctx.fillStyle = color(v.army);
    ctx.fillRect(x, ry - 11, 11, 11);
    font(ctx, 15);
    const share = c.basis === 'one vote each' ? '' : percent(v.share);
    ctx.fillStyle = INK;
    const name = fit(ctx, v.label, width - 60);
    ctx.fillText(name, x + 17, ry);
    ctx.fillStyle = INK_MUTED;
    if (share) ctx.fillText(share, x + 23 + ctx.measureText(name).width, ry);
  };
  const half = (W - 2 * M) / 2, top = y;
  const two = c.no.length > 0;
  c.yes.forEach((v, i) => (two ? row(v, M, top + 20 + i * 22, half) : row(v, M + (i % 2) * half, top + 20 + Math.floor(i / 2) * 22, half)));
  c.no.forEach((v, i) => row(v, M + half + 40, top + 20 + i * 22, half - 40));
  const rows = two ? Math.max(c.yes.length, c.no.length) : Math.ceil(c.yes.length / 2);
  return top + rows * 22 + 18;
}

function drawPower(ctx: SKRSContext2D, title: string, c: Extract<NewsCard, { kind: 'power' }>): number {
  let y = heading(ctx, title, c.tag);
  y = paragraph(ctx, c.headline, y, 21, 3, true, INK) + 4;
  font(ctx, 13);
  ctx.fillStyle = INK_MUTED;
  y += 16;
  const moved = c.rows.some((r) => r.was != null);
  ctx.fillText(`Share of the vote${moved ? ', and before (line)' : ''}`, M, y);
  y += 6;
  font(ctx, 15);
  const label = Math.min(110, Math.max(...c.rows.map((r) => ctx.measureText(r.label).width)) + 10);
  const voteW = c.rows.some((r) => r.vote) ? 66 : 0;
  const x0 = M + label, barW = W - M - x0 - 46 - voteW, max = Math.max(...c.rows.map((r) => Math.max(r.share, r.was ?? 0)), 1);
  const step = c.rows.length > 8 ? 25 : 30;
  for (const r of c.rows) {
    const mid = y + step / 2, h = step - 10, w = Math.max(2, (barW * r.share) / max);
    font(ctx, 15);
    ctx.fillStyle = INK;
    ctx.fillText(fit(ctx, r.label, label - 8), M, mid + 5);
    ctx.fillStyle = color(r.army);
    ctx.fillRect(x0, mid - h / 2, w, h);
    if (r.was != null) { ctx.fillStyle = INK; ctx.fillRect(x0 + (barW * r.was) / max - 1, mid - h / 2 - 3, 2, h + 6); }
    font(ctx, 15, true);
    ctx.fillStyle = INK;
    ctx.fillText(percent(r.share), x0 + Math.max(w, r.was != null ? (barW * r.was) / max + 2 : 0) + 6, mid + 5);
    if (r.vote) {
      font(ctx, 14, r.vote !== 'none');
      ctx.textAlign = 'right';
      ctx.fillStyle = r.vote === 'yes' ? GOOD : r.vote === 'no' ? BAD : INK_MUTED;
      ctx.fillText(r.vote === 'none' ? 'not yet' : r.vote, W - M, mid + 5);
      ctx.textAlign = 'left';
    }
    y += step;
  }
  return y + 14;
}

export function buildNewsCardPng(title: string, card: NewsCard): Buffer {
  const t = clean(title, 120);
  return sheet((ctx) => (card.kind === 'pacts' ? drawPacts(ctx, t, card) : card.kind === 'vote' ? drawVote(ctx, t, card) : drawPower(ctx, t, card)));
}
