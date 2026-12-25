import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMemory, parsePingsArg, pingsMode, roundBefore, sampleAt, storeMemory } from './smart-ping.ts';
import { emptyMemory, oddsInput, pick, remember } from './interest.ts';
import { parseBoardFacts } from './board-facts.ts';
import type { TurnStats } from './stats.ts';

const p = (username: string, team: string, order: number) =>
  ({ username, team, order, eliminated: false, unitValue: 0, unitCount: 0 });
const s = (day: number, mover: string): TurnStats => ({ day, turnPlayerId: mover, players: { '1': p('Ann', '1', 1), '2': p('Bo', '2', 2) } });

test('/pings: smart or reel, reel by default', () => {
  assert.equal(pingsMode({}), 'reel');
  assert.equal(pingsMode({ pickMode: 'smart' }), 'smart');
  assert.equal(parsePingsArg('smart'), 'smart');
  assert.equal(parsePingsArg('reels'), 'reel');
  assert.equal(parsePingsArg(''), undefined);
  assert.equal(parsePingsArg('loud'), 'bad');
});

test('memory survives Firestore (no nested arrays) and resets for a new game', () => {
  const m = { recent: ['card' as const], lastChart: { '1': 0.6, '2': 0.4 }, facts: [['lead:income:1', 'out:2'], []] };
  const stored = storeMemory(m, '42');
  assert.ok((stored.facts as unknown[]).every((f) => typeof f === 'string'));
  assert.deepEqual(loadMemory(stored, '42'), m);
  assert.deepEqual(loadMemory(stored, '43'), { recent: [], facts: [] });
});

test('samples: the last ping and a round ago', () => {
  const all = [s(3, '1'), s(3, '2'), s(4, '1'), s(4, '2')];
  assert.equal(sampleAt(all, 3, 'bo'), all[1]);
  assert.equal(roundBefore(all, all[3]), all[1]);
});

test('odds by side key, averaged over the last round', () => {
  const o = { day: 4, sides: [{ players: ['Bo'], chance: 0.7 }, { players: ['Ann'], chance: 0.3 }],
    history: [{ day: 4, chances: [0.5, 0.5] }] };
  const got = oddsInput(o, s(4, '1'))!;
  assert.deepEqual(got.chances, { '2': 0.6, '1': 0.4 });
  assert.equal(got.points, 2);
  assert.equal(oddsInput({ sides: [{ players: ['Zed'], chance: 1 }, { players: ['Ann'], chance: 0 }] }, s(4, '1')), null);
});

test('board facts from a game page: neutral count and an HQ under capture', () => {
  const html = [
    'let playersInfo = {"1":{"players_id":1,"players_team":"1","users_username":"Ann"},"2":{"players_id":2,"players_team":"2","users_username":"Bo"}};',
    'let unitsInfo = {"9":{"units_players_id":1,"units_x":3,"units_y":4,"units_hit_points":7,"units_carried":"N"}};',
    'let buildingsInfo = {"3":{"4":{"buildings_x":3,"buildings_y":4,"buildings_capture":13,"buildings_players_id":2,"terrain_name":"Blue Moon HQ"}},'
      + '"5":{"5":{"buildings_x":5,"buildings_y":5,"buildings_capture":20,"buildings_players_id":"","terrain_name":"Neutral City"},'
      + '"6":{"buildings_x":5,"buildings_y":6,"buildings_capture":20,"buildings_players_id":"","terrain_name":"Plain"}}};',
    '',
  ].join('\n');
  assert.deepEqual(parseBoardFacts(html), { neutral: 1, total: 2, hqCaptures: [{ owner: 'Bo', by: 'Ann', left: 13, hp: 7 }], fog: false });
});

test('a chart on a text ping: remembered per chat, two at most, and never felt by the picker', () => {
  const input = { now: s(4, '1') };
  const p = pick(input);
  assert.equal(p.format, 'text');
  const one = remember(emptyMemory(), p, input, 'income');
  assert.deepEqual([one.recent, one.charts], [['text'], ['income']]);
  assert.deepEqual(loadMemory(storeMemory(one, '42'), '42').charts, ['income']);
  assert.equal(loadMemory(storeMemory(one, '42'), '43').charts, undefined);
  const three = remember(remember(one, p, input, 'armyValue'), p, input, 'properties');
  assert.deepEqual(three.charts, ['armyValue', 'properties']);
  assert.deepEqual(remember(three, p, input).charts, ['properties'], 'a ping without a chart frees the oldest');
  assert.deepEqual(pick(input, three).candidates, pick(input, { ...three, charts: undefined }).candidates);
});
