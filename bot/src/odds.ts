/**
 * /odds [game]: each side's chance to win, from the strategy service (the one STRATEGY_NOTE_URL
 * names). The service answers
 *   POST {base}/odds  {"gameId": number}  (Authorization: Bearer STRATEGY_NOTE_TOKEN)
 *   -> {"day": 9, "team": false, "sides": [{"players": [...], "chance": 0.62}, ...], "rough": false, "note"?: string}
 * The URL is STRATEGY_ODDS_URL if set, else STRATEGY_NOTE_URL with its trailing "/note" made "/odds".
 */
/** armies: each player's army code, in the order of players (team games give each player one). */
export type OddsSide = { players: string[]; chance: number; army?: string; armies?: (string | null)[] };
export type OddsPoint = { day: number; chances: number[] };
export type Odds = { day?: number; team?: boolean; sides: OddsSide[]; rough?: boolean; note?: string; history?: OddsPoint[] };

export function oddsConfig(env: NodeJS.ProcessEnv = process.env): { url: string; token?: string } | null {
  const token = env.STRATEGY_NOTE_TOKEN?.trim() || undefined;
  const explicit = env.STRATEGY_ODDS_URL?.trim();
  if (explicit) return { url: explicit, token };
  const note = env.STRATEGY_NOTE_URL?.trim();
  if (!note || !/\/note\/?$/.test(note)) return null;
  return { url: note.replace(/\/note\/?$/, '/odds'), token };
}

export async function fetchOdds(gameId: string | number, config = oddsConfig(), fetchImpl: typeof fetch = fetch, timeoutMs = 20000, history = false): Promise<Odds | null> {
  if (!config) return null;
  try {
    const res = await fetchImpl(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) },
      body: JSON.stringify(history ? { gameId: Number(gameId), history: true } : { gameId: Number(gameId) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn(`[odds] game ${gameId}: ${res.status}`);
      return null;
    }
    const d = (await res.json()) as Partial<Odds>;
    const sides = Array.isArray(d?.sides) ? d.sides.filter((s) => Array.isArray(s?.players) && typeof s.chance === 'number') : [];
    const hist = Array.isArray(d.history)
      ? d.history.filter((p) => Number.isFinite(Number(p?.day)) && Array.isArray(p?.chances) && p.chances.length === sides.length)
      : undefined;
    return sides.length ? { day: d.day, team: d.team, sides, rough: d.rough, note: d.note, ...(hist ? { history: hist } : {}) } : null;
  } catch (err) {
    console.warn(`[odds] game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** A side's names for the chart, one per line in each player's army colour; a repeated name is
 *  listed once with a count ("FlakBot ×6") in its colour if all its copies share one, else the side's. */
export function chartNames(s: OddsSide): Array<{ text: string; army?: string }> {
  const by = new Map<string, Set<string>>();
  s.players.forEach((p, i) => {
    const set = by.get(p) ?? new Set<string>();
    set.add(s.armies?.[i] || s.army || '');
    by.set(p, set);
  });
  return [...by].map(([p, armies]) => {
    const n = s.players.filter((q) => q === p).length;
    const army = armies.size === 1 ? [...armies][0] || undefined : s.army;
    return { text: n > 1 ? `${p} ×${n}` : p, ...(army ? { army } : {}) };
  });
}

/** Repeated names once, with a count: "FlakBot ×6". */
export function sideNames(players: string[]): string {
  const counts = new Map<string, number>();
  for (const p of players) counts.set(p, (counts.get(p) ?? 0) + 1);
  return [...counts].map(([p, n]) => (n > 1 ? `${p} ×${n}` : p)).join(' & ');
}

/** "Com Tower's odds for Spring Cup, day 9: Red Fire 62% · Blue Moon 38%" (the game named, so a
 *  forwarded reply reads on its own). No caveats: the service's rough flag and note are left out
 *  (2026-12-05: "everything is rough"). */
export function formatOdds(o: Odds, game?: string): string {
  const sides = o.sides.map((s) => `${sideNames(s.players)} ${Math.round(s.chance * 100)}%`).join(' · ');
  return `Com Tower's odds${game ? ` for ${game}` : ''}${o.day ? `, day ${o.day}` : ''}: ${sides}`;
}

export const ODDS_UNAVAILABLE = "Odds aren't available right now.";

/** The odds over the game as a chart (the dashboard's /api/chart/odds, beside NOTIFY_RENDER_URL),
 *  when there are at least two points: today's odds end the history. A PNG, or null. */
export async function oddsChart(o: Odds, gameId: string | number, gameName: string | undefined, renderUrl: string | undefined,
  fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (!renderUrl || !o.history) return null;
  const now = { day: o.day ?? o.history[o.history.length - 1]?.day ?? 0, chances: o.sides.map((s) => s.chance) };
  const last = o.history[o.history.length - 1];
  const points = last && last.day === now.day && last.chances.every((c, i) => Math.abs(c - now.chances[i]) < 1e-9) ? o.history : [...o.history, now];
  if (points.length < 2) return null;
  const days = points.map((p) => p.day);
  try {
    const bypass = process.env.RENDER_BYPASS_TOKEN;
    const res = await fetchImpl(new URL('/api/chart/odds', renderUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        ...(bypass ? { 'x-vercel-protection-bypass': bypass, cookie: `x-vercel-protection-bypass=${bypass}` } : {}) },
      body: JSON.stringify({
        title: `Com Tower's odds — ${gameName || `game ${gameId}`}`,
        subtitle: `Day ${Math.min(...days)}–${Math.max(...days)} · ${o.team ? 'one point a day' : 'each recorded turn'}`,
        sides: o.sides.map((s) => ({ label: sideNames(s.players), army: s.army, names: chartNames(s) })),
        points,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.warn(`[odds] chart failed: ${res.status}`);
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.warn('[odds] chart failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
