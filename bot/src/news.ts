// Council and alliance news for smart turn pings (interest.ts): in a game whose bots make pacts, propose
// laws and vote in public, a quiet ping can show that instead of plain text. Optional: with no
// NEWS_PACTS_URL, or a game the source doesn't list, nothing changes. SELF_HOST.md has the contract.
//
// One way only: the source is asked for its list of games, then for a game on that list. Nothing about a
// chat, its members or its messages is sent, nor the id of a game the source doesn't list.
// Names and titles in it were written by bots: they are drawn into a picture as plain text, cut to length,
// and never become message text, a mention or a link.
import type { TurnStats } from './stats.js';

/** Two requests one after the other at most: news holds a ping up no longer than its picture takes anyway. */
const TIMEOUT_MS = 2500;
const CACHE_MS = 60_000;
const MAX_BYTES = 3_000_000;

export type NewsConfig = { pactsUrl: string; councilUrl?: string; lawsLink?: string };
export function newsConfig(env: Record<string, string | undefined> = process.env): NewsConfig | null {
  const pactsUrl = env.NEWS_PACTS_URL?.trim();
  if (!pactsUrl) return null;
  return { pactsUrl, councilUrl: env.NEWS_COUNCIL_URL?.trim() || undefined, lawsLink: env.NEWS_LAWS_LINK?.trim() || undefined };
}

type Ref = { pid: string; name: string };
export type PactEntry = { seq: number; day: number; pid: string; name: string } & (
  | { event: 'pacts'; pacts: Ref[] } | { event: 'betrayal'; victims: Ref[] });
type Vote = Ref & { yes: boolean; weight?: number };
type Proposal = { id: number; kind: string; title: string; text: string; status: string; day: number; closedDay?: number; basis: string;
  yes?: number; no?: number; votes: Vote[]; secret: boolean; repeals?: number };
type Law = { id: number; title: string; text: string; proposal?: number; breaks: Array<Ref & { day: number; betrayal: boolean }> };
export type Book = { voters: string; laws: Law[]; proposals: Proposal[] };
export type NewsData = { pacts: PactEntry[]; book: Book | null };

// ---- reading the source: every field checked, anything odd dropped ------------------------------

const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]/g;
/** One line of plain text, at most `max` characters. */
export function plain(x: unknown, max: number): string {
  const s = typeof x === 'string' ? [...x.replace(CTRL, ' ').replace(/\s+/g, ' ').trim()] : [];
  return s.length > max ? `${s.slice(0, max - 1).join('').trimEnd()}…` : s.join('');
}
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const list = (x: unknown, max: number): any[] => (Array.isArray(x) ? x.slice(-max).filter((v) => v && typeof v === 'object') : []);
const ref = (x: any): Ref | null => (num(x?.pid) != null ? { pid: String(x.pid), name: plain(x.co, 24) || plain(x.name, 24) || 'A player' } : null);
const refs = (x: unknown): Ref[] => list(x, 32).map(ref).filter((r): r is Ref => !!r);

export function parsePacts(raw: any): PactEntry[] {
  return list(raw?.entries, 20_000).flatMap((e): PactEntry[] => {
    const who = ref(e), seq = num(e.seq);
    if (!who || seq == null) return [];
    const base = { ...who, seq, day: num(e.day) ?? 0 };
    if (e.event === 'pacts') return [{ ...base, event: 'pacts', pacts: refs(e.pacts) }];
    if (e.event === 'betrayal') return [{ ...base, event: 'betrayal', victims: refs(e.victims) }];
    return [];
  }).sort((a, b) => a.seq - b.seq);
}

export function parseBook(raw: any): Book | null {
  if (raw?.format !== 1) return null;
  const proposals = list(raw.proposals, 200).flatMap((p): Proposal[] => {
    const id = num(p.id), title = plain(p.title, 120);
    if (id == null || !title) return [];
    return [{ id, title, text: plain(p.text, 400), kind: plain(p.kind, 20), status: plain(p.status, 20), day: num(p.day) ?? 0, closedDay: num(p.closed_day),
      basis: plain(p.basis, 20), yes: num(p.yes), no: num(p.no), secret: p.ballots === 'secret', repeals: num(p.repeals),
      votes: list(p.votes, 32).flatMap((v): Vote[] => { const r = ref(v); return r && typeof v.yes === 'boolean' ? [{ ...r, yes: v.yes, weight: num(v.weight) }] : []; }) }];
  });
  const laws = list(raw.laws, 200).flatMap((l): Law[] => {
    const id = num(l.id), title = plain(l.title, 120);
    if (id == null || !title) return [];
    return [{ id, title, text: plain(l.text, 400), proposal: num(l.proposal), breaks: list(l.breaks, 100).flatMap((b) => {
      const r = ref(b.seat);
      return r ? [{ ...r, day: num(b.day) ?? 0, betrayal: b.betrayal === true }] : [];
    }) }];
  });
  return { voters: plain(raw.rules?.voters, 20), laws, proposals };
}

