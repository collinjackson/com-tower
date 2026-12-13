/**
 * Each turn's board for the strategy service, so its odds can follow every seat's turn and not only
 * the turns someone asked /odds or got a note about. Whenever the worker reads a game page (a turn
 * change, the backstop poll, a reminder check) and the page shows a turn this worker hasn't sent yet,
 * it forwards that page:
 *   POST {base}/board  {"gameId": number, "html": string}  (Authorization: Bearer STRATEGY_NOTE_TOKEN)
 * The service saves the board and computes nothing. Forwarding the page we already have means AWBW
 * sees no extra request. The URL is STRATEGY_BOARD_URL if set, else STRATEGY_NOTE_URL with its
 * trailing "/note" made "/board"; neither set (or no token), nothing is sent.
 */
export function boardConfig(env: NodeJS.ProcessEnv = process.env): { url: string; token: string } | null {
  const token = env.STRATEGY_NOTE_TOKEN?.trim();
  if (!token) return null; // the service only takes boards with the token
  const explicit = env.STRATEGY_BOARD_URL?.trim();
  if (explicit) return { url: explicit, token };
  const note = env.STRATEGY_NOTE_URL?.trim();
  if (!note || !/\/note\/?$/.test(note)) return null;
  return { url: note.replace(/\/note\/?$/, '/board'), token };
}

/** The turn a game page shows: "day:playerId", or null when it has no live board. */
export function boardKey(html: string): string | null {
  const cur = html.match(/\bcurrentTurn\s*=\s*(\d+)/)?.[1];
  const day = html.match(/\bgameDay\s*=\s*(\d+)/)?.[1];
  if (!cur || !day || !/\bunitsInfo\s*=/.test(html)) return null;
  return `${day}:${cur}`;
}

/** Sends each game's page once per turn (in this process; the service also skips a turn it has). */
export class BoardSender {
  private sent = new Map<string, string>();
  private inFlight = new Set<string>();
  private config: { url: string; token: string } | null;
  private fetchImpl: typeof fetch;
  private timeoutMs: number;

  constructor(config = boardConfig(), fetchImpl: typeof fetch = fetch, timeoutMs = 20000) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** Fire and forget: never throws, never delays the caller's turn handling. */
  offer(gameId: string | number, html: string): void {
    void this.send(gameId, html);
  }

  /** Whether the page went to the service (false: off, already sent, not a live board, or failed). */
  async send(gameId: string | number, html: string): Promise<boolean> {
    if (!this.config) return false;
    const key = boardKey(html);
    const game = String(gameId);
    if (!key || this.sent.get(game) === key || this.inFlight.has(`${game}@${key}`)) return false;
    this.inFlight.add(`${game}@${key}`);
    try {
      const res = await this.fetchImpl(this.config.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.token}` },
        body: JSON.stringify({ gameId: Number(gameId), html }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        console.warn(`[board] game ${game} turn ${key}: ${res.status}`);
        return false;
      }
      this.sent.set(game, key);
      return true;
    } catch (err) {
      console.warn(`[board] game ${game} turn ${key}:`, err instanceof Error ? err.message : err);
      return false;
    } finally {
      this.inFlight.delete(`${game}@${key}`);
    }
  }
}
