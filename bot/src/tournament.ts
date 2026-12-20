// Tournament events from Battle Lab (2026-12-20): Battle Lab posts one JSON event per request to
// POST /tournament/event with "Authorization: Bearer <TOURNAMENT_EVENTS_SECRET>". Com Tower turns
// each into chat messages:
//
//   - the tournament chats (TOURNAMENT_ANNOUNCE_GROUP, and any group that ran /tournament follow) get the schedule, each game as it starts
//     (with a link to watch), each result (with the replay), the standings after it, and the final
//     table;
//   - with TOURNAMENT_DMS=1 (off by default, 2026-12-20: AWBW's invitation already reaches the
//     players), each player of a game that's ready on AWBW gets a DM with its join link, password, map, tier,
//     allowed COs and first player. Only a player Com Tower can tie to that AWBW name gets one: a
//     Signal account that claimed the name (/iam, /setplayer, or /iam in a DM) and is a member of
//     the players' group (TOURNAMENT_PLAYERS_GROUP). Anyone can claim any name, so membership of a
//     group the organizer runs is what makes the DM safe. Anyone else is skipped and listed.
//
// TOURNAMENT_DRY_RUN is on unless set to exactly "0": messages are logged with links and the
// password masked, never sent. Sends go out one at a time, TOURNAMENT_SEND_GAP_MS apart (4 s).
//
// Battle Lab's code is MIT/Apache and Com Tower's is AGPL: they share only this HTTP contract.

import { createHash, timingSafeEqual } from 'node:crypto';

export type Row = { rank: number; name: string; wins: number; losses: number; draws?: number; left?: number };
export type MapRef = { name?: string | null; url?: string | null; id?: number | null };
export type TournamentEvent = {
  v: number;
  id: string;
  type: 'schedule' | 'game_ready' | 'game_finished' | 'standings' | 'final';
  slug: string;
  tournament: string;
  page?: string;
  // schedule
  games?: Array<{ key: string; players: string[]; tier?: string; map?: MapRef; first?: string }>;
  updated?: boolean;
  // game_ready / game_finished
  key?: string;
  players?: string[];
  first?: string;
  tier?: string;
  cos?: Record<string, string[]>;
  tier_list?: string;
  map?: MapRef;
  rules?: { funds?: number; fog?: boolean; powers?: boolean; weather?: string; bans?: string; banned?: string[]; banned_by_map?: Record<string, string[]> };
  awbw_id?: number;
  join_url?: string;
  watch_url?: string;
  password?: string;
  winner?: string | null;
  loser?: string | null;
  draw?: boolean;
  days?: number | null;
  replay_url?: string;
  awbw_url?: string;
  // standings / final
  rows?: Row[];
};

export type Outgoing =
  | { kind: 'group'; groupId: string; text: string; eventId: string; secret?: string }
  | { kind: 'dm'; personId: string; awbw: string; text: string; eventId: string; secret?: string };

export type TournamentConfig = {
  dryRun: boolean;
  secret?: string;
  announceGroup?: string;
  playersGroup?: string;
  gapMs: number;
  /** Game DMs to the two players (TOURNAMENT_DMS=1). Off: AWBW's own invitation already reaches them. */
  dms: boolean;
};

export function tournamentConfig(env: NodeJS.ProcessEnv = process.env): TournamentConfig {
  const gap = Number(env.TOURNAMENT_SEND_GAP_MS);
  return {
    dryRun: (env.TOURNAMENT_DRY_RUN ?? '').trim() !== '0',
    dms: (env.TOURNAMENT_DMS ?? '').trim() === '1',
    secret: env.TOURNAMENT_EVENTS_SECRET?.trim() || undefined,
    announceGroup: env.TOURNAMENT_ANNOUNCE_GROUP?.trim() || undefined,
    playersGroup: env.TOURNAMENT_PLAYERS_GROUP?.trim() || undefined,
    gapMs: Number.isFinite(gap) && gap >= 1000 ? gap : 4000,
  };
}

