/**
 * Optional highlight reel of the turn that just ended, from an external service (REEL_URL, with a
 * bearer token in REEL_TOKEN). When set, a "your turn" notification carries the reel as its image
 * (a GIF) in place of the usual chart. The service is anything that answers
 *   POST {url}  {"gameId": number, "day"?: number, "players"?: number, "recent"?: string[], "language"?: string,
 *                "languages"?: {[awbwName]: string}, "toMove"?: string, "fresh"?: true}
 *     ->  {"gif": base64, "contentType"?: string, "filename"?: string, "captions"?: string[]}
 * `recent` is the caption lines already shown in this game (the service avoids repeating them);
 * `captions` is the lines this reel shows, for the caller to remember. `languages` is every player's
 * /language and `toMove` the player to move (the commentator speaks theirs, each CO its own player's);
 * `language` alone is the player to move's, for services that write every line in one.
 * SELF_HOST.md ("Turn videos") documents the contract for anyone writing their own service.
 * An answer without a gif (e.g. {"error": "no finished turn found"} on day 1, before anyone has
 * moved) returns NO_REEL: there was nothing to record, so the caller sends its usual ping.
 * A real failure (bad status, timeout, exception) returns null, and the caller sends a fail whale.
 * `fresh` asks for a new recording even when the service has this turn cached (/reel, after a fix
 * to the reel).
 * `since` ({"day", "player"}: the chat's last ping) asks for every turn from that one through the last
 * finished turn as one video, ending on the player to move (a chat that pings only named players
 * skipped the turns between, bots' turns). The service may answer with an MP4 in "video" (or
 * "gif"), and falls back to the usual one-turn reel when it can't find that turn. It takes longer,
 * so the call waits up to SPAN_TIMEOUT_MS.
 * On Cloud Run the call also carries a Google identity token for the service's origin (from the
 * metadata server), so the service can stay private to this worker's account; elsewhere the
 * bearer token alone is sent.
 */
import { Agent } from 'undici';
export type Reel = { dataB64: string; contentType: string; filename: string; captions: string[] };

/** The service answered but had no reel to give (nothing to record yet). */
export const NO_REEL = 'none' as const;

/** How many recent caption lines a game remembers and sends with each reel request. */
export const RECENT_CAPTIONS = 60;

/** The remembered lines after a reel: the old ones plus the new, newest last, capped. */
export function rememberCaptions(recent: string[], shown: string[], cap = RECENT_CAPTIONS): string[] {
  // A combined reel shows lines the game's earlier (unsent) reels already showed: remember each once.
  const fresh = shown.filter((l, i) => !recent.includes(l) && shown.indexOf(l) === i);
  return [...recent, ...fresh].slice(-cap);
}

/** The text when the reel can't be shown (it failed to record, or the image wouldn't send): a fail
 *  whale aimed at the player to move, not a description of the game; the reel is the description.
 *  The sender puts the player's chat mention in front when they have one. */
export function failWhale(link: string, player?: string): string {
  return `${player ? `${player}: ` : ''}\u{1F433} The newscast got lost on the way. "The image translators work for the `
    + `construct program, but there's way too much information to decode." Raw feed: ${link}`;
}

/** A reel takes about a minute to record, so the ping waits up to REEL_TIMEOUT_MS (100 s). */
export const DEFAULT_REEL_TIMEOUT_MS = 100_000;

/** A reel of several turns (`since`) may record the ones the service hasn't yet: up to 4 minutes. */
export const SPAN_TIMEOUT_MS = 240_000;

