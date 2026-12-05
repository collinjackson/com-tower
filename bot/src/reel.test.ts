import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busyAnswer, failWhale, fetchRecap, fetchReel, NO_REEL, probeRecap, RECAP_BUSY, reelConfig, rememberCaptions } from './reel.ts';

test('off without a URL', async () => {
  assert.equal(reelConfig({}), null);
  assert.equal(await fetchReel(1, {}, null), null);
});

test('returns the GIF and sends the token, day and player count', async () => {
  let seen: RequestInit | undefined;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    seen = init; return new Response(JSON.stringify({ gif: 'R0lG', filename: 'day3.gif' }));
  }) as unknown as typeof fetch;
  const r = await fetchReel(42, { day: 3, players: 2 }, { url: 'http://x/reel', token: 't' }, f);
  assert.deepEqual(r, { dataB64: 'R0lG', contentType: 'image/gif', filename: 'day3.gif', captions: [] });
  assert.equal((seen!.headers as Record<string, string>).Authorization, 'Bearer t');
  assert.equal((seen!.headers as Record<string, string>)['X-Reel-Token'], 't');
  assert.deepEqual(JSON.parse(seen!.body as string), { gameId: 42, day: 3, players: 2 });
});

test('null on failures, NO_REEL when the service has nothing to record', async () => {
  const cfg = { url: 'http://x/reel' };
  const ok = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  assert.equal(await fetchReel(1, {}, cfg, ok({}, 500)), null);
  assert.equal(await fetchReel(1, {}, cfg, ok({ error: 'no finished turn found' })), NO_REEL);
  assert.equal(await fetchReel(1, {}, cfg, ok({})), NO_REEL);
  assert.equal(await fetchReel(1, {}, cfg, (async () => { throw new Error('down'); }) as unknown as typeof fetch), null);
});

test('busyAnswer: Cloud Run turning a request away, not a reel that failed', () => {
  assert.ok(busyAnswer(429, 60_000) && busyAnswer(503, 60_000));
  assert.ok(busyAnswer(500, 300));
  assert.ok(!busyAnswer(500, 45_000));
  assert.ok(!busyAnswer(400, 10) && !busyAnswer(200, 10));
});

test('a busy service (429/503) is asked again while time is left', async () => {
  const cfg = { url: 'http://x/reel' };
  let calls = 0;
  const f = (async (u: string) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    calls++;
    return calls < 3 ? new Response('', { status: calls === 1 ? 429 : 503 }) : new Response(JSON.stringify({ gif: 'R0lG' }));
  }) as unknown as typeof fetch;
  const r = await fetchReel(1, {}, cfg, f, 5000, 10, 100);
  assert.equal(calls, 3);
  assert.equal((r as { dataB64: string }).dataB64, 'R0lG');
  // No time left for another try: give up after the first 429.
  calls = -10;
  assert.equal(await fetchReel(1, {}, cfg, f, 50, 10, 100), null);
  assert.equal(calls, -9);
});

test('on Cloud Run: identity token for the service origin, own token alongside', async () => {
  const seen: Record<string, RequestInit> = {};
  const f = (async (u: string, init: RequestInit) => {
    seen[String(u)] = init;
    if (String(u).includes('metadata.google.internal')) return new Response('ID.TOKEN');
    return new Response(JSON.stringify({ gif: 'R0lG' }));
  }) as unknown as typeof fetch;
  await fetchReel(7, {}, { url: 'https://reel.example.run.app/reel', token: 't' }, f);
  const meta = Object.keys(seen).find((u) => u.includes('metadata'))!;
  assert.ok(meta.endsWith(`audience=${encodeURIComponent('https://reel.example.run.app')}`));
  const h = seen['https://reel.example.run.app/reel'].headers as Record<string, string>;
  assert.equal(h.Authorization, 'Bearer ID.TOKEN');
  assert.equal(h['X-Reel-Token'], 't');
});

test('waits up to REEL_TIMEOUT_MS, 100 s by default', () => {
  assert.equal(reelConfig({ REEL_URL: 'https://r.example/reel' })?.timeoutMs, 100_000);
  assert.equal(reelConfig({ REEL_URL: 'https://r.example/reel', REEL_TIMEOUT_MS: '45000' })?.timeoutMs, 45_000);
  assert.equal(reelConfig({ REEL_URL: 'https://r.example/reel', REEL_TIMEOUT_MS: 'soon' })?.timeoutMs, 100_000);
});

