// /pings smart: each turn ping shows the most interesting update (interest.ts) instead of always the
// reel. This file gathers the picker's inputs (the stored turn samples, the odds) and draws the stat
// card; index.ts decides when to use it and sends the result.
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { Format, Pick as PickResult, PickMemory } from './interest.js';
import type { TurnStats } from './stats.js';

export type PingsMode = 'smart' | 'reel';

/** A chat's /pings setting: "reel" (every ping carries the turn's reel, the default) or "smart". */
export function pingsMode(gg: { pickMode?: string }): PingsMode {
  return gg.pickMode === 'smart' ? 'smart' : 'reel';
}

export function parsePingsArg(arg: string | undefined): PingsMode | 'bad' | undefined {
  const a = (arg || '').trim().toLowerCase();
  if (!a) return undefined;
  if (['smart', 'mix', 'interesting', 'auto'].includes(a)) return 'smart';
  if (['reel', 'reels', 'default', 'always'].includes(a)) return 'reel';
  return 'bad';
}

export function describePings(mode: PingsMode): string {
  return mode === 'smart'
    ? 'Turn pings: smart. Each ping shows what changed most: the turn\'s reel, the odds chart, a stat card, or text with a chart of the game so far. (/pings reel for a reel every time)'
    : 'Turn pings: a reel every time (with /fun on). (/pings smart to show whatever changed most: reel, odds chart or a stat card)';
}

/** The chat's memory for this game (a new game starts fresh). */
export type StoredMemory = PickMemory & { gameId?: string };
export function memoryFor(stored: StoredMemory | undefined, gameId: string): PickMemory {
  return stored && stored.gameId === gameId ? { recent: stored.recent ?? [], lastChart: stored.lastChart, facts: stored.facts ?? [],
      ...(stored.charts?.length ? { charts: stored.charts } : {}) }
    : { recent: [], facts: [] };
}
/** Firestore can't hold nested arrays: card facts are stored as joined strings. */
export function storeMemory(m: PickMemory, gameId: string): Record<string, unknown> {
  return { gameId, recent: m.recent, ...(m.lastChart ? { lastChart: m.lastChart } : {}), facts: m.facts.map((f) => f.join('|')),
    ...(m.charts?.length ? { charts: m.charts } : {}) };
}
export function loadMemory(raw: any, gameId: string): PickMemory {
  const m = memoryFor(raw, gameId);
  return { ...m, facts: (m.facts as unknown[]).map((f) => (Array.isArray(f) ? f : String(f).split('|').filter(Boolean))) };
}

/** Every stored turn sample of a game (stats.ts recordTurnStats), oldest first. */
export async function loadSamples(gameId: string, db: Pick<Firestore, 'collection'> = getFirestore()): Promise<TurnStats[]> {
  try {
    const snap = await db.collection('games').doc(gameId).collection('turnStats').get();
    return snap.docs.sort((a, b) => a.id.localeCompare(b.id)).map((d) => d.data() as TurnStats);
  } catch (err) {
    console.warn(`[smart] turn samples for ${gameId} not read`, err);
    return [];
  }
}

const mover = (s: TurnStats) => s.players[s.turnPlayerId ?? '']?.username?.toLowerCase();

/** The sample at the start of `player`'s turn on `day`. */
export function sampleAt(samples: TurnStats[], day: number | null | undefined, player: string | null | undefined): TurnStats | undefined {
  if (day == null || !player) return undefined;
  return samples.find((s) => s.day === day && mover(s) === player.toLowerCase());
}

/** The sample one round before `now` (the same player's previous turn start). */
export function roundBefore(samples: TurnStats[], now: TurnStats): TurnStats | undefined {
  return [...samples].reverse().find((s) => s.turnPlayerId === now.turnPlayerId && s.day < now.day);
}

/** One log line with every candidate's score, for watching the picks. */
export function describePick(p: PickResult): string {
  return p.candidates.map((c) => `${c.format}=${Math.round(c.score)}${c.format === p.format ? '*' : ''}`).join(' ')
    + ` (${p.candidates.find((c) => c.format === p.format)?.why})`;
}

/** The stat card as a PNG from the dashboard (/api/card/stat beside NOTIFY_RENDER_URL), or null. */
export async function statCardPng(card: NonNullable<PickResult['card']>, title: string, renderUrl: string | undefined,
  fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (!renderUrl) return null;
  try {
    const bypass = process.env.RENDER_BYPASS_TOKEN;
    const res = await fetchImpl(new URL('/api/card/stat', renderUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        ...(bypass ? { 'x-vercel-protection-bypass': bypass, cookie: `x-vercel-protection-bypass=${bypass}` } : {}) },
      body: JSON.stringify({ title, metric: card.metric, facts: card.facts.map((f) => ({ text: f.text, army: f.army })),
        sides: card.sides.map((s) => ({ label: s.label, army: s.army, value: s.value })) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.warn(`[smart] stat card failed: ${res.status}`);
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.warn('[smart] stat card failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Formats this worker can send now (the board still needs a renderer it doesn't have yet). */
export const SMART_FORMATS: Format[] = ['reel', 'odds', 'card', 'news', 'text'];
