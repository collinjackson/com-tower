import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChartAsk, pickForAsk, pickMetric, swing, whyNoChart } from './featured.ts';
import { buildFeaturedGif, crowdRows } from './featured-chart.ts';
import type { Series } from './turn-series.ts';

const line = (key: string, values: number[], army = 'os'): Series => ({
  key,
  label: key,
  army,
  points: values.map((value, i) => ({ day: 1 + Math.floor(i / 2), turn: (i % 2) / 2, value })),
});

test('swing is the change in the leader-to-last spread, over the leader', () => {
  // Two players: one round is 2 points back, spread 0 (50 vs 50); now 40 (100 vs 60); leader 100.
  assert.equal(swing([line('a', [50, 60, 100]), line('b', [50, 50, 60])]), 0.4);
  assert.equal(swing([line('a', [1, 2]), line('b', [1, 2])]), 0, 'too few points');
});

test('pickMetric features the biggest swing and never repeats the last one', () => {
  const byMetric = {
    armyValue: [line('a', [50, 60, 100]), line('b', [50, 50, 60])], // 0.4
    unitCount: [line('a', [5, 5, 6]), line('b', [5, 5, 5])], // ~0.17
    properties: [line('a', [10, 10, 10]), line('b', [10, 10, 10])], // 0
  };
  assert.equal(pickMetric(byMetric), 'armyValue');
  assert.equal(pickMetric(byMetric, 'armyValue'), 'unitCount');
  assert.equal(pickMetric({ armyValue: [line('a', [1]), line('b', [1])] }), null, 'no history yet');
});

test('the featured chart is an animated GIF that holds its last frame', async () => {
  const gif = await buildFeaturedGif({
    series: [line('a', [10, 20, 30, 50], 'os'), line('b', [10, 15, 15, 20], 'bm')],
    title: 'Army value',
    isMoney: true,
    steps: 4,
    hold: 2,
    width: 320,
    height: 180,
  });
  assert.equal(gif.frames, 6);
  assert.equal(gif.data.subarray(0, 6).toString('latin1'), 'GIF89a');
});

const ask = (avoid: string[] = [], fog = false) => ({ avoid, fog, highlight: [] });

test('a smart ping charts what moved, not what the chat just saw', () => {
  const byMetric = {
    armyValue: [line('a', [50, 60, 100]), line('b', [50, 50, 60])], // 0.4
    unitCount: [line('a', [5, 5, 6]), line('b', [5, 5, 5])], // ~0.17
    properties: [line('a', [10, 10, 10]), line('b', [10, 10, 10])], // still
  };
  assert.equal(pickForAsk(byMetric, ask()), 'armyValue');
  assert.equal(pickForAsk(byMetric, ask(['armyValue'])), 'unitCount');
  assert.equal(pickForAsk(byMetric, ask(['unitCount', 'armyValue'])), 'unitCount', 'nothing else moved: the older one again');
  assert.equal(pickForAsk({ armyValue: byMetric.armyValue }, ask(['armyValue'])), null, 'never the latest chart again');
  assert.equal(pickForAsk(byMetric, ask([], true)), null, 'fog hides armies, and properties are flat');
});

test('a smart ping has no chart before every player has moved', () => {
  const crowd = Array.from({ length: 16 }, (_, k) => ({ key: `p${k}`, label: 'Bot',
    points: Array.from({ length: 5 }, (_, i) => ({ day: 1, turn: i / 16, value: k ? 0 : i })) }));
  assert.equal(pickForAsk({ armyValue: crowd }, ask()), null);
});

test('the chart request is read defensively', () => {
  assert.equal(parseChartAsk(undefined), null);
  assert.deepEqual(parseChartAsk({ avoid: ['income', 3], fog: 'yes' }), { avoid: ['income'], fog: false, highlight: [] });
});

test('a crowded chart names the chat\'s players and the leaders, and tells same-named bots apart by army', async () => {
  const series: Series[] = Array.from({ length: 16 }, (_, k) => ({
    ...line(`p${k}`, [1, 2, 20 - k]),
    label: k === 15 ? 'Ann' : k === 14 ? 'Bo' : 'Bot',
    country: `Army ${k}`,
  }));
  series[2].points[2].value = 20; // level with the leader
  const rows = crowdRows(series, ['ann', 'BO']);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.slice(-2).map((r) => [r.rank, r.name, r.sub]), [[15, 'Bo', 'Army 14'], [16, 'Ann', 'Army 15']]);
  assert.deepEqual(rows.slice(0, 3).map((r) => [r.rank, r.name, r.sub]), [[1, 'Army 0', 'Bot'], [1, 'Army 2', 'Bot'], [3, 'Army 1', 'Bot']]);
  const gif = await buildFeaturedGif({ series, title: 'Income', isMoney: true, steps: 3, hold: 1, highlight: ['Ann'] });
  assert.deepEqual([gif.width, gif.height, gif.frames], [640, 640, 4]);
});

test('everyone grew alike: no chart on day 2, the growth from day 3, and the reason is told', () => {
  const ask = { avoid: [], fog: false, highlight: [] };
  // Two players 1000 apart, both gaining `gain` each day; one point a day each.
  const race = (days: number, gain: number, gap = 1000) => ({ armyValue: [0, gap].map((g, i) => ({ key: String(i), label: 'p', points: Array.from({ length: days * 2 }, (_, k) => ({
    day: 1 + Math.floor(k / 2), turn: (k % 2) / 2, value: 5000 + g + gain * Math.floor(k / 2) })) })) });
  assert.equal(pickForAsk(race(2, 5000), ask), null);
  assert.equal(whyNoChart(race(2, 5000), ask), 'the gap between first and last is the same as a round ago');
  assert.equal(pickForAsk(race(3, 5000), ask), 'armyValue');
  assert.equal(pickForAsk(race(3, 100), ask), null); // hardly grew
  assert.equal(pickForAsk(race(3, 5000, 0), ask), null); // one line on top of the other
  assert.equal(pickForAsk(race(3, 5000), { ...ask, avoid: ['armyValue'] }), null); // just shown
  assert.equal(whyNoChart(race(3, 5000), { ...ask, fog: true }), 'no turns recorded');
  assert.equal(whyNoChart(race(1, 5000), ask), 'less than a full round recorded');
});