const cache = new Map<string, { at: number; doc: Promise<any> }>();
export const clearNewsCache = () => cache.clear();

/** A JSON document, or null: any failure is only a ping without news. Kept a minute, failures too. */
function getJson(url: string, params: Record<string, string>, fetchImpl: typeof fetch): Promise<any> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const key = u.toString(), hit = cache.get(key), now = Date.now();
  if (hit && now - hit.at < CACHE_MS) return hit.doc;
  for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
  const doc = (async () => {
    try {
      const res = await fetchImpl(key, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) {
        if (res.status !== 404) console.warn(`[news] ${u.pathname}: ${res.status}`);
        return null;
      }
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error('too long');
      return JSON.parse(text);
    } catch (err) {
      console.warn(`[news] ${u.pathname} not read:`, err instanceof Error ? err.message : err);
      return null;
    }
  })();
  cache.set(key, { at: now, doc });
  return doc;
}

export async function fetchNews(gameId: string, cfg: NewsConfig | null = newsConfig(), fetchImpl: typeof fetch = fetch): Promise<NewsData | null> {
  if (!cfg) return null;
  try {
    const index = await getJson(cfg.pactsUrl, { games: '1' }, fetchImpl);
    if (!list(index?.games, 5000).some((g) => String(g.game) === String(gameId))) return null;
    const [p, b] = await Promise.all([getJson(cfg.pactsUrl, { game: gameId }, fetchImpl),
      cfg.councilUrl ? getJson(cfg.councilUrl, { game: gameId }, fetchImpl) : null]);
    const right = (d: any) => (d && (d.game == null || String(d.game) === String(gameId)) ? d : null);
    return { pacts: parsePacts(right(p)), book: parseBook(right(b)) };
  } catch (err) {
    console.warn('[news] not read:', err instanceof Error ? err.message : err);
    return null;
  }
}

// ---- the facts ----------------------------------------------------------------------------------

export type CardSeat = { label: string; army?: string };
export type Cell = '' | 'self' | 'both' | 'to' | 'from' | 'broke';
export type NewsCard =
  | { kind: 'pacts'; lines: Array<{ text: string; bad?: boolean }>; seats: CardSeat[]; cells: Cell[][]; fresh: number[][] }
  | { kind: 'vote'; tag: string; bad?: boolean; headline: string; text: string; quote?: string; basis: string; yes: Array<CardSeat & { share: number }>;
      no: Array<CardSeat & { share: number }>; yesShare?: number }
  | { kind: 'power'; tag: string; headline: string; rows: Array<CardSeat & { share: number; was?: number; vote?: 'yes' | 'no' | 'none' }> };

export type NewsItem = { topic: 'betrayal' | 'break' | 'passed' | 'vote' | 'power' | 'pacts'; key: string; council: boolean; card: NewsCard };

/** What this chat has been shown (Firestore: no nested arrays). */
export type NewsMemory = {
  /** The newest pact entry on the last pact picture, and the game day it went out. */
  seq?: number;
  pactDay?: number;
  /** Keys of the news shown, newest last. */
  shown?: string[];
  /** Each seat's share of the vote (percent) when voting power was last shown (or first seen). */
  power?: Record<string, number>;
};

/** A share of the vote has to move this many percentage points to be news by itself. */
const POWER_MOVED = 5;
/** Betrayals and laws wait for a quiet ping this many days, then they're old. */
const FRESH_DAYS = 1;

type State = Map<string, Set<string>>;
function pactsAt(entries: PactEntry[], seq: number): State {
  const s: State = new Map();
  for (const e of entries) if (e.event === 'pacts' && e.seq <= seq) s.set(e.pid, new Set(e.pacts.map((p) => p.pid)));
  return s;
}
const link = (s: State, a: string, b: string): Cell => {
  const to = !!s.get(a)?.has(b), from = !!s.get(b)?.has(a);
  return to && from ? 'both' : to ? 'to' : from ? 'from' : '';
};

