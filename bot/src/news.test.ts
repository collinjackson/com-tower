import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearNewsCache, fetchNews, lawsLink, loadNewsMemory, newsConfig, newsItems, parseBook, parsePacts, plain, rememberNews, type NewsData } from './news.ts';
import { emptyMemory, pick, WEIGHTS, type PickInput } from './interest.ts';
import type { TurnStats } from './stats.ts';

const seat = (username: string, coName: string, order: number, income: number, eliminated = false) =>
  ({ username, coName, countryCode: 'os', order, income, properties: income / 1000, eliminated, unitValue: 0, unitCount: 0, funds: 0, team: String(order) });
const now = (day: number, dave = 10000) => ({ day, turnPlayerId: '9', players: {
  '1': seat('Bot', 'Andy', 1, 10000), '2': seat('Bot', 'Nell', 2, 10000), '3': seat('Bot', 'Koal', 3, dave), '9': seat('ann', 'Sami', 4, 50000) } }) as unknown as TurnStats;
const who = (pid: number) => ({ pid, name: ['', 'Andy', 'Nell', 'Koal'][pid], co: ['', 'Andy', 'Nell', 'Koal'][pid] });
const pacts = (seq: number, day: number, pid: number, to: number[]) => ({ seq, day, event: 'pacts', ...who(pid), pacts: to.map(who) });
const A = [pacts(1, 1, 1, [2]), pacts(2, 1, 2, [1]), pacts(3, 1, 3, [1])];
const data = (entries: unknown[], book: unknown = null): NewsData => ({ pacts: parsePacts({ entries }), book: parseBook(book) });
const law = (o = {}) => ({ id: 1, title: 'Quiet center', text: 'Stay out of the center.', proposal: 4, breaks: [], ...o });
const vote = (pid: number, yes: boolean, weight = 10000) => ({ ...who(pid), yes, weight });
const prop = (o = {}) => ({ id: 4, kind: 'law', title: 'Quiet center', text: 'Stay out of the center.', status: 'passed', day: 3, closed_day: 3, basis: 'income', ballots: 'public',
  yes: 20000, no: 10000, votes: [vote(1, true), vote(2, true), vote(3, false)], ...o });
const book = (o = {}) => ({ format: 1, rules: { voters: 'income' }, laws: [law()], proposals: [prop()], ...o });

beforeEach(clearNewsCache);
const cfg = { pactsUrl: 'https://news.test/pacts.json', councilUrl: 'https://news.test/council.json', lawsLink: 'https://news.test/laws' };
const server = (docs: Record<string, unknown>, asked: string[] = []) => (async (u: string) => {
  asked.push(u);
  const d = docs[u.replace('https://news.test/', '')];
  return d === undefined ? new Response('no', { status: 404 }) : new Response(JSON.stringify(d));
}) as unknown as typeof fetch;

test('no source, no news; and the source is never told of a game it does not list', async () => {
  assert.equal(newsConfig({}), null);
  assert.equal(await fetchNews('7', null), null);
  const asked: string[] = [];
  assert.equal(await fetchNews('7', cfg, server({ 'pacts.json?games=1': { games: [{ game: 8 }] } }, asked)), null);
  assert.deepEqual(asked, ['https://news.test/pacts.json?games=1']);
});

test('a listed game is read once a minute; a council that is missing or has no book leaves the pacts', async () => {
  const asked: string[] = [], docs = { 'pacts.json?games=1': { games: [{ game: 7 }] }, 'pacts.json?game=7': { game: 7, entries: A } };
  const f = server(docs, asked);
  const d = await fetchNews('7', cfg, f);
  assert.equal(d?.pacts.length, 3);
  assert.equal(d?.book, null);
  await fetchNews('7', cfg, f);
  assert.equal(asked.length, 3);
  clearNewsCache();
  assert.equal((await fetchNews('7', cfg, server({ ...docs, 'council.json?game=7': { none: true } })))?.book, null);
});

test('a source that fails, hangs up or sends junk is only a ping without news', async () => {
  assert.equal(await fetchNews('7', cfg, (async () => { throw new Error('down'); }) as unknown as typeof fetch), null);
  clearNewsCache();
  assert.equal(await fetchNews('7', cfg, (async () => new Response('<html>')) as unknown as typeof fetch), null);
  assert.equal(await fetchNews('7', { pactsUrl: 'not a url' }), null);
  assert.deepEqual(parsePacts({ entries: [null, 3, { event: 'pacts' }, { event: 'pacts', pid: 'x', seq: 1 }] }), []);
  assert.deepEqual(newsItems(data([null, { event: 'betrayal', pid: 1, seq: 1, victims: 'all' }], { format: 1, laws: [{}], proposals: 'x' }), now(2)), []);
});

test('text from bots is one plain line, cut to length', () => {
  assert.equal(plain('a\n\u202eb\u0000  c', 20), 'a b c');
  assert.equal(plain('x'.repeat(50), 10), `${'x'.repeat(9)}…`);
  assert.equal(plain({ a: 1 }, 10), '');
});

test('the pacts show once a day, again only when one changed, and name what changed', () => {
  const d = data(A), [first] = newsItems(d, now(2));
  assert.ok(first.card.kind === 'pacts');
  assert.equal(first.card.lines[0].text, '1 two-way pact, 1 one-way');
  assert.deepEqual(first.card.cells, [['self', 'both', 'from'], ['both', 'self', ''], ['to', '', 'self']]);
  const mem = rememberNews({}, d, now(2), first);
  assert.deepEqual(newsItems(d, now(2), mem), []);
  assert.equal(newsItems(d, now(3), mem).length, 1);
  const later = data([...A, pacts(4, 2, 1, [2, 3]), pacts(5, 2, 2, [])]);
  const [it] = newsItems(later, now(2), mem);
  assert.ok(it.card.kind === 'pacts');
  assert.deepEqual(it.card.lines.map((l) => l.text), ['New pact: Andy + Koal', 'Ended: Andy + Nell']);
});

