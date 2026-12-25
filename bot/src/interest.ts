/**
 * What a turn ping shows: the most interesting update since the chat's last ping, or nothing.
 *
 * Today a ping with /fun on always carries the turn's reel. Collin (2026-12-12): "have the reel
 * judge score updates on interestingness instead of consistently doing reels; it could sometimes
 * show something else that changed", and the odds chart is "more interesting than some of the
 * reels already when it's capture phase". So each ping scores its candidates and attaches the best:
 *
 *   reel   the turn's highlight reel, scored by the reel service's own highlight score (`reel.top`)
 *   odds   the odds chart, when the odds moved since the last chart this chat saw, the lead
 *          changed, or the capture phase is a close race
 *   card   a small stat card for one to three things that changed (a lead change in army, units,
 *          income or properties, an income swing, a property milestone, a capture on an HQ, a CO
 *          power ready, a player out)
 *   board  a still of the board (many builds, or no picture of the board for a while)
 *   text   none of the above clears TEXT_FLOOR: the ping's usual text only
 *
 * Every score is on one 0-100 scale and every knob is in WEIGHTS, documented where it is used, so
 * what counts as "interesting" can be tuned in one place (or per chat, by passing other weights).
 * Pure and deterministic: no network, no model. The caller gathers the inputs (its own turn
 * samples from stats.ts, the odds service, the reel service's score) and keeps `PickMemory` per
 * chat and game between pings.
 */
import type { PlayerStats, TurnStats } from './stats.js';

export type Format = 'reel' | 'odds' | 'card' | 'board' | 'news' | 'text';

export const WEIGHTS = {
  /** Below this, a ping goes out as text only (a reel of captures alone scores about 22, so a run
   *  of them gives way to text now and then through the variety penalty). */
  textFloor: 15,
  reel: {
    /** The reel's highlight score (its best moment, in army-value-like units: a finished capture is
     *  about 4000, a CO power somewhat more, a kill or a big hit roughly what was destroyed, an HQ
     *  about to fall 30000 or more) maps to 0-100 on a log scale: log2(1 + top/unit) / log2(1 + full/unit). */
    unit: 2000,
    full: 40000,
    /** A quiet turn (no moment above 4000 and no kill: captures and builds only) is worth this share. */
    quietFactor: 0.6,
    quietTop: 4001,
  },
  odds: {
    /** Points of interest per percentage point the odds moved since the last chart this chat saw
     *  (the largest move of any side). */
    perPoint: 2.5,
    /** A move smaller than this, with no lead change, is the same chart again: score 0. */
    minDelta: 4,
    /** The side ahead is not the one that was ahead on the last chart (both by at least `leadMargin`). */
    leadChange: 35,
    leadMargin: 6,
    /** The capture phase (see capturePhase) with the top two sides within `raceGap` points: the
     *  chart is the story while armies are still small (Collin, 2026-12-12). */
    captureRace: 18,
    raceGap: 20,
    /** No chart yet in this game: the first one is worth a little extra (from day firstFromDay). */
    first: 10,
    firstFromDay: 3,
    /** A chart needs at least this many points to draw. */
    minPoints: 2,
    /** A chart sent in the last `cooldown` pings halves this one, unless the lead changed. */
    cooldown: 2,
    recentFactor: 0.5,
  },
  card: {
    /** Each fact's base score; see statFacts for what each one means. */
    elimination: 90,
    hqCapture: { oneTurn: 85, twoTurns: 70, later: 50 },
    armyLeadChange: 45,
    /** A lead change counts only when the new leader is ahead by at least this share of the top
     *  two's total (army 69.5k to 65k is 3.4%: not yet). */
    leadMinShare: 0.04,
    /** Army facts wait until the armies on the board total this much (day 1's few Infantry swing wildly). */
    armyMinTotal: 20000,
    /** Army share (the leader's unit value over everyone's) moved by at least this many points
     *  without a lead change: perArmyPoint per point. */
    armySwingMin: 8,
    perArmyPoint: 2.5,
    unitLeadChange: 28,
    incomeLeadChange: 35,
    propertyLeadChange: 35,
    /** A side's income moved by at least this much more than the other sides' did (on average),
     *  and by incomeSwingShare of itself: in the capture phase everyone's income grows each round,
     *  which isn't news. incomeSwingBase + perIncomeK per 1000 of the difference. */
    incomeSwingMin: 3000,
    incomeSwingShare: 0.15,
    incomeSwingBase: 12,
    perIncomeK: 4,
    /** Every neutral property taken (the capture phase is over). */
    capturePhaseOver: 40,
    /** A side holds more than half the map's properties for the first time. */
    majority: 45,
    powerReady: 26,
    superReady: 34,
    /** Each extra fact on the card (up to two more, scoring at least extraMin) adds this. */
    extraFact: 6,
    extraMin: 20,
    /** A fact with the same key shown in the last `cooldown` pings is worth `repeatFactor` of itself. */
    cooldown: 6,
    repeatFactor: 0.15,
  },
  board: {
    base: 10,
    /** Per unit built since the last ping (all sides). */
    perBuild: 1.5,
    maxBuild: 18,
    /** No reel or board picture in the last `staleAfter` pings. */
    staleAfter: 4,
    stale: 12,
  },
  /** Council and alliance news (news.ts), in a game that has any. A quiet reel scores about 22 at most
   *  and a real battle 35 or more: a betrayal or a passed law beats the first, never the second. The
   *  rest only takes the place of a text ping. */
  news: { betrayal: 34, break: 31, passed: 32, vote: 19, power: 18, pacts: 16 },
  variety: {
    /** Taken off a format for each ping in a row it was just sent (up to three). */
    repeat: 8,
    /** A candidate at or above this is clearly the best: no variety penalty. */
    clearlyBest: 70,
  },
  /** The capture phase: at least this share of the map's properties is still neutral, or the day is
   *  at most `days` (when the caller doesn't know the neutral count). */
  capturePhase: { neutralShare: 0.15, days: 5 },
};