/** A seat goes by its CO when several seats share an AWBW name (bots do), else by its player. */
function seatNamer(now: TurnStats) {
  const count = new Map<string, number>();
  for (const p of Object.values(now.players)) count.set(p.username, (count.get(p.username) ?? 0) + 1);
  return (r: Ref): CardSeat => {
    const p = now.players[r.pid];
    return { label: plain(p ? ((count.get(p.username) ?? 0) > 1 ? p.coName || r.name : p.username) : r.name, 24), army: p?.countryCode };
  };
}

function pactItem(entries: PactEntry[], now: TurnStats, mem: NewsMemory, betrayal?: Extract<PactEntry, { event: 'betrayal' }>): NewsItem | null {
  const top = entries.at(-1)?.seq ?? 0;
  const names = new Map<string, Ref>();
  for (const e of entries) for (const r of [e, ...(e.event === 'pacts' ? e.pacts : e.victims)]) if (!names.has(r.pid)) names.set(r.pid, r);
  const alive = [...names.values()].filter((r) => now.players[r.pid] && !now.players[r.pid].eliminated)
    .sort((a, b) => (now.players[a.pid].order ?? 0) - (now.players[b.pid].order ?? 0)).slice(0, 16);
  if (alive.length < 2) return null;
  const seat = seatNamer(now), cur = pactsAt(entries, top), was = mem.seq != null ? pactsAt(entries, mem.seq) : null;
  const cells = alive.map((a) => alive.map((b): Cell => (a === b ? 'self'
    : betrayal?.pid === a.pid && betrayal.victims.some((v) => v.pid === b.pid) && !cur.get(a.pid)?.has(b.pid) ? 'broke' : link(cur, a.pid, b.pid))));
  const lines: Array<{ text: string; bad?: boolean }> = [], fresh: number[][] = [];
  if (betrayal) {
    lines.push({ text: `${seat(betrayal).label} broke its pact with ${betrayal.victims.map((v) => seat(v).label).join(' and ')}`, bad: true });
  }
  if (was) {
    const made: string[] = [], ended: string[] = [], oneWay: string[] = [];
    alive.forEach((a, i) => alive.forEach((b, j) => {
      if (j <= i) return;
      const x = link(was, a.pid, b.pid), y = link(cur, a.pid, b.pid);
      if (x === y) return;
      fresh.push([i, j], [j, i]);
      if (betrayal && [a, b].some((r) => r.pid === betrayal.pid) && [a, b].some((r) => betrayal.victims.some((v) => v.pid === r.pid))) return;
      const A = seat(a).label, B = seat(b).label;
      if (y === 'both') made.push(`${A} + ${B}`);
      else if (x === 'both' || !y) ended.push(`${A} + ${B}`);
      else oneWay.push(y === 'to' ? `${A} to ${B}` : `${B} to ${A}`);
    }));
    const some = (l: string[], n = 3) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '');
    if (made.length) lines.push({ text: `New pact${made.length > 1 ? 's' : ''}: ${some(made)}` });
    if (ended.length) lines.push({ text: `Ended: ${some(ended)}` });
    if (oneWay.length) lines.push({ text: `One-way: ${some(oneWay)}` });
  }
  if (!lines.length) {
    const flat = cells.flat(), both = flat.filter((c) => c === 'both').length / 2, one = flat.filter((c) => c === 'to').length;
    if (!both && !one) return null;
    lines.push({ text: `${both} two-way pact${both === 1 ? '' : 's'}${one ? `, ${one} one-way` : ''}` });
  }
  return { topic: betrayal ? 'betrayal' : 'pacts', key: betrayal ? `b${betrayal.seq}` : 'pacts', council: false,
    card: { kind: 'pacts', lines, seats: alive.map(seat), cells, fresh } };
}

const PASSED: Record<string, string> = { law: 'Law passed', repeal: 'Law repealed', rule: 'Voting rule changed', document: 'Document adopted' };
const PROPOSED: Record<string, string> = { law: 'Vote open: new law', repeal: 'Vote open: repeal', rule: 'Vote open: voting rule', document: 'Vote open: document' };
/** A repeal goes by the law's own title: its tag already says it is a repeal. */
const titleOf = (p: Proposal, book: Book) => (p.kind !== 'repeal' ? p.title
  : book.laws.find((l) => l.id === p.repeals)?.title ?? (p.title.replace(/^repeal(?: law \d+)?:?\s+/i, '') || p.title));
