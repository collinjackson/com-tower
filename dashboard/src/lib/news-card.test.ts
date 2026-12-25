import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNewsCardPng, parseNewsCard } from './news-card.ts';

const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

test('junk is refused, and what is kept is bounded', () => {
  for (const x of [null, 3, {}, { kind: 'pacts' }, { kind: 'vote' }, { kind: 'power', headline: 'x' }, { kind: 'pacts', seats: 'no', cells: 3, lines: {} }]) assert.equal(parseNewsCard(x), null);
  const c = parseNewsCard({ kind: 'vote', headline: `a\n\u202e${'b'.repeat(999)}`, yes: Array(99).fill({ label: 'x', share: 1e9 }), no: null });
  assert.ok(c?.kind === 'vote' && c.headline.length === 160 && c.yes.length === 16 && c.yes[0].share === 100);
  assert.ok(!/[\n\u202e]/.test(c.headline));
});

test('every kind draws, at its fullest and with the longest text', () => {
  const seats = Array.from({ length: 16 }, (_, i) => ({ label: `A very long seat name ${i}`, army: 'os' }));
  const long = 'word '.repeat(90);
  const cards = [
    { kind: 'pacts', lines: [{ text: long, bad: true }, { text: long }, { text: long }], seats, cells: seats.map((_, i) => seats.map((_, j) => (i === j ? 'self' : 'both'))), fresh: [[0, 1], [99, 1]] },
    { kind: 'vote', tag: 'Law betrayed', bad: true, headline: long, text: long, quote: long, basis: 'by income', yes: seats.map((s) => ({ ...s, share: 5 })), no: seats.map((s) => ({ ...s, share: 1 })), yesShare: 80 },
    { kind: 'vote', tag: 'Law broken', headline: 'x', text: '' },
    { kind: 'power', tag: 'Vote open', headline: long, rows: seats.map((s) => ({ ...s, share: 6, was: 50, vote: 'none' })) },
  ];
  for (const raw of cards) {
    const card = parseNewsCard(raw);
    assert.ok(card);
    const [w, h] = size(buildNewsCardPng(long, card));
    assert.equal(w, 1200);
    assert.ok(h > 150 && h < 3000, String(h));
  }
});
