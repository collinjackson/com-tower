import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMemory, pick, reelScore, oddsScore, remember, statFacts, sides, WEIGHTS, type PickInput } from './interest.ts';
import type { TurnStats } from './stats.ts';

const p = (username: string, team: string, order: number, o: Partial<TurnStats['players'][string]> = {}) =>
  ({ username, team, order, eliminated: false, unitValue: 0, unitCount: 0, funds: 0, income: 0, properties: 0, ...o });

const sample = (day: number, mover: string, a: object, b: object): TurnStats => ({
  day, turnPlayerId: mover, players: { '1': p('Ann', '1', 1, a), '2': p('Bo', '2', 2, b) },
});

test('a reel of captures alone is quiet; a kill or an HQ threat is worth far more', () => {
  const captures = reelScore({ top: 4000 });
  assert.ok(captures > 15 && captures < 25, String(captures));
  assert.ok(reelScore({ top: 4800, kill: true }) > 35);
  assert.ok(reelScore({ top: 30000, kill: true }) > 85);
  assert.equal(reelScore(null), 0);
});

test('the same chart again scores nothing; a lead change scores high', () => {
  const now = sample(8, '1', {}, {});
  const input: PickInput = { now, odds: { chances: { '1': 0.62, '2': 0.38 }, points: 5 } };
  const mem = { ...emptyMemory(), lastChart: { '1': 0.6, '2': 0.4 } };
  assert.equal(oddsScore(input, mem).score, 0);
  const flipped = { ...emptyMemory(), lastChart: { '1': 0.4, '2': 0.6 } };
  assert.ok(oddsScore(input, flipped).score >= WEIGHTS.odds.leadChange);
  assert.equal(oddsScore({ ...input, odds: { ...input.odds!, points: 1 } }, emptyMemory()).score, 0); // nothing to draw
});

test('a close race in the capture phase lifts the chart', () => {
  const input: PickInput = { now: sample(4, '1', {}, {}), board: { neutral: 30, total: 60 }, odds: { chances: { '1': 0.56, '2': 0.44 }, points: 6 } };
  const mem = { ...emptyMemory(), lastChart: { '1': 0.5, '2': 0.5 } };
  const late = { ...input, board: { neutral: 2, total: 60 } };
  assert.ok(oddsScore(input, mem).score - oddsScore(late, mem).score === WEIGHTS.odds.captureRace);
});

test('an HQ two turns from falling makes a card', () => {
  const now = sample(12, '2', {}, {});
  const facts = statFacts({ now, board: { hqCaptures: [{ owner: 'Bo', by: 'Ann', left: 14, hp: 7 }] } });
  assert.equal(facts[0].text, "Ann is 2 turns from taking Bo's HQ");
  assert.equal(facts[0].score, WEIGHTS.card.hqCapture.twoTurns);
});

test('a lead change needs a real margin, and compares against a round ago', () => {
  const round = sample(6, '1', { unitValue: 40000 }, { unitValue: 30000 });
  const last = sample(6, '2', { unitValue: 40000 }, { unitValue: 42000 }); // Bo just built: not news
  const now = sample(7, '1', { unitValue: 30000 }, { unitValue: 45000 });
  const keys = statFacts({ now, last, round }).map((f) => f.key);
  assert.ok(keys.includes('lead:unitValue:2'), keys.join());
  const close = sample(7, '1', { unitValue: 40000 }, { unitValue: 41000 });
  assert.ok(!statFacts({ now: close, last, round }).some((f) => f.key === 'lead:unitValue:2'));
  assert.ok(!statFacts({ now, last, round, board: { fog: true } }).some((f) => f.key.startsWith('lead:unitValue')));
});

test('team games group by team; a player out is the top fact', () => {
  const now: TurnStats = { day: 9, turnPlayerId: 'a', players: {
    a: p('Ann', 'A', 1), b: p('Bo', 'B', 2), c: p('Cy', 'A', 3), d: p('Di', 'B', 4, { eliminated: true }) } };
  const last: TurnStats = { ...now, players: { ...now.players, d: p('Di', 'B', 4) } };
  assert.deepEqual(sides(now).map((s) => s.label), ['Ann & Cy', 'Bo & Di']);
  assert.equal(statFacts({ now, last })[0].text, 'Di is out');
});

test('variety: a format sent last time pays for it unless it is clearly the best', () => {
  const now = sample(10, '1', {}, {});
  const quiet: PickInput = { now, reel: { top: 4000 } };
  assert.equal(pick(quiet).format, 'reel');
  assert.equal(pick(quiet, { ...emptyMemory(), recent: ['reel'] }).format, 'text');
  const big: PickInput = { now, reel: { top: 30000, kill: true } };
  assert.equal(pick(big, { ...emptyMemory(), recent: ['reel', 'reel', 'reel'] }).format, 'reel');
});

test('remember keeps the last chart and the card facts shown', () => {
  const input: PickInput = { now: sample(5, '1', {}, {}), odds: { chances: { '1': 0.8, '2': 0.2 }, points: 4 } };
  const r = pick(input);
  assert.equal(r.format, 'odds');
  const mem = remember(emptyMemory(), r, input);
  assert.deepEqual(mem.lastChart, { '1': 0.8, '2': 0.2 });
  assert.deepEqual(mem.recent, ['odds']);
  assert.equal(pick(input, mem).format === 'odds', false); // unchanged: not again
});