const BASIS: Record<string, string> = { income: 'by income', property: 'by properties held' };

function voteCard(p: Proposal, seat: (r: Ref) => CardSeat, head: { tag: string; headline: string; bad?: boolean; text: string; quote?: string }): NewsCard {
  const w = (v: Vote) => (BASIS[p.basis] ? v.weight ?? 0 : 1);
  const total = p.votes.reduce((a, v) => a + w(v), 0);
  const side = (yes: boolean) => p.votes.filter((v) => v.yes === yes).map((v) => ({ ...seat(v), share: total ? (100 * w(v)) / total : 0 })).sort((a, b) => b.share - a.share);
  const all = (p.yes ?? 0) + (p.no ?? 0);
  return { kind: 'vote', ...head, basis: BASIS[p.basis] ?? 'one vote each', yes: side(true), no: side(false),
    yesShare: p.yes != null && all > 0 ? (100 * p.yes) / all : undefined };
}

/** Each living seat's percent of the vote now, when votes weigh income or properties: the book's voters
 *  are the seats that make pacts or have voted (people on the other side don't vote). */
function powerNow(data: NewsData, now: TurnStats, basis: string): Map<string, { ref: Ref; share: number }> | null {
  if (!BASIS[basis]) return null;
  const voters = new Map<string, Ref>();
  for (const r of [...data.pacts, ...(data.book?.proposals.flatMap((p) => p.votes) ?? [])]) voters.set(r.pid, { pid: r.pid, name: r.name });
  const rows = [...voters.values()].filter((r) => now.players[r.pid] && !now.players[r.pid].eliminated)
    .map((r) => ({ ref: r, w: (basis === 'income' ? now.players[r.pid].income : now.players[r.pid].properties) || 0 }));
  const total = rows.reduce((a, r) => a + r.w, 0);
  return rows.length > 1 && total > 0 ? new Map(rows.map((r) => [r.ref.pid, { ref: r.ref, share: (100 * r.w) / total }])) : null;
}

/** Everything a quiet ping could show, the most important first. */
export function newsItems(data: NewsData | null | undefined, now: TurnStats, mem: NewsMemory = {}): NewsItem[] {
  if (!data) return [];
  const out: NewsItem[] = [], seat = seatNamer(now), seen = new Set(mem.shown ?? []), day = now.day;
  const recent = (d: number | undefined) => d != null && d >= day - FRESH_DAYS;
  const { pacts, book } = data;

  const betrayal = [...pacts].reverse().find((e): e is Extract<PactEntry, { event: 'betrayal' }> =>
    e.event === 'betrayal' && e.victims.length > 0 && recent(e.day) && !seen.has(`b${e.seq}`));
  if (betrayal) { const it = pactItem(pacts, now, mem, betrayal); if (it) out.push(it); }

  if (book) {
    const breaks = book.laws.flatMap((l) => l.breaks.map((b) => ({ l, b, key: `k${l.id}:${b.day}:${b.pid}` })))
      .filter((x) => recent(x.b.day) && !seen.has(x.key)).sort((x, y) => Number(y.b.betrayal) - Number(x.b.betrayal) || y.b.day - x.b.day);
    if (breaks.length) {
      const { l, b, key } = breaks[0], p = book.proposals.find((q) => q.id === l.proposal), who = seat(b).label;
      const voted = p?.votes.find((v) => v.pid === b.pid);
      const head = { tag: b.betrayal ? 'Law betrayed' : 'Law broken', bad: true, headline: `${who} broke “${l.title}”`,
        text: voted ? `${who} had voted ${voted.yes ? 'for' : 'against'} it on day ${p!.closedDay ?? p!.day}.` : '', quote: l.text };
      out.push({ topic: b.betrayal ? 'betrayal' : 'break', key, council: true,
        card: p ? voteCard(p, seat, head) : { kind: 'vote', ...head, basis: '', yes: [], no: [] } });
    }
    const passed = [...book.proposals].reverse().find((p) => p.status === 'passed' && recent(p.closedDay) && !seen.has(`l${p.id}`));
    if (passed) {
      out.push({ topic: 'passed', key: `l${passed.id}`, council: true,
        card: voteCard(passed, seat, { tag: PASSED[passed.kind] ?? 'Passed', headline: titleOf(passed, book), text: passed.kind === 'repeal' || passed.text === passed.title ? '' : passed.text }) });
    }
    const open = [...book.proposals].reverse().find((p) => p.status === 'open');
    const power = powerNow(data, now, open ? open.basis || book.voters : book.voters);
    if (open && !seen.has(`v${open.id}:${day}`)) {
      const votes = new Map(open.votes.map((v) => [v.pid, v.yes]));
      const tag = PROPOSED[open.kind] ?? 'Vote open';
      out.push({ topic: 'vote', key: `v${open.id}:${day}`, council: true, card: power
        ? { kind: 'power', tag, headline: titleOf(open, book), rows: [...power].map(([pid, r]) => ({ ...seat(r.ref), share: r.share,
          ...(open.secret ? {} : { vote: votes.has(pid) ? (votes.get(pid) ? 'yes' as const : 'no' as const) : 'none' as const }) })).sort((a, b) => b.share - a.share) }
        : voteCard(open, seat, { tag, headline: titleOf(open, book), text: open.kind === 'repeal' ? '' : open.text }) });
    }
    if (power && mem.power) {
      const moved = [...power].map(([pid, r]) => ({ pid, r, was: mem.power![pid] })).filter((x) => x.was != null)
        .sort((a, b) => Math.abs(b.r.share - b.was) - Math.abs(a.r.share - a.was))[0];
      if (moved && Math.abs(moved.r.share - moved.was) >= POWER_MOVED) {
        out.push({ topic: 'power', key: 'power', council: true, card: { kind: 'power', tag: 'Voting power',
          headline: `${seat(moved.r.ref).label} now has ${Math.round(moved.r.share)}% of the vote, ${moved.r.share > moved.was ? 'up' : 'down'} from ${Math.round(moved.was)}%`,
          rows: [...power].map(([pid, r]) => ({ ...seat(r.ref), share: r.share, was: mem.power![pid] })).sort((a, b) => b.share - a.share) } });
      }
    }
  }
  // The pacts: once a game day, and again the same day only when a pact changed since the last picture.
  const it = pactItem(pacts, now, mem);
  if (it?.card.kind === 'pacts' && (mem.pactDay !== day || it.card.fresh.length)) out.push(it);
  return out;
}