export type Weights = typeof WEIGHTS;

/** The board facts a turn sample doesn't carry (the caller reads them off the same game page). */
export type BoardFacts = {
  /** Properties nobody owns, and all properties on the map. */
  neutral?: number;
  total?: number;
  /** An HQ being captured: its owner, who is capturing, the capture points left (of 20) and the
   *  capturing unit's HP (display HP, 1-10). */
  hqCaptures?: Array<{ owner: string; by: string; left: number; hp: number }>;
  /** Fog: no board picture, and no army or unit-count facts (a spectator's page hides units). */
  fog?: boolean;
};

export type PickInput = {
  /** The sample at this ping (every player's standing as the player to move starts). */
  now: TurnStats;
  /** The sample at the chat's last ping (a combined ping spans every turn since). None on the first ping. */
  last?: TurnStats;
  /** The sample one round ago (the player to move's previous turn start). Lead and swing facts compare
   *  against the older of this and `last`: each side builds on its own turn, so from one turn to the
   *  next the army lead see-saws without anything having happened. */
  round?: TurnStats;
  board?: BoardFacts;
  /** Win chance per side key (see sides), now, and how many points the chart would draw. Pass a
   *  round's mean (one turn per live seat): the odds rise and fall with whose turn it is. */
  odds?: { chances: Record<string, number>; points: number } | null;
  /** The reel service's score for the turns this ping covers (the best of them). null: no reel to show. */
  reel?: { top: number; kill?: boolean } | null;
  /** The best council or alliance news this chat hasn't seen (news.ts). */
  news?: keyof typeof WEIGHTS.news | null;
  /** Units built since the last ping, all sides (from the turns' actions or the unit count). */
  builds?: number;
  /** The formats the caller can send (default all): the others score 0. */
  formats?: Format[];
};

export type PickMemory = {
  /** Formats sent, newest last (the last 8). */
  recent: Format[];
  /** The chances on the last chart this chat saw, by side key. */
  lastChart?: Record<string, number>;
  /** Card fact keys shown, one entry per ping (empty for pings without a card), newest last. */
  facts: string[][];
  /** The stats charted on this chat's latest text pings (at most 2), newest last. */
  charts?: string[];
};

export const emptyMemory = (): PickMemory => ({ recent: [], facts: [] });

export type Fact = { key: string; score: number; text: string; side?: string; army?: string };
export type Side = { key: string; label: string; army?: string; players: string[] };
export type Candidate = { format: Format; raw: number; score: number; why: string };
export type Pick = {
  format: Format;
  candidates: Candidate[];
  /** For a card: its facts, best first (at most three), and the sides for its comparison bar. */
  card?: { facts: Fact[]; sides: Array<Side & { value: number }>; metric: string };
};

// ---- sides --------------------------------------------------------------------------------------

