import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractGameIdFromArg, parseRecapArgs, takeRecapQuota } from './recap.ts';

test('/recap takes nothing, fresh, a game id or link, or both in either order', () => {
  assert.deepEqual(parseRecapArgs([]), { gameId: undefined, fresh: false });
  assert.deepEqual(parseRecapArgs(['fresh']), { gameId: undefined, fresh: true });
  assert.deepEqual(parseRecapArgs(['1548776']), { gameId: '1548776', fresh: false });
  assert.deepEqual(parseRecapArgs(['https://awbw.amarriner.com/game.php?games_id=1548776', 'fresh']), { gameId: '1548776', fresh: true });
  assert.deepEqual(parseRecapArgs(['FRESH', 'https://com-tower.vercel.app/game/1548776']), { gameId: '1548776', fresh: true });
  assert.equal(parseRecapArgs(['banana']).error, 'banana');
  assert.equal(parseRecapArgs(['1548776', '1548777']).error, '1548777');   // one game at a time
  assert.equal(extractGameIdFromArg('12'), null);
});

test('a chat recaps at most 3 new games a day; a repeat is free and the count resets daily', () => {
  const day1 = new Date('2026-11-28T10:00:00Z');
  let q = undefined as ReturnType<typeof takeRecapQuota>['quota'] | undefined;
  for (const [g, used] of [['1', 1], ['2', 2], ['1', 2], ['3', 3]] as const) {
    const r = takeRecapQuota(q, g, day1);
    assert.equal(r.ok, true);
    assert.equal(r.used, used);
    q = r.quota;
  }
  assert.equal(takeRecapQuota(q, '4', day1).ok, false);
  assert.equal(takeRecapQuota(q, '2', day1).ok, true);
  const next = takeRecapQuota(q, '4', new Date('2026-11-29T00:00:01Z'));
  assert.deepEqual([next.ok, next.used, next.quota.games], [true, 1, ['4']]);
});