test('a betrayal shows until a ping has carried it, or it is old', () => {
  const d = data([...A, pacts(4, 2, 1, []), { seq: 5, day: 2, event: 'betrayal', ...who(1), victims: [who(2)] }]);
  const mem = rememberNews({}, data(A), now(1), newsItems(data(A), now(1))[0]);
  const [it] = newsItems(d, now(2), mem);
  assert.equal(it.topic, 'betrayal');
  assert.ok(it.card.kind === 'pacts' && it.card.cells[0][1] === 'broke');
  assert.equal(it.card.kind === 'pacts' && it.card.lines[0].text, 'Andy broke its pact with Nell');
  assert.ok(newsItems(d, now(2), rememberNews(mem, d, now(2))).some((x) => x.topic === 'betrayal')); // another picture won
  assert.ok(!newsItems(d, now(2), rememberNews(mem, d, now(2), it)).some((x) => x.topic === 'betrayal'));
  assert.ok(!newsItems(d, now(4), mem).some((x) => x.topic === 'betrayal'));
});

test('a passed law carries its vote as shares; a repeal goes by the law, not "Repeal law 1:" again', () => {
  const [it] = newsItems(data([], book()), now(3));
  assert.ok(it.topic === 'passed' && it.card.kind === 'vote');
  assert.equal(Math.round(it.card.yesShare!), 67);
  assert.deepEqual(it.card.yes.map((v) => Math.round(v.share)), [33, 33]);
  const repeal = prop({ id: 5, kind: 'repeal', title: 'Repeal law 1: Quiet center', repeals: 1 });
  for (const laws of [[law()], []]) {
    const [r] = newsItems(data([], book({ laws, proposals: [repeal] })), now(3));
    assert.ok(r.card.kind === 'vote');
    assert.deepEqual([r.card.tag, r.card.headline, r.card.text], ['Law repealed', 'Quiet center', '']);
  }
});

test('a broken law keeps the law\'s words apart from ours', () => {
  const [it] = newsItems(data([], book({ laws: [law({ breaks: [{ day: 5, seat: who(3), betrayal: true }] })] })), now(5));
  assert.ok(it.topic === 'betrayal' && it.card.kind === 'vote');
  assert.equal(it.card.text, 'Koal had voted against it on day 3.');
  assert.equal(it.card.quote, 'Stay out of the center.');
});

test('an open vote shows each living bot\'s power and vote, never a secret one\'s', () => {
  const open = prop({ status: 'open', day: 5, closed_day: null, votes: [vote(1, true)] });
  const card = (p: object) => newsItems(data(A, book({ proposals: [p] })), now(5)).find((x) => x.topic === 'vote')!.card;
  const c = card(open);
  assert.ok(c.kind === 'power' && c.rows.length === 3); // ann is no voter
  assert.deepEqual(c.rows.map((r) => r.vote).sort(), ['none', 'none', 'yes']);
  const s = card({ ...open, ballots: 'secret', votes: null });
  assert.ok(s.kind === 'power' && s.rows.every((r) => r.vote === undefined));
});

test('voting power is news when a share moved a lot', () => {
  const d = data(A, book({ proposals: [] })), mem = rememberNews({}, d, now(5));
  assert.ok(!newsItems(d, now(5), mem).some((x) => x.topic === 'power'));
  const it = newsItems(d, now(6, 20000), mem).find((x) => x.topic === 'power');
  assert.ok(it?.card.kind === 'power');
  assert.equal(it.card.headline, 'Koal now has 50% of the vote, up from 33%');
});

test('the law book is linked beside council news only, once there is a law and the page answers', async () => {
  const d = data(A, book()), items = newsItems(d, now(3));
  const page = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;
  const passed = items.find((x) => x.topic === 'passed')!;
  assert.equal(await lawsLink(passed, d, cfg, page(200)), cfg.lawsLink);
  assert.equal(await lawsLink(passed, d, cfg, page(404)), undefined);
  assert.equal(await lawsLink(items.find((x) => x.topic === 'pacts')!, d, cfg, page(200)), undefined);
  assert.equal(await lawsLink(passed, data(A, book({ laws: [] })), cfg, page(200)), undefined);
  assert.equal(await lawsLink(passed, d, null, page(200)), undefined);
});

test('news memory: a new game starts fresh, and Firestore can store it', () => {
  assert.deepEqual(loadNewsMemory({ gameId: '7', news: { seq: 3 } }, '7'), { seq: 3 });
  assert.deepEqual(loadNewsMemory({ gameId: '6', news: { seq: 3 } }, '7'), {});
  const d = data(A, book()), m = rememberNews({}, d, now(3), newsItems(d, now(3)).at(-1));
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m);
  assert.ok(Object.values(m).every((v) => v !== undefined));
});

test('news beats a quiet reel only when it is big, and never a battle reel', () => {
  const p = (top: number, kill: boolean, news: PickInput['news']) => pick({ now: now(5), reel: { top, kill }, news }, emptyMemory()).format;
  for (const n of ['betrayal', 'break', 'passed'] as const) {
    assert.equal(p(4000, false, n), 'news');
    assert.equal(p(4800, true, n), 'reel');
  }
  for (const n of ['vote', 'power', 'pacts'] as const) {
    assert.equal(p(4000, false, n), 'reel');
    assert.equal(p(0, false, n), 'news');
    assert.ok(WEIGHTS.news[n] > WEIGHTS.textFloor);
  }
  assert.equal(p(0, false, null), 'text');
});