/** The game's sides: teams in a team game, else each player. Keys are the team letter or player id. */
export function sides(s: TurnStats): Side[] {
  const ps = Object.entries(s.players).sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0));
  const teamGame = new Set(ps.map(([, p]) => p.team).filter(Boolean)).size < ps.filter(([, p]) => p.team).length;
  const by = new Map<string, Side>();
  for (const [pid, p] of ps) {
    const key = teamGame && p.team ? p.team : pid;
    const side = by.get(key) ?? { key, label: '', army: p.countryCode, players: [] };
    side.players.push(p.username);
    by.set(key, side);
  }
  // A big team goes by its first player ("ann's team"); two names, or one name repeated, in full.
  for (const side of by.values()) side.label = new Set(side.players).size <= 2 ? names(side.players) : `${side.players[0]}'s team`;
  return [...by.values()];
}

/** "a & b ×3": repeated names once with a count. */
export function names(players: string[]): string {
  const n = new Map<string, number>();
  for (const p of players) n.set(p, (n.get(p) ?? 0) + 1);
  return [...n].map(([p, k]) => (k > 1 ? `${p} ×${k}` : p)).join(' & ');
}

type Totals = { unitValue: number; unitCount: number; income: number; properties: number; funds: number; alive: boolean };

function totals(s: TurnStats, side: Side, sideOf: (pid: string, p: PlayerStats) => string): Totals {
  const t: Totals = { unitValue: 0, unitCount: 0, income: 0, properties: 0, funds: 0, alive: false };
  for (const [pid, p] of Object.entries(s.players)) {
    if (sideOf(pid, p) !== side.key) continue;
    t.unitValue += p.unitValue || 0;
    t.unitCount += p.unitCount || 0;
    t.income += p.income || 0;
    t.properties += p.properties || 0;
    t.funds += p.funds || 0;
    t.alive ||= !p.eliminated;
  }
  return t;
}

function sideKeyFn(s: TurnStats, ss: Side[]) {
  const teamGame = ss.some((x) => x.players.length > 1) || ss.some((x) => !(x.key in s.players));
  return (pid: string, p: PlayerStats) => (teamGame && p.team ? p.team : pid);
}

/** The key of the side ahead on `metric`, or undefined when the top two are tied. */
function leader(t: Map<string, Totals>, metric: keyof Totals): string | undefined {
  const rows = [...t].filter(([, v]) => v.alive).sort(([, a], [, b]) => Number(b[metric]) - Number(a[metric]));
  if (rows.length < 2 || Number(rows[0][1][metric]) === Number(rows[1][1][metric])) return undefined;
  return rows[0][0];
}

/** The earlier of two samples (by day, then the mover's seat order). */
export function older(a: TurnStats, b?: TurnStats): TurnStats {
  if (!b) return a;
  const pos = (s: TurnStats) => s.day * 100 + (s.players[s.turnPlayerId ?? '']?.order ?? 0);
  return pos(b) < pos(a) ? b : a;
}

export function capturePhase(day: number, board: BoardFacts | undefined, w: Weights = WEIGHTS): boolean {
  if (board?.neutral != null && board.total) return board.neutral / board.total >= w.capturePhase.neutralShare;
  return day <= w.capturePhase.days;
}

// ---- candidates ---------------------------------------------------------------------------------

export function reelScore(reel: PickInput['reel'], w: Weights = WEIGHTS): number {
  if (!reel) return 0;
  const top = Math.max(0, reel.top);
  const s = (100 * Math.log2(1 + top / w.reel.unit)) / Math.log2(1 + w.reel.full / w.reel.unit);
  const quiet = top < w.reel.quietTop && !reel.kill;
  return Math.min(100, quiet ? s * w.reel.quietFactor : s);
}

