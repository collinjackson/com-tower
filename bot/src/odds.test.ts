import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartPoints, fetchOdds, oddsChart } from './odds.ts';

const sides = [{ players: ['A', 'B'], chance: 0.3, army: 'os' }, { players: ['Bot', 'Bot'], chance: 0.7, army: 'rf' }];

test('chartPoints: now stands in for the start of the current turn', () => {
  const history = [
    { day: 3, chances: [0.5, 0.5], seat: 0, seats: 4, army: 'os' },
    { day: 3, chances: [0.45, 0.55], seat: 1, seats: 4, army: 'bm' },
  ];
  const same = chartPoints({ day: 3, sides, history, turn: { day: 3, seat: 1, seats: 4, army: 'bm' } });
  assert.deepEqual(same.map((p) => [p.day, p.seat, p.chances[0]]), [[3, 0, 0.5], [3, 1, 0.3]]);
  const next = chartPoints({ day: 3, sides, history, turn: { day: 3, seat: 2, seats: 4, army: 'rf' } });
  assert.deepEqual(next.map((p) => [p.day, p.seat, p.army]), [[3, 0, 'os'], [3, 1, 'bm'], [3, 2, 'rf']]);
  // An older service: one point a day, no seats; today's equal point isn't repeated.
  const old = chartPoints({ day: 4, sides, history: [{ day: 3, chances: [0.4, 0.6] }, { day: 4, chances: [0.3, 0.7] }] });
  assert.equal(old.length, 2);
});

test('fetchOdds keeps each point\'s seat and the turn, and drops malformed ones', async () => {
  const body = { day: 3, team: true, sides, turn: { day: 3, seat: 2, seats: 12, army: 'ge', player: 'n' },
    history: [{ day: 3, chances: [0.5, 0.5], seat: 0, seats: 12, army: 'os', player: 'r' }, { day: 3, chances: [0.4, 0.6], seat: 13, seats: 12 }] };
  const f = (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  const o = await fetchOdds(1, { url: 'http://x/odds' }, f, 1000, true);
  assert.deepEqual(o!.turn, { day: 3, seat: 2, seats: 12, army: 'ge', player: 'n' });
  assert.deepEqual(o!.history, [{ day: 3, chances: [0.5, 0.5], seat: 0, seats: 12, army: 'os', player: 'r' }, { day: 3, chances: [0.4, 0.6] }]);
});

test('oddsChart sends seats and armies, and says what is plotted', async () => {
  let body: any;
  const f = (async (_u: string, init: RequestInit) => { body = JSON.parse(init.body as string); return new Response(new Uint8Array([1])); }) as unknown as typeof fetch;
  await oddsChart({ day: 3, team: true, sides, history: [{ day: 2, chances: [0.5, 0.5], seat: 4, seats: 12, army: 'bh' }],
    turn: { day: 3, seat: 0, seats: 12, army: 'os' } }, 7, 'G', 'https://dash.example/api/notify/render', f);
  assert.deepEqual(body.points, [{ day: 2, chances: [0.5, 0.5], seat: 4, seats: 12, army: 'bh' }, { day: 3, chances: [0.3, 0.7], seat: 0, seats: 12, army: 'os' }]);
  assert.equal(body.subtitle, 'Day 2–3 · win chance at the start of each turn; strip: whose turn');
});
