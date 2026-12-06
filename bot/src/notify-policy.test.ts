import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namedKey, notifyMode, parseNotifyArg, reelSince, reelWanted, shouldPing } from './notify-policy.ts';

const players = { Alice: {}, bob: {} };

test('fun mode off means no reel, whatever else (2026-11-30: reels went out with /fun off)', () => {
  assert.equal(reelWanted({ funEnabled: false }, true), false);
  assert.equal(reelWanted({}, true), false); // unset is off here: /game sets funEnabled explicitly
  assert.equal(reelWanted({ funEnabled: true }, true), true);
  assert.equal(reelWanted({ funEnabled: true }, false), false); // no reel service
  assert.equal(reelWanted({ funEnabled: true, reminderElapsed: '2h' }, true), false); // reminders keep their own image
});

test('named mode (the default) pings only players named in the chat', () => {
  assert.equal(notifyMode({}), 'named');
  assert.equal(shouldPing({ players }, 'alice'), true); // names match without case
  assert.equal(shouldPing({ players }, 'Bob'), true);
  assert.equal(shouldPing({ dm: true, players: {} }, 'Bob'), false); // a DM watch: nobody named, no pings
  assert.equal(shouldPing({ dm: true, players }, 'alice'), true);
  assert.equal(shouldPing({ players }, 'FlakBot'), false);
  assert.equal(namedKey(players, 'ALICE'), 'Alice');
});

test('a chat with nobody named, an unknown player, or /notify all pings every turn', () => {
  assert.equal(shouldPing({ players: {} }, 'FlakBot'), true);
  assert.equal(shouldPing({}, 'FlakBot'), true);
  assert.equal(shouldPing({ players }, undefined), true);
  assert.equal(shouldPing({ players, notify: 'all' }, 'FlakBot'), true);
});

test('consecutive bot seats: no pings, then one ping whose reel starts at the last ping', () => {
  // 1771266-like: alice (named), then seven FlakBot seats, then bob (named).
  const order = ['alice', ...Array(7).fill('FlakBot'), 'bob'];
  let gg: any = { players, lastPing: undefined, lastTurn: undefined };
  const pings: Array<{ who: string; since?: { day: number; player: string } }> = [];
  for (const who of order) {
    if (!shouldPing(gg, who)) {
      gg = { ...gg, lastTurn: { day: 8, awbwUsername: who } };
      continue;
    }
    pings.push({ who, since: reelSince(gg) });
    gg = { ...gg, lastTurn: { day: 8, awbwUsername: who }, lastPing: { day: 8, awbwUsername: who } };
  }
  assert.deepEqual(pings.map((p) => p.who), ['alice', 'bob']);
  assert.equal(pings[0].since, undefined); // no ping before: the usual one-turn reel
  assert.deepEqual(pings[1].since, { day: 8, player: 'alice' }); // alice's turn and the seven bots'
});

test('no combined reel when nothing was skipped, or in all mode', () => {
  const ping = { day: 3, awbwUsername: 'alice' };
  assert.equal(reelSince({ players, lastPing: ping, lastTurn: ping }), undefined);
  assert.equal(reelSince({ players, notify: 'all', lastPing: ping, lastTurn: { day: 3, awbwUsername: 'FlakBot' } }), undefined);
  assert.deepEqual(reelSince({ players, lastPing: ping, lastTurn: { day: 3, awbwUsername: 'FlakBot' } }), { day: 3, player: 'alice' });
});

test('/notify arguments', () => {
  assert.equal(parseNotifyArg(''), undefined);
  assert.equal(parseNotifyArg('All'), 'all');
  assert.equal(parseNotifyArg('named'), 'named');
  assert.equal(parseNotifyArg('loud'), 'bad');
});
