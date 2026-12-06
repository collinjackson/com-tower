import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRulesArgs, takeRulesQuota } from './args.ts';
import { formatOdds, oddsChart, oddsConfig } from '../odds.ts';

test('parseRulesArgs: question, wrong, empty', () => {
  assert.deepEqual(parseRulesArgs([]), { kind: 'empty' });
  assert.deepEqual(parseRulesArgs(['can', 'a', 'Lander', 'unload?']), { kind: 'ask', question: 'can a Lander unload?' });
  assert.deepEqual(parseRulesArgs(['wrong:', 'it', 'can']), { kind: 'wrong', correction: 'it can' });
  assert.deepEqual(parseRulesArgs(['Wrong']), { kind: 'wrong', correction: '' });
  assert.equal(parseRulesArgs(['wrongly', 'placed']).kind, 'ask');
});

test('takeRulesQuota caps a day and resets the next', () => {
  const d1 = new Date('2026-12-01T10:00:00Z');
  assert.deepEqual(takeRulesQuota(undefined, d1, 2), { ok: true, quota: { day: '2026-12-01', count: 1 } });
  assert.equal(takeRulesQuota({ day: '2026-12-01', count: 2 }, d1, 2).ok, false);
  assert.equal(takeRulesQuota({ day: '2026-11-30', count: 2 }, d1, 2).ok, true);
});

test('odds: URL from the note URL, and the reply line', () => {
  assert.deepEqual(oddsConfig({ STRATEGY_NOTE_URL: 'https://x.example/note', STRATEGY_NOTE_TOKEN: 't' }), { url: 'https://x.example/odds', token: 't' });
  assert.equal(oddsConfig({}), null);
  assert.equal(formatOdds({ day: 9, sides: [{ players: ['A'], chance: 0.62 }, { players: ['B', 'C'], chance: 0.38 }], rough: true, note: 'pooled' }),
    "Com Tower's odds, day 9: A 62% · B & C 38%");
  assert.equal(formatOdds({ day: 7, sides: [{ players: ['A'], chance: 0.5 }, { players: ['B'], chance: 0.5 }] }, 'game 12'),
    "Com Tower's odds for game 12, day 7: A 50% · B 50%");
  assert.equal(formatOdds({ day: 4, sides: [{ players: ['A', 'B'], chance: 0.16 }, { players: ['Bot', 'Bot', 'Bot'], chance: 0.84 }] }),
    "Com Tower's odds, day 4: A & B 16% · Bot ×3 84%");
});

test('oddsChart: history plus today, posted to the dashboard; nothing without two points', async () => {
  let sent: any;
  const f = (async (u: string, init: RequestInit) => { sent = { u: String(u), body: JSON.parse(init.body as string) }; return new Response(new Uint8Array([1, 2])); }) as unknown as typeof fetch;
  const o = { day: 4, team: true, sides: [{ players: ['A', 'B'], chance: 0.3, army: 'os', armies: ['os', 'bm'] }, { players: ['Bot', 'Bot'], chance: 0.7, army: 'bh', armies: ['bh', 'gs'] }],
    history: [{ day: 2, chances: [0.5, 0.5] }, { day: 3, chances: [0.4, 0.6] }] };
  const png = await oddsChart(o, 7, 'A game', 'https://dash.example/api/notify/render', f);
  assert.deepEqual([...png!], [1, 2]);
  assert.equal(sent.u, 'https://dash.example/api/chart/odds');
  assert.deepEqual(sent.body.points.map((p: any) => p.day), [2, 3, 4]);
  assert.deepEqual(sent.body.sides, [
    { label: 'A & B', army: 'os', names: [{ text: 'A', army: 'os' }, { text: 'B', army: 'bm' }] },
    { label: 'Bot ×2', army: 'bh', names: [{ text: 'Bot ×2', army: 'bh' }] },
  ]);
  assert.equal(await oddsChart({ ...o, history: [] }, 7, undefined, 'https://dash.example/x', f), null);
  assert.equal(await oddsChart({ ...o, history: undefined }, 7, undefined, 'https://dash.example/x', f), null);
});