export function reelConfig(env: NodeJS.ProcessEnv = process.env): { url: string; token?: string; timeoutMs?: number } | null {
  const url = env.REEL_URL?.trim();
  const t = Number(env.REEL_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(t) && t > 0 ? t : DEFAULT_REEL_TIMEOUT_MS;
  return url ? { url, token: env.REEL_TOKEN?.trim() || undefined, timeoutMs } : null;
}

/** A Google identity token for `audience`, from the metadata server; undefined off Google Cloud. */
export async function identityToken(audience: string, fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const u = `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`;
    const res = await fetchImpl(u, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(2000) });
    return res.ok ? (await res.text()).trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an answer means the reel service had no free instance, so asking again may work: Cloud
 *  Run's 429 and 503, and its 500 "aborted after waiting too long for an available instance"
 *  (2026-12-05), which comes back within seconds, unlike a reel that failed after recording. */
export function busyAnswer(status: number, elapsedMs: number): boolean {
  return status === 429 || status === 503 || ((status === 500 || status === 502 || status === 504) && elapsedMs < 20_000);
}

export async function fetchReel(
  gameId: string | number,
  opts: { day?: number; players?: number; recent?: string[]; language?: string; languages?: Record<string, string>; toMove?: string; fresh?: boolean;
    since?: { day: number; player: string }; upto?: number },
  config = reelConfig(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = opts.since ? Math.max(SPAN_TIMEOUT_MS, config?.timeoutMs ?? 0) : config?.timeoutMs ?? DEFAULT_REEL_TIMEOUT_MS,
  retryBaseMs = 5000,
  /** A retry needs at least this long left to be worth sending (a reel takes ~40 s). */
  minAttemptMs = 30_000,
): Promise<Reel | typeof NO_REEL | null> {
  if (!config) return null;
  try {
    // Cloud Run's IAM reads Authorization; the service's own token then rides in X-Reel-Token.
    const id = await identityToken(new URL(config.url).origin, fetchImpl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = `Bearer ${id}`;
    if (config.token) {
      headers['X-Reel-Token'] = config.token;
      if (!id) headers.Authorization = `Bearer ${config.token}`;
    }
    const body = JSON.stringify({ gameId: Number(gameId), day: opts.day, players: opts.players, recent: opts.recent?.length ? opts.recent : undefined, language: opts.language || undefined,
      languages: opts.languages, toMove: opts.languages || opts.since ? opts.toMove : undefined, fresh: opts.fresh || undefined,
      since: opts.since, upto: opts.upto });
    // The service runs a few instances, one reel each: when they're all busy (a fast run of bot
    // turns, a recap) Cloud Run answers 429 or 503, or 500 when a request waited too long for one. Wait and ask again while the ping can still wait.
    const deadline = Date.now() + timeoutMs;
    let res: Response;
    for (let attempt = 1; ; attempt++) {
      const sent = Date.now();
      res = await fetchImpl(config.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      if (!busyAnswer(res.status, Date.now() - sent)) break;
      const wait = Math.min(retryBaseMs * attempt, deadline - Date.now() - minAttemptMs);
      if (wait <= 0) break;
      console.warn(`Reel busy for game ${gameId} (${res.status}); trying again in ${Math.round(wait / 1000)} s`);
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!res.ok) {
      console.warn(`Reel failed for game ${gameId}: ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { gif?: string; video?: string; contentType?: string; filename?: string; error?: string; captions?: unknown };
    const media = typeof data?.gif === 'string' && data.gif ? data.gif : typeof data?.video === 'string' && data.video ? data.video : '';
    if (!media) {
      if (data?.error) console.warn(`Reel skipped for game ${gameId}: ${data.error}`);
      return NO_REEL;
    }
    const isVideo = media === data.video;
    const captions = Array.isArray(data.captions) ? data.captions.filter((c): c is string => typeof c === 'string') : [];
    return { dataB64: media, contentType: data.contentType || (isVideo ? 'video/mp4' : 'image/gif'),
      filename: data.filename || `reel-${gameId}.${isVideo ? 'mp4' : 'gif'}`, captions };
  } catch (err) {
    console.warn(`Reel failed for game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** The reel service's highlight score for the turn that just ended (or every turn since `since`),
 *  without recording a reel: POST {url} {"gameId", "day"?, "players"?, "since"?, "scoreOnly": true}
 *  -> {"score": {"top", "kill", "builds", "turn", "from"}}. `top` is the best moment, in
 *  army-value-like units (a finished capture is about 4000). Pass `turn` back as the reel's `upto`
 *  when the reel is wanted after all. NO_REEL: nothing finished yet; null: a failure. */
export type ReelScore = { top: number; kill: boolean; builds: number; turn: number; from: number };
export async function fetchReelScore(
  gameId: string | number,
  opts: { day?: number; players?: number; since?: { day: number; player: string } },
  config = reelConfig(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 60_000,
): Promise<ReelScore | typeof NO_REEL | null> {
  if (!config) return null;
  try {
    const id = await identityToken(new URL(config.url).origin, fetchImpl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = `Bearer ${id}`;
    if (config.token) {
      headers['X-Reel-Token'] = config.token;
      if (!id) headers.Authorization = `Bearer ${config.token}`;
    }
    const body = JSON.stringify({ gameId: Number(gameId), day: opts.day, players: opts.players, since: opts.since, scoreOnly: true });
    const deadline = Date.now() + timeoutMs;
    let res: Response;
    for (let attempt = 1; ; attempt++) {
      const sent = Date.now();
      res = await fetchImpl(config.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      if (!busyAnswer(res.status, Date.now() - sent)) break;
      const wait = Math.min(3000 * attempt, deadline - Date.now() - 10_000);
      if (wait <= 0) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!res.ok) {
      console.warn(`Reel score failed for game ${gameId}: ${res.status}`);
      return null;
    }
    const d = (await res.json()) as { score?: Partial<ReelScore>; error?: string };
    if (!d?.score || typeof d.score.top !== 'number') return d?.error ? NO_REEL : null;
    return { top: d.score.top, kill: !!d.score.kill, builds: Number(d.score.builds) || 0, turn: Number(d.score.turn), from: Number(d.score.from) };
  } catch (err) {
    console.warn(`Reel score failed for game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** The service is pulling another game's turns from AWBW (one at a time), so this recap waited and gave up. */
export const RECAP_BUSY = 'busy' as const;

/** A recap takes minutes to cut (every turn's storyboard, then a clip per moment), so it waits up to 14. */
export const RECAP_TIMEOUT_MS = 14 * 60_000;

// Node's fetch drops a response whose headers take over 5 minutes (undici's headersTimeout),
// whatever the request's own signal says, and the service only answers once the whole video is
// cut: a 12-player recap (about 7 minutes) always failed with "fetch failed" (2026-11-29).
const recapDispatcher = new Agent({ headersTimeout: RECAP_TIMEOUT_MS, bodyTimeout: RECAP_TIMEOUT_MS });

/** The game so far (or the whole game, `over`) as one video of its biggest moments, from the reel
 *  service's /recap (beside REEL_URL; see SELF_HOST.md). `result` ("A and B win") ends it on a card.
 *  NO_REEL: nothing to recap yet; null: a failure. */
export async function fetchRecap(
  gameId: string | number,
  opts: { languages?: Record<string, string>; toMove?: string; result?: string; over?: boolean; fresh?: boolean; title?: string;
    sound?: boolean; music?: 'cc0' | 'awbw_music_player' | 'none' },
  config = reelConfig(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = RECAP_TIMEOUT_MS,
): Promise<Reel | typeof NO_REEL | typeof RECAP_BUSY | null> {
  if (!config) return null;
  try {
    const url = new URL('/recap', config.url).toString();
    const id = await identityToken(new URL(config.url).origin, fetchImpl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = `Bearer ${id}`;
    if (config.token) {
      headers['X-Reel-Token'] = config.token;
      if (!id) headers.Authorization = `Bearer ${config.token}`;
    }
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: Number(gameId), languages: opts.languages, toMove: opts.languages ? opts.toMove : undefined,
        result: opts.result || undefined, over: opts.over || undefined, fresh: opts.fresh || undefined,
        // The opening card's title (the game's name), and the soundtrack: effects on, CC0 music by default.
        mapName: opts.title || undefined, sound: opts.sound, music: opts.music }),
      signal: AbortSignal.timeout(timeoutMs),
      dispatcher: recapDispatcher,
    } as RequestInit);
    if (!res.ok) {
      console.warn(`Recap failed for game ${gameId}: ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { video?: string; contentType?: string; filename?: string; error?: string; captions?: unknown };
    if (typeof data?.video !== 'string' || !data.video) {
      if (data?.error) console.warn(`Recap skipped for game ${gameId}: ${data.error}`);
      return data?.error === 'busy' ? RECAP_BUSY : NO_REEL;
    }
    const captions = Array.isArray(data.captions) ? data.captions.filter((c): c is string => typeof c === 'string') : [];
    return { dataB64: data.video, contentType: data.contentType || 'video/mp4', filename: data.filename || `recap-${gameId}.mp4`, captions };
  } catch (err) {
    console.warn(`Recap failed for game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** What the reel service has of a game, without asking AWBW: `complete` when the whole finished game
 *  is in its archive (a recap of it is quick and costs AWBW nothing), `archived` its turns so far,
 *  `busy` when another recap is pulling a game from AWBW. null: no service, or it didn't answer. */
export async function probeRecap(
  gameId: string | number,
  config = reelConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ archived: number; complete: boolean; busy: boolean } | null> {
  if (!config) return null;
  try {
    const id = await identityToken(new URL(config.url).origin, fetchImpl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = `Bearer ${id}`;
    if (config.token) {
      headers['X-Reel-Token'] = config.token;
      if (!id) headers.Authorization = `Bearer ${config.token}`;
    }
    const res = await fetchImpl(new URL('/recap', config.url).toString(), {
      method: 'POST', headers, body: JSON.stringify({ gameId: Number(gameId), probe: true }), signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as { archived?: unknown; complete?: unknown; busy?: unknown };
    return { archived: Number(d?.archived) || 0, complete: d?.complete === true, busy: d?.busy === true };
  } catch (err) {
    console.warn(`Recap probe failed for game ${gameId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}
