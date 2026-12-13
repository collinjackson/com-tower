import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOddsPng, deltaE, NEUTRAL_PAIR, oddsX, sideColors } from './odds-chart.ts';

test('a point sits at its day plus its seat\'s share of the day', () => {
  assert.equal(oddsX({ day: 3, chances: [], seat: 0, seats: 12 }), 3);
  assert.equal(oddsX({ day: 3, chances: [], seat: 6, seats: 12 }), 3.5);
  assert.equal(oddsX({ day: 3, chances: [] }), 3); // one point a day (an older service)
});

test('sides take their first seat\'s colour unless two are alike', () => {
  // Orange Star and Red Fire (1775418's two teams) are both red: the neutral pair instead.
  assert.ok(deltaE('#ff4f4e', '#c27184') < 20);
  assert.deepEqual(sideColors([{ label: 'a', army: 'os' }, { label: 'b', army: 'rf' }]), NEUTRAL_PAIR);
  const own = sideColors([{ label: 'a', army: 'os' }, { label: 'b', army: 'bm' }]);
  assert.notDeepEqual(own, NEUTRAL_PAIR);
});

test('renders per-turn points with a seat strip', () => {
  const png = buildOddsPng({
    title: 'Odds', subtitle: 'test',
    sides: [{ label: 'A & B', army: 'os' }, { label: 'Bot', army: 'rf' }],
    points: [0, 1, 2, 3, 0, 1].map((seat, i) => ({ day: 2 + Math.floor(i / 4), seat, seats: 4, army: ['os', 'bm', 'rf', 'gs'][seat], chances: [0.5 - i / 20, 0.5 + i / 20] })),
  });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});
