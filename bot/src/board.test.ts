import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoardSender, boardConfig, boardKey } from './board.ts';

const page = (day: number, cur: number) => `<script>let unitsInfo = {};\nlet currentTurn = ${cur};\nlet gameDay = ${day};\n</script>`;

test('board URL from the note URL; off without a token', () => {
  assert.deepEqual(boardConfig({ STRATEGY_NOTE_URL: 'https://x.example/note', STRATEGY_NOTE_TOKEN: 't' }), { url: 'https://x.example/board', token: 't' });
  assert.deepEqual(boardConfig({ STRATEGY_BOARD_URL: 'https://y.example/b', STRATEGY_NOTE_TOKEN: 't' }), { url: 'https://y.example/b', token: 't' });
  assert.equal(boardConfig({ STRATEGY_NOTE_URL: 'https://x.example/note' }), null);
  assert.equal(boardConfig({ STRATEGY_NOTE_TOKEN: 't' }), null);
});

test('boardKey: the day and the player to move; null without a board', () => {
  assert.equal(boardKey(page(3, 4249245)), '3:4249245');
  assert.equal(boardKey('<html>game over</html>'), null);
});

test('each turn sent once, with the page and the token', async () => {
  const sent: any[] = [];
  const f = (async (u: string, init: RequestInit) => {
    sent.push({ u, auth: (init.headers as Record<string, string>).Authorization, body: JSON.parse(init.body as string) });
    return new Response('{"saved":true}');
  }) as unknown as typeof fetch;
  const b = new BoardSender({ url: 'https://x.example/board', token: 't' }, f);
  assert.equal(await b.send('7', page(3, 1)), true);
  assert.equal(await b.send(7, page(3, 1)), false); // same turn again (poll, reminder)
  assert.equal(await b.send(7, page(3, 2)), true); // the next seat
  assert.equal(await b.send(8, page(3, 2)), true); // another game
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0], { u: 'https://x.example/board', auth: 'Bearer t', body: { gameId: 7, html: page(3, 1) } });
});

test('a failed send is retried on the next read; off sends nothing', async () => {
  let n = 0;
  const f = (async () => new Response('{}', { status: n++ ? 200 : 503 })) as unknown as typeof fetch;
  const b = new BoardSender({ url: 'https://x.example/board', token: 't' }, f);
  assert.equal(await b.send(7, page(1, 1)), false);
  assert.equal(await b.send(7, page(1, 1)), true);
  const boom = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
  assert.equal(await new BoardSender({ url: 'u', token: 't' }, boom).send(7, page(1, 1)), false);
  assert.equal(await new BoardSender(null, f).send(7, page(1, 1)), false);
});