test('failWhale is addressed to the player, keeps the joke unexplained, ends with the link', () => {
  const t = failWhale('https://awbw.amarriner.com/game.php?games_id=1', 'el_mero_mero');
  assert.ok(t.startsWith('el_mero_mero: '));
  assert.match(t, /too much information to decode\."/);
  assert.doesNotMatch(t, /Cypher|Matrix/);
  assert.ok(t.endsWith('https://awbw.amarriner.com/game.php?games_id=1'));
  assert.ok(!failWhale('x').startsWith(':'));
});

test('rememberCaptions keeps the newest lines, capped', () => {
  assert.deepEqual(rememberCaptions(['a', 'b'], ['c'], 2), ['b', 'c']);
  assert.deepEqual(rememberCaptions([], ['x', 'y']), ['x', 'y']);
});

test('sends the recent lines and returns the lines shown', async () => {
  let seen: RequestInit | undefined;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    seen = init; return new Response(JSON.stringify({ gif: 'R0lG', captions: ['Not ideal.', 7] }));
  }) as unknown as typeof fetch;
  const r = await fetchReel(42, { recent: ['A Lander, briefly.'] }, { url: 'http://x/reel', token: 't' }, f);
  assert.deepEqual(JSON.parse(seen!.body as string).recent, ['A Lander, briefly.']);
  assert.deepEqual(r?.captions, ['Not ideal.']);
});

test('sends the language when there is one', async () => {
  let body: any;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata')) throw new Error('off cloud');
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ gif: 'R0lG' }), { status: 200 });
  }) as typeof fetch;
  await fetchReel(5, { language: 'Klingon' }, { url: 'https://r.example/reel' }, f);
  assert.equal(body.language, 'Klingon');
  await fetchReel(5, {}, { url: 'https://r.example/reel' }, f);
  assert.equal('language' in body, false);
  assert.equal('languages' in body, false);
});

test('sends every player\'s language and who is to move', async () => {
  let body: any;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata')) throw new Error('off cloud');
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ gif: 'R0lG' }), { status: 200 });
  }) as typeof fetch;
  await fetchReel(5, { language: 'Yoda', languages: { bob: 'Yoda' }, toMove: 'bob' }, { url: 'https://r.example/reel' }, f);
  assert.deepEqual(body.languages, { bob: 'Yoda' });
  assert.equal(body.toMove, 'bob');
});

test('a recap comes from /recap beside the reel URL, with the result and the game over', async () => {
  let url = '', seen: RequestInit | undefined;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    url = String(u); seen = init; return new Response(JSON.stringify({ video: 'AAAA', captions: ['a'] }));
  }) as unknown as typeof fetch;
  const r = await fetchRecap(42, { result: 'Red wins', over: true }, { url: 'http://x/reel', token: 't' }, f);
  assert.equal(url, 'http://x/recap');
  assert.deepEqual(r, { dataB64: 'AAAA', contentType: 'video/mp4', filename: 'recap-42.mp4', captions: ['a'] });
  assert.deepEqual(JSON.parse(seen!.body as string), { gameId: 42, result: 'Red wins', over: true });
  const ok = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  assert.equal(await fetchRecap(1, {}, { url: 'http://x/reel' }, ok({ error: 'no finished turn found' })), NO_REEL);
  assert.equal(await fetchRecap(1, {}, { url: 'http://x/reel' }, ok({}, 504)), null);
});

test('a busy service says so, and a probe asks what the archive has without a recap', async () => {
  const ok = (body: unknown) => (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    if (init?.body) assert.equal(JSON.parse(init.body as string).probe ?? null, (body as any).archived !== undefined ? true : null);
    return new Response(JSON.stringify(body));
  }) as unknown as typeof fetch;
  assert.equal(await fetchRecap(1, {}, { url: 'http://x/reel' }, ok({ error: 'busy' })), RECAP_BUSY);
  assert.deepEqual(await probeRecap(1, { url: 'http://x/reel' }, ok({ archived: 123, complete: false, busy: true })),
    { archived: 123, complete: false, busy: true });
  assert.equal(await probeRecap(1, null), null);
});

test('rememberCaptions keeps each line once (a combined reel repeats lines already remembered)', () => {
  assert.deepEqual(rememberCaptions(['a', 'b'], ['b', 'c', 'c']), ['a', 'b', 'c']);
});

test('since asks for every turn from the last ping, waits longer, and takes an MP4 back', async () => {
  let body: any;
  let signalTimeout: AbortSignal | undefined;
  const f = (async (u: string, init: RequestInit) => {
    if (String(u).includes('metadata.google.internal')) throw new Error('not on GCP');
    body = JSON.parse(String(init.body));
    signalTimeout = init.signal ?? undefined;
    return new Response(JSON.stringify({ video: 'AAAA', captions: ['x'] }));
  }) as unknown as typeof fetch;
  const r = await fetchReel(1771266, { day: 9, toMove: 'alice', since: { day: 8, player: 'alice' } }, { url: 'https://r/reel' }, f);
  assert.deepEqual(body.since, { day: 8, player: 'alice' });
  assert.equal(body.toMove, 'alice'); // the end card names the player to move, even without /language
  assert.ok(signalTimeout);
  assert.ok(r && r !== NO_REEL);
  assert.equal(r.contentType, 'video/mp4');
  assert.match(r.filename, /\.mp4$/);
  assert.deepEqual(r.captions, ['x']);
});
