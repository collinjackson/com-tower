/**
 * /odds [game]: each side's chance to win, from the strategy service (the one STRATEGY_NOTE_URL
 * names). The service answers
 *   POST {base}/odds  {"gameId": number}  (Authorization: Bearer STRATEGY_NOTE_TOKEN)
 *   -> {"day": 9, "team": false, "sides": [{"players": [...], "chance": 0.62}, ...], "rough": false, "note"?: string}
 * The URL is STRATEGY_ODDS_URL if set, else STRATEGY_NOTE_URL with its trailing "/note" made "/odds".
 */
export type OddsSide = { players: string[]; chance: number };
export type Odds = { day?: number; team?: boolean; sides: OddsSide[]; rough?: boolean; note?: string };

export function oddsConfig(env: NodeJS.ProcessEnv = process.env): { url: string; token?: string } | null {
  const token = env.STRATEGY_NOTE_TOKEN?.trim() || undefined;
  const explicit = env.STRATEGY_ODDS_URL?.trim();
  if (explicit) return { url: explicit, token };
  const note = env.STRATEGY_NOTE_URL?.trim();
  if (!note || !/\/note\/?$/.test(note)) return null;
  return { url: note.replace(/\/note\/?$/, '/odds'), token };
}

export async function fetchOdds(gameId: string | number, config = oddsConfig(), fetchImpl: typeof fetch = fetch, timeoutMs = 15000): Promise<Odds | null> {
  if (!config) return null;
  try {
    const res = await fetchImpl(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) },
      body: JSON.stringify({ gameId: Number(gameId) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn(`[odds] game ${gameId}: ${res.status}`);
      return null;
    }
    const d = (await res.json()) as Partial<Odds>;
    const sides = Array.isArray(d?.sides) ? d.sides.filter((s) => Array.isArray(s?.players) && typeof s.chance === 'number') : [];
    return sides.length ? { day: d.day, team: d.team, sides, rough: d.rough, note: d.note } : null;
  } catch (err) {
    console.warn(`[odds] game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** "FlakIntelligence's odds, day 9: Red Fire 62% · Blue Moon 38%". */
export function formatOdds(o: Odds): string {
  const sides = o.sides.map((s) => `${s.players.join(' & ')} ${Math.round(s.chance * 100)}%`).join(' · ');
  let text = `FlakIntelligence's odds${o.day ? `, day ${o.day}` : ''}: ${sides}`;
  if (o.rough) text += ' (rough: the model was trained on 1v1)';
  if (o.note?.trim()) text += `\n${o.note.trim()}`;
  return text;
}

export const ODDS_UNAVAILABLE = "Odds aren't available right now.";