/** This game's news memory, kept beside the picker's (GroupGame.pickMemory.news). */
export function loadNewsMemory(raw: any, gameId: string): NewsMemory {
  return raw?.gameId === gameId && raw.news && typeof raw.news === 'object' ? raw.news : {};
}

/** The chat's news memory after a ping that showed `shown` (or none of it). */
export function rememberNews(mem: NewsMemory, data: NewsData | null | undefined, now: TurnStats, shown?: NewsItem): NewsMemory {
  if (!data) return mem;
  const next: NewsMemory = { ...mem };
  if (shown) next.shown = [...(mem.shown ?? []), ...(shown.key === 'pacts' || shown.key === 'power' ? [] : [shown.key])].slice(-40);
  if (shown?.card.kind === 'pacts') { next.seq = data.pacts.at(-1)?.seq ?? 0; next.pactDay = now.day; }
  if (data.book && (!mem.power || shown?.card.kind === 'power')) {
    const p = powerNow(data, now, data.book.voters);
    if (p) next.power = Object.fromEntries([...p].map(([pid, r]) => [pid, Math.round(r.share * 10) / 10]));
  }
  return next;
}

/** The law book's link, only beside council news and only once there is a law to read. */
export async function lawsLink(item: NewsItem, data: NewsData, cfg: NewsConfig | null = newsConfig(), fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  if (!item.council || !data.book?.laws.length || !cfg?.lawsLink) return undefined;
  try {
    const res = await fetchImpl(cfg.lawsLink, { method: 'HEAD', signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? cfg.lawsLink : undefined; // never a dead link
  } catch {
    return undefined;
  }
}

/** The news as a PNG from the dashboard (/api/card/news beside NOTIFY_RENDER_URL), or null. */
export async function newsCardPng(card: NewsCard, title: string, renderUrl: string | undefined, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (!renderUrl) return null;
  try {
    const bypass = process.env.RENDER_BYPASS_TOKEN;
    const res = await fetchImpl(new URL('/api/card/news', renderUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        ...(bypass ? { 'x-vercel-protection-bypass': bypass, cookie: `x-vercel-protection-bypass=${bypass}` } : {}) },
      body: JSON.stringify({ title, card }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.warn(`[news] card failed: ${res.status}`);
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.warn('[news] card failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
