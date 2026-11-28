/**
 * /recap of any game (2026-11-28): the arguments, and the daily cap on games the reel service has
 * to pull from AWBW first. Pure, so it's testable without the bot's Firestore and chat backends.
 */

/** An AWBW game id from a game link (game.php?games_id=…), a Com Tower dashboard link (/game/…),
 *  or the bare id. The parser /game, /stats, /turntime and /recap share. */
export function extractGameIdFromArg(arg?: string): string | null {
  if (!arg) return null;
  const urlMatch = arg.match(/games_id=(\d+)/);
  if (urlMatch) return urlMatch[1];
  const ctMatch = arg.match(/\/game\/(\d+)/);
  if (ctMatch) return ctMatch[1];
  if (/^\d{5,8}$/.test(arg.trim())) return arg.trim();
  return null;
}

/** `/recap`, `/recap fresh`, `/recap <id or link>`, `/recap <id> fresh` (either order). gameId is
 *  undefined for the watched game; error is set when a word is neither. */
export function parseRecapArgs(args: string[]): { gameId?: string; fresh: boolean; error?: string } {
  let gameId: string | undefined;
  let fresh = false;
  for (const a of args) {
    if (a.toLowerCase() === 'fresh') {
      fresh = true;
      continue;
    }
    const id = extractGameIdFromArg(a);
    if (!id || gameId) return { fresh, error: a };
    gameId = id;
  }
  return { gameId, fresh };
}

/** New games (not in the reel service's archive) a chat may recap a day. Each one is a full pull of
 *  the game's turns from AWBW, which is volunteer-run. */
export const RECAP_NEW_GAMES_PER_DAY = 3;

/** A chat's recap quota: the UTC day and the new games it recapped that day. */
export type RecapQuota = { day: string; games: string[] };

/** Whether `gameId` may be recapped as a new game today, and the quota after it. A game already
 *  counted today is free (a retry, or /recap again later in the day). */
export function takeRecapQuota(
  q: RecapQuota | undefined,
  gameId: string,
  now = new Date(),
  cap = RECAP_NEW_GAMES_PER_DAY,
): { ok: boolean; quota: RecapQuota; used: number } {
  const day = now.toISOString().slice(0, 10);
  const games = q?.day === day ? [...q.games] : [];
  if (games.includes(gameId)) return { ok: true, quota: { day, games }, used: games.length };
  if (games.length >= cap) return { ok: false, quota: { day, games }, used: games.length };
  games.push(gameId);
  return { ok: true, quota: { day, games }, used: games.length };
}