export function oddsScore(input: PickInput, mem: PickMemory, w: Weights = WEIGHTS): { score: number; why: string } {
  const o = input.odds;
  if (!o || o.points < w.odds.minPoints) return { score: 0, why: 'no chart' };
  const keys = Object.keys(o.chances);
  const base = mem.lastChart ?? Object.fromEntries(keys.map((k) => [k, 1 / keys.length]));
  const delta = Math.max(...keys.map((k) => Math.abs((o.chances[k] ?? 0) - (base[k] ?? 0)))) * 100;
  const top = (c: Record<string, number>) => {
    const r = keys.map((k) => [k, c[k] ?? 0] as const).sort((a, b) => b[1] - a[1]);
    return (r[0][1] - (r[1]?.[1] ?? 0)) * 100 >= w.odds.leadMargin ? r[0][0] : undefined;
  };
  const flip = !!mem.lastChart && !!top(o.chances) && !!top(base) && top(o.chances) !== top(base);
  if (delta < w.odds.minDelta && !flip) return { score: 0, why: `moved ${delta.toFixed(1)} pts since the last chart` };
  const sorted = keys.map((k) => o.chances[k] ?? 0).sort((a, b) => b - a);
  const race = capturePhase(input.now.day, input.board, w) && (sorted[0] - (sorted[1] ?? 0)) * 100 <= w.odds.raceGap;
  const first = !mem.lastChart && input.now.day >= w.odds.firstFromDay;
  const recent = mem.recent.slice(-w.odds.cooldown).includes('odds') && !flip;
  const score = (w.odds.perPoint * delta + (flip ? w.odds.leadChange : 0) + (race ? w.odds.captureRace : 0) + (first ? w.odds.first : 0))
    * (recent ? w.odds.recentFactor : 1);
  const why = [`moved ${delta.toFixed(1)} pts`, flip && 'lead changed', race && 'capture-phase race', first && 'first chart',
    recent && 'a chart just went out'].filter(Boolean).join(', ');
  return { score: Math.min(100, score), why };
}

/** Everything worth a line on a stat card since the last ping, best first. Public text: player
 *  names only, nothing about how the odds or the reel are made. */
export function statFacts(input: PickInput, w: Weights = WEIGHTS): Fact[] {
  const { now, last, board } = input;
  const c = w.card;
  const ss = sides(now);
  const sideOf = sideKeyFn(now, ss);
  const label = new Map(ss.map((s) => [s.key, s]));
  const facts: Fact[] = [];
  const add = (key: string, score: number, text: string, side?: string) =>
    facts.push({ key, score, text, side, army: side ? label.get(side)?.army : undefined });

  for (const h of board?.hqCaptures ?? []) {
    const turns = Math.max(1, Math.ceil(h.left / Math.max(1, h.hp)));
    const score = turns <= 1 ? c.hqCapture.oneTurn : turns === 2 ? c.hqCapture.twoTurns : c.hqCapture.later;
    add(`hq:${h.owner}`, score, turns <= 1 ? `${h.by} can take ${h.owner}'s HQ next turn` : `${h.by} is ${turns} turns from taking ${h.owner}'s HQ`);
  }
  if (!last) return facts.sort((a, b) => b.score - a.score);

  for (const [pid, p] of Object.entries(now.players)) {
    const before = last.players[pid];
    if (p.eliminated && before && !before.eliminated) add(`out:${pid}`, c.elimination, `${p.username} is out`, sideOf(pid, p));
    // Power ready: the meter reached a threshold since the last ping (and the power isn't spent).
    if (before && p.coPower != null && before.coPower != null) {
      const sup = p.coMaxSpower && p.coPower >= p.coMaxSpower && before.coPower < p.coMaxSpower;
      const cop = p.coMaxPower && p.coPower >= p.coMaxPower && before.coPower < p.coMaxPower;
      if (sup) add(`super:${pid}`, c.superReady, `${p.username}'s ${p.coName ?? 'CO'} has the super power ready`, sideOf(pid, p));
      else if (cop) add(`power:${pid}`, c.powerReady, `${p.username}'s ${p.coName ?? 'CO'} has a power ready`, sideOf(pid, p));
    }
  }

  const base = older(last, input.round);
  const tNow = new Map(ss.map((s) => [s.key, totals(now, s, sideOf)]));
  const tLast = new Map(ss.map((s) => [s.key, totals(base, s, sideOf)]));
  const leadFact = (metric: keyof Totals, score: number, noun: string, fmt: (v: number) => string) => {
    const a = leader(tNow, metric), b = leader(tLast, metric);
    if (a && b && a !== b) {
      const v = Number(tNow.get(a)![metric]), u = Math.max(...[...tNow].filter(([k]) => k !== a).map(([, t]) => Number(t[metric])));
      if (v - u < c.leadMinShare * (v + u)) return;
      add(`lead:${String(metric)}:${a}`, score, `${label.get(a)!.label} took the lead in ${noun}: ${fmt(v)} to ${fmt(u)}`, a);
    }
  };
  const k = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));
  // Fog hides units from a spectator's page, so army and unit counts there are only what can be seen.
  const fog = !!board?.fog;
  const armies = [...tNow.values()].reduce((a, v) => a + v.unitValue, 0) >= c.armyMinTotal;
  if (!fog && armies) leadFact('unitValue', c.armyLeadChange, 'army value', k);
  if (!fog && armies) leadFact('unitCount', c.unitLeadChange, 'units', String);
  leadFact('income', c.incomeLeadChange, 'income', k);
  leadFact('properties', c.propertyLeadChange, 'properties', String);

  // Army share swing without a lead change.
  const share = (t: Map<string, Totals>, key: string) => {
    const all = [...t.values()].reduce((a, v) => a + v.unitValue, 0);
    return all > 0 ? (t.get(key)!.unitValue / all) * 100 : 0;
  };
  const lead = leader(tNow, 'unitValue');
  if (!fog && armies && lead && lead === leader(tLast, 'unitValue')) {
    const d = share(tNow, lead) - share(tLast, lead);
    if (Math.abs(d) >= c.armySwingMin) {
      add(`armyswing:${lead}`, Math.min(80, c.perArmyPoint * Math.abs(d) + 10),
        `${label.get(lead)!.label}'s share of the armies on the board ${d > 0 ? 'grew' : 'fell'} to ${Math.round(share(tNow, lead))}%`, lead);
    }
  }
  const gain = new Map(ss.map((s) => [s.key, tNow.get(s.key)!.income - tLast.get(s.key)!.income]));
  for (const s of ss) {
    const d = gain.get(s.key)!;
    const others = ss.filter((o) => o.key !== s.key && tNow.get(o.key)!.alive);
    const rel = d - (others.length ? others.reduce((a, o) => a + gain.get(o.key)!, 0) / others.length : 0);
    if (Math.abs(d) >= c.incomeSwingMin && Math.abs(rel) >= c.incomeSwingMin && Math.sign(rel) === Math.sign(d) && Math.abs(d) >= c.incomeSwingShare * Math.max(1, tLast.get(s.key)!.income)) {
      add(`income:${s.key}:${Math.sign(d)}`, c.incomeSwingBase + (c.perIncomeK * Math.abs(rel)) / 1000,
        `${s.label} ${d > 0 ? 'gained' : 'lost'} ${k(Math.abs(d))} income (now ${k(tNow.get(s.key)!.income)} a day)`, s.key);
    }
  }
  if (board?.total) {
    const owned = (t: Map<string, Totals>) => [...t].map(([key, v]) => [key, v.properties] as const);
    const wasNeutral = board.total - [...tLast.values()].reduce((a, v) => a + v.properties, 0);
    if (board.neutral === 0 && wasNeutral > 0) add('captures-done', c.capturePhaseOver, 'Every neutral property has been taken');
    for (const [key, n] of owned(tNow)) {
      const before = tLast.get(key)!.properties;
      if (n > board.total / 2 && before <= board.total / 2) {
        add(`majority:${key}`, c.majority, `${label.get(key)!.label} holds more than half the map: ${n} of ${board.total} properties`, key);
      }
    }
  }
  return facts.sort((a, b) => b.score - a.score);
}

