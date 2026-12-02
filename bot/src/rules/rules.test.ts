import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRulesArgs, takeRulesQuota } from './args.ts';
import { formatOdds, oddsConfig } from '../odds.ts';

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
  assert.equal(formatOdds({ day: 9, sides: [{ players: ['A'], chance: 0.62 }, { players: ['B', 'C'], chance: 0.38 }], rough: true }),
    "FlakIntelligence's odds, day 9: A 62% · B & C 38% (rough: the model was trained on 1v1)");
});