/** Constant-time check of "Bearer <secret>". False when no secret is configured. */
export function authorized(header: string | string[] | undefined, secret: string | undefined): boolean {
  if (!secret) return false;
  const got = Buffer.from(String(Array.isArray(header) ? header[0] : header ?? ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const norm = (s: string | undefined | null) => String(s ?? '').trim().toLowerCase();

// Words that never go into a tournament message (Battle Lab's rule). A CO tier list that holds one
// is written as "any Tn CO" instead.
const BANNED = /fl\s*ak/i;
export function clean(text: string): boolean {
  return !BANNED.test(text);
}

/** Text with every URL and the given secrets masked, for logs. */
export function redact(text: string, secrets: Array<string | undefined> = []): string {
  let out = text.replace(/https?:\/\/[^\s)]+/g, (u) => {
    try {
      return `<${new URL(u).host}/…>`;
    } catch {
      return '<link>';
    }
  });
  for (const s of secrets) if (s) out = out.split(s).join('••••');
  return out;
}

function mapText(m: MapRef | undefined, withLink = false): string {
  const name = m?.name || 'map to come';
  return withLink && m?.url ? `${name} ${m.url}` : name;
}

export function cosText(cos: Record<string, string[]> | undefined, tierList?: string): string {
  const parts: string[] = [];
  for (const [tier, names] of Object.entries(cos || {})) {
    if (!names.length) continue;
    parts.push(names.some((n) => !clean(n)) ? `any ${tier} CO` : names.join(', '));
  }
  if (!parts.length) {
    const tiers = Object.keys(cos || {});
    const list = tierList === 'hf' ? 'High Funds' : tierList && tierList !== 'standard' ? tierList : 'Standard';
    return tiers.length ? `${tiers[0]} or lower on the ${list} tier list (see the tournament page)` : 'see the tournament page';
  }
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`;
}

export function rulesText(r: TournamentEvent['rules'], mapId?: number | null): string {
  const out: string[] = [];
  const banned = [...(r?.banned || []), ...((mapId != null && r?.banned_by_map?.[String(mapId)]) || [])];
  if (r?.funds) out.push(`High Funds (${r.funds.toLocaleString('en-US')} per property)`);
  out.push(r?.fog ? 'fog on' : 'no fog');
  out.push(r?.powers === false ? 'CO powers off' : 'CO powers on');
  if (r?.weather) out.push(`weather ${r.weather}`);
  if (banned.length) out.push(`banned: ${[...new Set(banned)].join(', ')}`);
  else if (r?.bans) out.push(`unit bans: ${r.bans}`);
  return out.join(', ');
}

function record(r: Row): string {
  return `${r.wins}-${r.losses}${r.draws ? `-${r.draws}` : ''}`;
}

function table(rows: Row[] | undefined): string {
  return (rows || []).map((r) => `${r.rank}. ${r.name} ${record(r)}`).join('\n');
}

/** The group announcement for an event, or null if it has none. */
export function announcement(e: TournamentEvent): string | null {
  switch (e.type) {
    case 'schedule': {
      const byTier = new Map<string, string[]>();
      const mapOf = new Map<string, string>();
      for (const g of e.games || []) {
        const t = g.tier || '?';
        if (!byTier.has(t)) byTier.set(t, []);
        byTier.get(t)!.push(`${g.players[0]} vs ${g.players[1]}`);
        mapOf.set(t, mapText(g.map));
      }
      const lines = [...byTier].map(([t, ps]) => `${t} on ${mapOf.get(t)}: ${ps.join(', ')}`);
      const head = e.updated
        ? `${e.tournament}: the schedule changed.`
        : `${e.tournament}: the schedule is up, ${(e.games || []).length} games.`;
      return [head, ...lines, e.page ? `Everything is on ${e.page}` : ''].filter(Boolean).join('\n');
    }
    case 'game_ready': {
      const [a, b] = e.players || [];
      return `Starting: ${a} vs ${b}, ${e.tier} on ${mapText(e.map)}.${e.watch_url ? ` Watch: ${e.watch_url}` : ''}`;
    }
    case 'game_finished': {
      const [a, b] = e.players || [];
      const days = e.days ? ` in ${e.days} days` : '';
      const head = e.draw ? `${a} and ${b} drew${days}` : `${e.winner} beat ${e.loser}${days}`;
      return `${head} (${e.tier}, ${mapText(e.map)}).${e.replay_url ? ` Replay: ${e.replay_url}` : ''}`;
    }
    case 'standings':
      return `Standings:\n${table(e.rows)}`;
    case 'final':
      return `${e.tournament} is over. Final table:\n${table(e.rows)}${e.page ? `\n${e.page}` : ''}`;
  }
  return null;
}

/** One player's DM for a game that's ready on AWBW. */
export function readyDm(e: TournamentEvent, me: string): string {
  const other = (e.players || []).find((p) => norm(p) !== norm(me)) || '?';
  return [
    `Your ${e.tournament} game against ${other} is ready on AWBW.`,
    `Join: ${e.join_url}`,
    `Password: ${e.password ?? '(none: ask the organizer)'}`,
    `Map: ${mapText(e.map, true)}`,
    `Tier: ${e.tier}. COs: ${cosText(e.cos, e.tier_list)}.`,
    !e.first ? 'Take either seat: the first seat moves first.' : `${norm(e.first) === norm(me) ? 'You move' : `${e.first} moves`} first.`,
    `Rules: ${rulesText(e.rules, e.map?.id)}.`,
  ].join('\n');
}

/** AWBW name (lowercase) -> the Signal id a DM goes to. */
export type Links = Map<string, string>;

export type Plan = { sends: Outgoing[]; unlinked: string[]; skipped: string[] };

/** What one event should send. */
export function plan(e: TournamentEvent, links: Links, groups: string[], dms = true): Plan {
  const sends: Outgoing[] = [];
  const unlinked: string[] = [];
  const skipped: string[] = [];
  const text = announcement(e);
  if (text) {
    if (!groups.length) skipped.push('announcement: no group follows the tournament');
    else if (!clean(text)) skipped.push('announcement: banned word');
    else for (const g of [...new Set(groups)]) sends.push({ kind: 'group', groupId: g, text, eventId: e.id });
  }
  if (e.type === 'game_ready' && dms) {
    for (const p of e.players || []) {
      const to = links.get(norm(p));
      if (!to) {
        unlinked.push(p);
        continue;
      }
      const dm = readyDm(e, p);
      if (!clean(dm)) skipped.push(`dm ${p}: banned word`);
      else sends.push({ kind: 'dm', personId: to, awbw: p, text: dm, eventId: e.id, secret: e.password });
    }
  }
  return { sends, unlinked, skipped };
}

export type Claim = { awbw: string; id: string; how: 'dm' | 'self' | 'mod' };

/** Claims from stored group games ({ platform?, players: { name: { aci, claimedBy } } }), this
 *  platform's only. */
export function claimsFromGroupGames(docs: Array<{ platform?: string; players?: Record<string, any> }>, platform = 'signal'): Claim[] {
  const out: Claim[] = [];
  for (const d of docs) {
    if ((d.platform || 'signal') !== platform) continue;
    for (const [name, p] of Object.entries(d.players || {})) {
      if (p?.aci) out.push({ awbw: name, id: p.aci, how: p.claimedBy === 'self' ? 'self' : 'mod' });
    }
  }
  return out;
}

/**
 * AWBW name -> Signal id, from claims, keeping only ids in `members` (the players' group). A name
 * claimed by two different members is ambiguous and left out (listed in `ambiguous`).
 */
export function resolveLinks(claims: Claim[], members: Set<string>): { links: Links; ambiguous: string[] } {
  const ids = new Map<string, Set<string>>();
  for (const c of claims) {
    if (!members.has(c.id)) continue;
    const k = norm(c.awbw);
    if (!ids.has(k)) ids.set(k, new Set());
    ids.get(k)!.add(c.id);
  }
  const links: Links = new Map();
  const ambiguous: string[] = [];
  for (const [k, s] of ids) {
    if (s.size === 1) links.set(k, [...s][0]);
    else ambiguous.push(k);
  }
  return { links, ambiguous };
}

export function eventDocId(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 40);
}

/** A redacted line for the log: where it goes and what it says, links and secrets masked. */
export function logLine(o: Outgoing, dry: boolean): string {
  const where = o.kind === 'group' ? 'group' : `dm ${o.awbw}`; // the id's slug:type (its key may hold ':')
  return `[tournament]${dry ? ' DRY_RUN' : ''} ${where} (${o.eventId.split(':').slice(0, 2).join(':')}): ${redact(o.text, [o.secret]).replace(/\n/g, ' | ')}`;
}

export type SendFns = {
  group: (groupId: string, text: string) => Promise<unknown>;
  dm: (personId: string, text: string) => Promise<unknown>;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
};

/** Sends (or, dry, logs) messages one at a time, at least gapMs apart. */
export class Outbox {
  private q: Outgoing[] = [];
  private busy = false;
  private last = -Infinity;
  private cfg: Pick<TournamentConfig, 'dryRun' | 'gapMs'>;
  private fns: SendFns;
  private now: () => number;
  constructor(cfg: Pick<TournamentConfig, 'dryRun' | 'gapMs'>, fns: SendFns, now: () => number = () => Date.now()) {
    this.cfg = cfg;
    this.fns = fns;
    this.now = now;
  }

  push(...items: Outgoing[]): Promise<void> {
    this.q.push(...items);
    return this.drain();
  }

  get pending() {
    return this.q.length;
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const sleep = this.fns.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    try {
      while (this.q.length) {
        const o = this.q.shift()!;
        if (!this.cfg.dryRun) {
          const wait = this.last + this.cfg.gapMs - this.now();
          if (wait > 0) await sleep(wait);
        }
        this.fns.log(logLine(o, this.cfg.dryRun));
        if (this.cfg.dryRun) continue;
        this.last = this.now();
        try {
          if (o.kind === 'group') await this.fns.group(o.groupId, o.text);
          else await this.fns.dm(o.personId, o.text);
        } catch (err: any) {
          this.fns.log(`[tournament] send failed (${o.kind === 'group' ? 'group' : `dm ${o.awbw}`}): ${redact(String(err?.message ?? err), [o.secret])}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

export type HandleDeps = {
  cfg: TournamentConfig;
  /** Records an event id; false if it was already recorded (a repeat). */
  firstTime: (id: string) => Promise<boolean>;
  links: () => Promise<{ links: Links; ambiguous: string[] }>;
  /** Groups that get announcements: TOURNAMENT_ANNOUNCE_GROUP plus those that ran /tournament follow. */
  groups: (slug: string) => Promise<string[]>;
  outbox: Outbox;
  log: (line: string) => void;
};

const TYPES = new Set(['schedule', 'game_ready', 'game_finished', 'standings', 'final']);

/** One posted event: (HTTP status, response body). Never echoes the event back. */
export async function handleEvent(body: unknown, deps: HandleDeps): Promise<[number, Record<string, unknown>]> {
  const e = body as TournamentEvent;
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !TYPES.has(e.type) || typeof e.tournament !== 'string') {
    return [400, { error: 'not a tournament event' }];
  }
  if (!(await deps.firstTime(e.id))) return [200, { ok: true, repeat: true }];
  const { links, ambiguous } = e.type === 'game_ready' && deps.cfg.dms ? await deps.links() : { links: new Map<string, string>(), ambiguous: [] as string[] };
  const p = plan(e, links, announcement(e) ? await deps.groups(e.slug) : [], deps.cfg.dms);
  for (const u of p.unlinked) {
    const why = ambiguous.includes(norm(u)) ? 'two members claim that name' : 'no Signal account in the players group claims that name';
    deps.log(`[tournament] no DM for ${u} (${e.id.split(':').slice(0, 2).join(':')}): ${why}`);
  }
  for (const s of p.skipped) deps.log(`[tournament] skipped ${s} (${e.type})`);
  void deps.outbox.push(...p.sends);
  return [200, { ok: true, dryRun: deps.cfg.dryRun, messages: p.sends.length, unlinked: p.unlinked }];
}

// /tournament in a chat (2026-12-20) -----------------------------------------------------------
// Read-only views come from Battle Lab's public document (GET <api>/tournament/<slug>.json), which
// never holds passwords; replies never carry one either.

export type DocGame = {
  key: string;
  players: string[];
  tier?: string;
  map?: MapRef & { id?: number };
  first?: string;
  status?: string;
  awbw?: number;
  awbw_url?: string;
  winner?: string;
  days?: number | null;
  day?: number | null;
};
export type TournamentDoc = { slug: string; name?: string; games?: DocGame[]; standings?: Row[] };

export type TournamentCmd =
  | { kind: 'overview' }
  | { kind: 'player'; name?: string } // undefined: the sender ("me")
  | { kind: 'follow' }
  | { kind: 'unfollow' }
  | { kind: 'set'; players: [string, string]; awbw: number | null }
  | { kind: 'usage' };

export const TOURNAMENT_USAGE =
  '/tournament — standings and the next games\n' +
  '/tournament me (or <awbw name>) — one player\'s games\n' +
  '/tournament follow | unfollow — post the tournament\'s news in this chat\n' +
  '/tournament set <player> <player> <awbw game id | none> — organizer only';

export function parseTournamentArgs(args: string[]): TournamentCmd {
  const a = args.map((x) => x.trim()).filter(Boolean);
  if (!a.length) return { kind: 'overview' };
  const sub = a[0].toLowerCase();
  if (sub === 'me') return { kind: 'player' };
  if (sub === 'follow') return { kind: 'follow' };
  if (sub === 'unfollow') return { kind: 'unfollow' };
  if (sub === 'help') return { kind: 'usage' };
  if (sub === 'set') {
    const rest = a.slice(1);
    const last = rest[rest.length - 1] || '';
    const m = last.match(/(\d{4,9})\s*$/);
    const none = /^(none|clear|-)$/i.test(last);
    if (!m && !none) return { kind: 'usage' };
    const names = rest.slice(0, -1).join(' ').split(/\s*\|\s*|\s+vs\.?\s+|\s+/i).filter(Boolean);
    if (names.length !== 2) return { kind: 'usage' };
    return { kind: 'set', players: [names[0], names[1]], awbw: m ? Number(m[1]) : null };
  }
  if (a.length === 1) return { kind: 'player', name: a[0].replace(/^@/, '') };
  return { kind: 'usage' };
}

const isDone = (g: DocGame) => !!g.winner || g.status === 'finished' || g.status === 'draw';
const live = (doc: TournamentDoc) => (doc.games || []).filter((g) => g.status !== 'cancelled');

function gameState(g: DocGame, me?: string): string {
  if (g.winner) {
    const days = g.days ? ` in ${g.days} days` : '';
    if (!me) return `${g.winner} won${days}`;
    return `${norm(g.winner) === norm(me) ? 'won' : 'lost'}${days}`;
  }
  if (g.status === 'draw') return `drawn${g.days ? ` after ${g.days} days` : ''}`;
  if (g.status === 'in_progress') return `in progress${g.day ? `, day ${g.day}` : ''}`;
  if (g.awbw) return 'ready on AWBW, not started';
  return 'not set up yet';
}

export function overviewText(doc: TournamentDoc, page: string): string {
  const games = live(doc);
  const done = games.filter(isDone).length;
  const lines = [`${doc.name || doc.slug}: ${done} of ${games.length} games played, ${games.length - done} left.`];
  const t = table(doc.standings);
  if (t) lines.push(t);
  const open = games.filter((g) => !isDone(g));
  // In progress first, then ready on AWBW, then the rest, in schedule order.
  const rank = (g: DocGame) => (g.status === 'in_progress' ? 0 : g.awbw ? 1 : 2);
  const next = open.map((g, i) => ({ g, i })).sort((x, y) => rank(x.g) - rank(y.g) || x.i - y.i).slice(0, 4);
  if (next.length) {
    lines.push('Next:');
    for (const { g } of next) lines.push(`${g.players[0]} vs ${g.players[1]}, ${g.tier} on ${mapText(g.map)}: ${gameState(g)}`);
  }
  lines.push(page);
  return lines.join('\n');
}

/** One player's games, or null if they aren't in the tournament. Links: the AWBW game, never a password. */
export function playerText(doc: TournamentDoc, name: string): string | null {
  const games = live(doc).filter((g) => g.players.some((p) => norm(p) === norm(name)));
  if (!games.length) return null;
  const spelled = games[0].players.find((p) => norm(p) === norm(name))!;
  const row = (doc.standings || []).find((r) => norm(r.name) === norm(name));
  const left = games.filter((g) => !isDone(g)).length;
  const lines = [`${spelled}: ${row ? `${record(row)}, ` : ''}${left} game${left === 1 ? '' : 's'} left.`];
  for (const g of games) {
    const other = g.players.find((p) => norm(p) !== norm(name)) || '?';
    const first = norm(g.first) === norm(name) ? ', you move first' : '';
    const join = !isDone(g) && g.awbw_url ? ` ${g.awbw_url}` : '';
    lines.push(`vs ${other}, ${g.tier} on ${mapText(g.map)}${first}: ${gameState(g, name)}${join}`);
  }
  return lines.join('\n');
}

/** Is any of `ids` (ACIs or numbers) an operator? TOURNAMENT_OPERATORS: comma-separated ids. */
export function isOperator(ids: Array<string | undefined>, env: NodeJS.ProcessEnv = process.env): boolean {
  const ops = new Set((env.TOURNAMENT_OPERATORS || '').split(',').map((s) => s.trim()).filter(Boolean));
  return ids.some((i) => !!i && ops.has(i));
}