export function cardFor(input: PickInput, mem: PickMemory, w: Weights = WEIGHTS): { score: number; why: string; card?: Pick['card'] } {
  const recent = new Set(mem.facts.slice(-w.card.cooldown).flat());
  const facts = statFacts(input, w).map((f) => (recent.has(f.key) ? { ...f, score: f.score * w.card.repeatFactor } : f))
    .sort((a, b) => b.score - a.score);
  if (!facts.length) return { score: 0, why: 'nothing changed' };
  const shown = facts.slice(0, 3).filter((f, i) => i === 0 || f.score >= w.card.extraMin);
  const score = Math.min(100, shown[0].score + w.card.extraFact * (shown.length - 1));
  // The comparison bar: the metric of the best fact (army value unless it is about income or properties).
  const metric = /income/.test(shown[0].key) ? 'income' : /properties|majority|captures/.test(shown[0].key) ? 'properties'
    : /unitCount/.test(shown[0].key) ? 'unitCount' : 'unitValue';
  const ss = sides(input.now);
  const sideOf = sideKeyFn(input.now, ss);
  const bar = ss.filter((s) => totals(input.now, s, sideOf).alive)
    .map((s) => ({ ...s, value: totals(input.now, s, sideOf)[metric as keyof Totals] as number }));
  return { score, why: shown.map((f) => f.key).join(', '), card: { facts: shown, sides: bar, metric } };
}

