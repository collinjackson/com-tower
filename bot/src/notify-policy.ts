/**
 * Who gets a turn ping, and what reel it carries.
 *
 * A chat's `notify` setting (`/notify`):
 *   - "named" (the default): a ping only when the player to move is named in this chat (`/iam`,
 *     `/setplayer`). Unnamed seats (bots, players who aren't in the chat) move silently, and the next
 *     named player's ping carries one reel of every turn since the chat's last ping. A chat where
 *     nobody is named yet gets every turn, as before, so a new game is never silent.
 *   - "all": a ping on every turn, each with its own reel.
 * Fun mode (`/fun`) is the reels: off, no reel is fetched at all.
 */

export type NotifyMode = 'named' | 'all';

export type TurnRef = { day?: number | null; awbwUsername?: string | null };

type ChatSettings = {
  notify?: NotifyMode;
  players?: Record<string, unknown>;
  /** A person's own watch from a DM (/watch): only their turns, so none until they're named. */
  dm?: boolean;
};

/** The chat's player key for an AWBW name (names match without case), or undefined. */
export function namedKey(players: Record<string, unknown> | undefined, name: string | undefined): string | undefined {
  if (!players || !name) return undefined;
  const want = String(name).toLowerCase();
  return Object.keys(players).find((k) => k.toLowerCase() === want);
}

export function notifyMode(gg: ChatSettings): NotifyMode {
  return gg.notify === 'all' ? 'all' : 'named';
}

/** Whether this chat gets a ping for `player`'s turn. */
export function shouldPing(gg: ChatSettings, player: string | undefined): boolean {
  if (notifyMode(gg) === 'all') return true;
  if (!player) return true; // an unresolved player: never silently drop a turn change
  if (!Object.keys(gg.players || {}).length) return !gg.dm; // nobody named yet: every turn (a DM: none)
  return !!namedKey(gg.players, player);
}

/** Whether a ping carries a turn reel: only with fun mode on, a reel service, and not a reminder. */
export function reelWanted(meta: { funEnabled?: boolean; reminderElapsed?: string }, reelService: boolean): boolean {
  return !!meta.funEnabled && !meta.reminderElapsed && reelService;
}

/** The turn a combined reel starts from: the chat's last ping (its turn, and everything after it,
 *  bots' turns included). Undefined for a single-turn reel: "all" mode, no ping yet, or the last
 *  ping was the turn just before this one anyway. */
export function reelSince(
  gg: ChatSettings & { lastPing?: TurnRef | null; lastTurn?: TurnRef | null },
): { day: number; player: string } | undefined {
  if (notifyMode(gg) === 'all') return undefined;
  const p = gg.lastPing;
  if (!p?.awbwUsername || p.day == null) return undefined;
  const t = gg.lastTurn;
  // The last turn seen was the pinged one: nothing was skipped since, so the usual reel.
  if (t && t.awbwUsername && t.awbwUsername.toLowerCase() === p.awbwUsername.toLowerCase() && t.day === p.day) return undefined;
  return { day: p.day, player: p.awbwUsername };
}

/** /notify's argument: the new mode, or undefined to just report the current one. */
export function parseNotifyArg(arg: string | undefined): NotifyMode | 'bad' | undefined {
  const a = (arg || '').trim().toLowerCase();
  if (!a) return undefined;
  if (['named', 'players', 'mine', 'default'].includes(a)) return 'named';
  if (['all', 'every', 'everyone', 'everything'].includes(a)) return 'all';
  return 'bad';
}

export function describeNotify(mode: NotifyMode, namedCount: number): string {
  if (mode === 'all') return 'Turn pings: every turn, each with its own reel when /fun is on. (/notify named for named players only)';
  const tail = namedCount
    ? 'Other seats (bots) move quietly; with /fun on, the next ping\'s reel shows their moves too.'
    : 'Nobody has run /iam yet, so every turn pings until someone does.';
  return `Turn pings: named players only (/iam, /setplayer). ${tail} (/notify all for every turn)`;
}