export function boardScore(input: PickInput, mem: PickMemory, w: Weights = WEIGHTS): { score: number; why: string } {
  if (input.board?.fog) return { score: 0, why: 'fog' };
  const builds = Math.min(w.board.maxBuild, w.board.perBuild * (input.builds ?? 0));
  const lastPicture = [...mem.recent].reverse().findIndex((f) => f === 'reel' || f === 'board');
  const stale = lastPicture === -1 ? mem.recent.length >= w.board.staleAfter : lastPicture >= w.board.staleAfter;
  return { score: w.board.base + builds + (stale ? w.board.stale : 0), why: `${input.builds ?? 0} built${stale ? ', no board picture lately' : ''}` };
}

/** What oddsInput needs of the odds service's answer (odds.ts Odds). */
export type OddsLike = { day?: number; sides: Array<{ players: string[]; chance: number }>; history?: Array<{ day: number; chances: number[] }> };

/** The picker's odds input: each side's chance by its side key, as a mean over the last round of
 *  the odds history (the odds rise and fall with whose turn it is) plus now. */
export function oddsInput(o: OddsLike | null | undefined, now: TurnStats): PickInput['odds'] {
  if (!o || o.sides.length < 2) return null;
  const ss = sides(now);
  const keyOf = o.sides.map((side) => ss.find((s) => side.players.some((p) => s.players.includes(p)))?.key);
  if (keyOf.some((k) => !k)) return null;
  const seats = Object.values(now.players).filter((p) => !p.eliminated).length;
  const day = o.day ?? now.day;
  const recent = (o.history ?? []).filter((p) => p.day >= day - 1).slice(-(seats - 1));
  const rows = [...recent.map((p) => p.chances), o.sides.map((s) => s.chance)];
  const chances: Record<string, number> = {};
  keyOf.forEach((k, i) => { chances[k!] = rows.reduce((a, r) => a + (r[i] ?? 0), 0) / rows.length; });
  return { chances, points: (o.history?.length ?? 0) + 1 };
}

// ---- the pick -----------------------------------------------------------------------------------

/** Score every candidate and pick one. `mem` is not changed: call remember() with the result. */
export function pick(input: PickInput, mem: PickMemory = emptyMemory(), w: Weights = WEIGHTS): Pick {
  const odds = oddsScore(input, mem, w);
  const card = cardFor(input, mem, w);
  const board = boardScore(input, mem, w);
  const raw: Array<Omit<Candidate, 'score'>> = [
    { format: 'reel', raw: input.reel ? reelScore(input.reel, w) : 0, why: input.reel ? `top moment ${input.reel.top}${input.reel.kill ? ', a kill' : ''}` : 'no reel' },
    { format: 'odds', raw: odds.score, why: odds.why },
    { format: 'card', raw: card.score, why: card.why },
    { format: 'board', raw: board.score, why: board.why },
    { format: 'news', raw: input.news ? w.news[input.news] : 0, why: input.news ?? 'no news' },
    { format: 'text', raw: w.textFloor, why: 'the floor' },
  ];
  const run = (f: Format) => {
    let n = 0;
    for (let i = mem.recent.length - 1; i >= 0 && mem.recent[i] === f && n < 3; i--) n++;
    return n;
  };
  const allowed = (f: Format) => f === 'text' || !input.formats || input.formats.includes(f);
  const candidates = raw.map((c) => (allowed(c.format) ? c : { ...c, raw: 0, why: 'not available' })).map((c) => ({
    ...c,
    score: c.format === 'text' || c.format === 'news' || c.raw >= w.variety.clearlyBest ? c.raw : Math.max(0, c.raw - w.variety.repeat * run(c.format)),
  }));
  const best = candidates.reduce((a, b) => (b.score > a.score ? b : a));
  return { format: best.format, candidates, ...(best.format === 'card' ? { card: card.card } : {}) };
}

/** The chat's memory after sending `p`; `chart` is the stat charted when a text ping carried a chart.
 *  It stays a "text" ping to the picker, so the charts change nothing about later picks. A ping
 *  without a chart frees the oldest stat to be charted again. */
export function remember(mem: PickMemory, p: Pick, input: PickInput, chart?: string): PickMemory {
  const seen = mem.charts ?? [];
  const charts = chart ? [...seen, chart].slice(-2) : seen.slice(1);
  return {
    recent: [...mem.recent, p.format].slice(-8),
    lastChart: p.format === 'odds' && input.odds ? { ...input.odds.chances } : mem.lastChart,
    facts: [...mem.facts, p.format === 'card' && p.card ? p.card.facts.map((f) => f.key) : []].slice(-12),
    ...(charts.length ? { charts } : {}),
  };
}
