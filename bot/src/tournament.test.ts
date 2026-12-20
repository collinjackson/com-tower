import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rulesText, authorized, claimsFromGroupGames, clean, cosText, handleEvent, isOperator, logLine, Outbox, overviewText,
  parseTournamentArgs, plan, playerText, redact, resolveLinks, tournamentConfig, type TournamentEvent,
} from './tournament.ts';

const base = { v: 1, slug: 'winter', tournament: 'Winter RR', page: 'https://battlelab.tv/t/winter' };
const ready: TournamentEvent = {
  ...base, id: 'winter:game_ready:ann|bo:1234567', type: 'game_ready', key: 'ann|bo', players: ['ann', 'bo'], first: 'ann',
  tier: 'T3', cos: { T3: ['Andy', 'Drake'], T4: ['Adder', 'Fl' + 'ak', 'Jess'] },
  map: { name: 'Some Map', url: 'https://awbw.amarriner.com/prevmaps.php?maps_id=5' },
  rules: { funds: 2000, fog: false }, awbw_id: 1234567, join_url: 'https://awbw.amarriner.com/game.php?games_id=1234567',
  watch_url: 'https://battlelab.tv/spectate?awbw=1234567', password: 'pw-secret-1',
};

test('dry run is the default; only "0" turns sending on', () => {
  assert.equal(tournamentConfig({}).dryRun, true);
  assert.equal(tournamentConfig({ TOURNAMENT_DRY_RUN: 'false' }).dryRun, true);
  assert.equal(tournamentConfig({ TOURNAMENT_DRY_RUN: '0' }).dryRun, false);
  assert.equal(tournamentConfig({}).gapMs, 4000);
  assert.equal(tournamentConfig({}).dms, false);
  assert.equal(tournamentConfig({ TOURNAMENT_DMS: '1' }).dms, true);
  assert.equal(tournamentConfig({ TOURNAMENT_SEND_GAP_MS: '10' }).gapMs, 4000); // never faster than 1 s
});

test('bearer check', () => {
  assert.equal(authorized('Bearer abc', 'abc'), true);
  assert.equal(authorized('Bearer abd', 'abc'), false);
  assert.equal(authorized('Bearer abc', undefined), false);
  assert.equal(authorized(undefined, 'abc'), false);
});

test('the DM: join link, password, map, tier, COs, first player; the banned name never written', () => {
  const p = plan(ready, new Map([['ann', 'uuid-ann'], ['bo', 'uuid-bo']]), ['group.main']);
  assert.equal(p.sends.length, 3);
  const [g, a, b] = p.sends;
  assert.equal(g.kind, 'group');
  assert.equal(g.text, 'Starting: ann vs bo, T3 on Some Map. Watch: https://battlelab.tv/spectate?awbw=1234567');
  assert.ok(!g.text.includes('pw-secret'));
  assert.equal(a.kind === 'dm' && a.personId, 'uuid-ann');
  assert.equal(a.text, [
    'Your Winter RR game against bo is ready on AWBW.',
    'Join: https://awbw.amarriner.com/game.php?games_id=1234567',
    'Password: pw-secret-1',
    'Map: Some Map https://awbw.amarriner.com/prevmaps.php?maps_id=5',
    'Tier: T3. COs: Andy, Drake or any T4 CO.',
    'You move first.',
    'Rules: High Funds (2,000 per property), no fog, CO powers on.',
  ].join('\n'));
  assert.ok(b.text.includes('ann moves first.'));
  const open = plan({ ...ready, first: null as any }, new Map([['ann', 'u1']]), []).sends[0];
  assert.ok(open.text.includes('Take either seat: the first seat moves first.'));
  for (const s of p.sends) assert.ok(clean(s.text));
});

test('an unlinked player gets no DM and is listed', () => {
  const p = plan(ready, new Map([['ann', 'uuid-ann']]), ['group.main']);
  assert.deepEqual(p.unlinked, ['bo']);
  assert.equal(p.sends.filter((s) => s.kind === 'dm').length, 1);
});

test('announcements: results, standings, final, schedule', () => {
  const fin: TournamentEvent = { ...base, id: 'x', type: 'game_finished', players: ['ann', 'bo'], winner: 'ann', loser: 'bo',
    days: 11, tier: 'T3', map: { name: 'Some Map' }, replay_url: 'https://battlelab.tv/spectate?awbw=1234567' };
  assert.equal(plan(fin, new Map(), ['g']).sends[0].text,
    'ann beat bo in 11 days (T3, Some Map). Replay: https://battlelab.tv/spectate?awbw=1234567');
  const draw = { ...fin, winner: null, loser: null, draw: true, days: 30 };
  assert.match(plan(draw, new Map(), ['g']).sends[0].text, /^ann and bo drew in 30 days/);
  const rows = [{ rank: 1, name: 'ann', wins: 2, losses: 0 }, { rank: 2, name: 'bo', wins: 1, losses: 1, draws: 1 }];
  assert.equal(plan({ ...base, id: 's', type: 'standings', rows }, new Map(), ['g']).sends[0].text, 'Standings:\n1. ann 2-0\n2. bo 1-1-1');
  assert.match(plan({ ...base, id: 'f', type: 'final', rows }, new Map(), ['g']).sends[0].text, /^Winter RR is over\. Final table:\n1\. ann 2-0/);
  const sched: TournamentEvent = { ...base, id: 'sc', type: 'schedule', games: [
    { key: 'ann|bo', players: ['ann', 'bo'], tier: 'T1', map: { name: 'M1' } },
    { key: 'bo|cy', players: ['bo', 'cy'], tier: 'T1', map: { name: 'M1' } },
    { key: 'ann|cy', players: ['ann', 'cy'], tier: 'T2', map: { name: 'M2' } },
  ] };
  assert.equal(plan(sched, new Map(), ['g']).sends[0].text,
    'Winter RR: the schedule is up, 3 games.\nT1 on M1: ann vs bo, bo vs cy\nT2 on M2: ann vs cy\nEverything is on https://battlelab.tv/t/winter');
  assert.deepEqual(plan(sched, new Map(), []).sends, []);       // nobody follows: nothing to send
  assert.equal(plan(sched, new Map(), ['g', 'g', 'h']).sends.length, 2);
});

test('COs: a tier holding the banned name is written as "any Tn CO"', () => {
  assert.equal(cosText({ T4: ['Adder', 'Fl' + 'ak'] }), 'any T4 CO');
  assert.equal(cosText({ T1: ['Hawke'], T2: ['Max'], T3: ['Andy'] }), 'Hawke, Max or Andy');
  assert.equal(cosText({}), 'see the tournament page');
  assert.equal(cosText({ T2: [], T3: [], T4: [] }, 'hf'), 'T2 or lower on the High Funds tier list (see the tournament page)');
});

test('logs mask links and the password', () => {
  const p = plan(ready, new Map([['ann', 'uuid-ann']]), ['group.main']);
  const line = logLine(p.sends[1], true);
  assert.ok(line.startsWith('[tournament] DRY_RUN dm ann (winter:game_ready):'));
  assert.ok(!line.includes('pw-secret') && !line.includes('games_id=') && !line.includes('uuid-ann'));
  assert.ok(line.includes('Password: ••••') && line.includes('<awbw.amarriner.com/…>'));
  assert.equal(redact('see https://x.test/a?b=1 now'), 'see <x.test/…> now');
});

test('links: only members of the players group, and a name two members claim is left out', () => {
  const docs = [
    { platform: 'signal', players: { Ann: { aci: 'a1', claimedBy: 'self' }, bo: { aci: 'b1', claimedBy: 'mod' } } },
    { players: { cy: { aci: 'c1', claimedBy: 'self' }, ANN: { aci: 'a1', claimedBy: 'self' } } },
    { platform: 'peachy', players: { dz: { aci: 'd1', claimedBy: 'self' } } },
    { platform: 'signal', players: { cy: { aci: 'c2', claimedBy: 'self' } } },
  ];
  const claims = [...claimsFromGroupGames(docs), { awbw: 'eve', id: 'e1', how: 'dm' as const }];
  assert.ok(!claims.some((c) => c.awbw === 'dz'));
  const { links, ambiguous } = resolveLinks(claims, new Set(['a1', 'c1', 'c2', 'e1']));
  assert.equal(links.get('ann'), 'a1');
  assert.equal(links.has('bo'), false);            // not in the players group
  assert.equal(links.has('cy'), false);
  assert.deepEqual(ambiguous, ['cy']);
  assert.equal(links.get('eve'), 'e1');
});

test('outbox: dry run logs and never sends; live sends are spaced', async () => {
  const lines: string[] = [];
  const sent: string[] = [];
  const dry = new Outbox({ dryRun: true, gapMs: 4000 }, {
    group: async () => { sent.push('g'); }, dm: async () => { sent.push('d'); }, log: (l) => lines.push(l),
  });
  await dry.push(...plan(ready, new Map([['ann', 'u1']]), ['group.main']).sends);
  assert.deepEqual(sent, []);
  assert.equal(lines.length, 2);

  let t = 0;
  const waits: number[] = [];
  const liveBox = new Outbox({ dryRun: false, gapMs: 4000 }, {
    group: async () => { sent.push('g'); }, dm: async () => { sent.push('d'); }, log: () => {},
    sleep: async (ms) => { waits.push(ms); t += ms; },
  }, () => t);
  await liveBox.push(...plan(ready, new Map([['ann', 'u1'], ['bo', 'u2']]), ['group.main']).sends);
  assert.deepEqual(sent, ['g', 'd', 'd']);
  assert.deepEqual(waits, [4000, 4000]);
});

test('handleEvent: repeats dropped, bad bodies refused, nothing echoed', async () => {
  const seen = new Set<string>();
  const lines: string[] = [];
  const deps = {
    cfg: tournamentConfig({}),
    firstTime: async (id: string) => (seen.has(id) ? false : (seen.add(id), true)),
    links: async () => ({ links: new Map([['ann', 'u1']]), ambiguous: [] }),
    groups: async () => ['group.main'],
    outbox: new Outbox({ dryRun: true, gapMs: 4000 }, { group: async () => {}, dm: async () => {}, log: (l) => lines.push(l) }),
    log: (l: string) => lines.push(l),
  };
  assert.equal((await handleEvent({ nope: 1 }, deps))[0], 400);
  const [status, body] = await handleEvent(ready, deps);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, dryRun: true, messages: 1, unlinked: [] }); // DMs off by default: the announcement only
  assert.deepEqual((await handleEvent(ready, deps))[1], { ok: true, repeat: true });
  await new Promise((r) => setImmediate(r));
  assert.ok(!lines.join('\n').includes('pw-secret'));
});

// The command --------------------------------------------------------------------------------

const doc = {
  slug: 'winter', name: 'Winter RR',
  games: [
    { key: 'ann|bo', players: ['ann', 'bo'], tier: 'T1', map: { name: 'M1' }, first: 'ann', status: 'finished', winner: 'ann', days: 11, awbw: 111111, awbw_url: 'https://awbw.amarriner.com/game.php?games_id=111111' },
    { key: 'ann|cy', players: ['ann', 'cy'], tier: 'T2', map: { name: 'M2' }, first: 'cy', status: 'in_progress', day: 5, awbw: 222222, awbw_url: 'https://awbw.amarriner.com/game.php?games_id=222222' },
    { key: 'bo|cy', players: ['bo', 'cy'], tier: 'T3', map: { name: 'M3' }, first: 'bo', status: 'unset' },
    { key: 'bo|dz', players: ['bo', 'dz'], tier: 'T3', map: { name: 'M3' }, first: 'dz', status: 'cancelled' },
  ],
  standings: [{ rank: 1, name: 'ann', wins: 1, losses: 0 }, { rank: 2, name: 'cy', wins: 0, losses: 0 }, { rank: 3, name: 'bo', wins: 0, losses: 1 }],
};

test('parse /tournament', () => {
  assert.deepEqual(parseTournamentArgs([]), { kind: 'overview' });
  assert.deepEqual(parseTournamentArgs(['me']), { kind: 'player' });
  assert.deepEqual(parseTournamentArgs(['@Ann']), { kind: 'player', name: 'Ann' });
  assert.deepEqual(parseTournamentArgs(['follow']), { kind: 'follow' });
  assert.deepEqual(parseTournamentArgs(['UNFOLLOW']), { kind: 'unfollow' });
  assert.deepEqual(parseTournamentArgs(['set', 'ann', 'bo', '1234567']), { kind: 'set', players: ['ann', 'bo'], awbw: 1234567 });
  assert.deepEqual(parseTournamentArgs(['set', 'ann', 'vs', 'bo', 'https://awbw.amarriner.com/game.php?games_id=1234567']),
    { kind: 'set', players: ['ann', 'bo'], awbw: 1234567 });
  assert.deepEqual(parseTournamentArgs(['set', 'ann|bo', 'none']), { kind: 'set', players: ['ann', 'bo'], awbw: null });
  assert.deepEqual(parseTournamentArgs(['set', 'ann', '1234567']), { kind: 'usage' });
  assert.deepEqual(parseTournamentArgs(['two', 'words']), { kind: 'usage' });
});

test('overview: played and left, standings, next games, the page', () => {
  assert.equal(overviewText(doc, 'https://battlelab.tv/t/winter'), [
    'Winter RR: 1 of 3 games played, 2 left.',
    '1. ann 1-0', '2. cy 0-0', '3. bo 0-1',
    'Next:',
    'ann vs cy, T2 on M2: in progress, day 5',
    'bo vs cy, T3 on M3: not set up yet',
    'https://battlelab.tv/t/winter',
  ].join('\n'));
});

test('one player: their games and join links, never a password', () => {
  assert.equal(playerText(doc, 'CY'), [
    'cy: 0-0, 2 games left.',
    'vs ann, T2 on M2, you move first: in progress, day 5 https://awbw.amarriner.com/game.php?games_id=222222',
    'vs bo, T3 on M3: not set up yet',
  ].join('\n'));
  assert.match(playerText(doc, 'bo')!, /vs ann, T1 on M1: lost in 11 days$/m);
  assert.ok(!playerText(doc, 'ann')!.includes('111111'));   // a finished game's link isn't a join link
  assert.equal(playerText(doc, 'nobody'), null);
});

test('operators', () => {
  const env = { TOURNAMENT_OPERATORS: 'aci-1, +15550000' };
  assert.equal(isOperator(['aci-1'], env), true);
  assert.equal(isOperator([undefined, '+15550000'], env), true);
  assert.equal(isOperator(['aci-2'], env), false);
  assert.equal(isOperator(['aci-1'], {}), false);
});

test('rules: bans for every map and for this map', () => {
  const r = { funds: 2000, fog: false, powers: true, weather: 'Clear', banned: ['Stealth'], banned_by_map: { '7': ['Mega Tank'] } };
  assert.equal(rulesText(r, 7), 'High Funds (2,000 per property), no fog, CO powers on, weather Clear, banned: Stealth, Mega Tank');
  assert.equal(rulesText(r, 8), 'High Funds (2,000 per property), no fog, CO powers on, weather Clear, banned: Stealth');
});

test('with TOURNAMENT_DMS=1 a ready game DMs its linked players', async () => {
  const lines: string[] = [];
  const deps = {
    cfg: tournamentConfig({ TOURNAMENT_DMS: '1' }),
    firstTime: async () => true,
    links: async () => ({ links: new Map([['ann', 'u1']]), ambiguous: [] }),
    groups: async () => ['group.main'],
    outbox: new Outbox({ dryRun: true, gapMs: 4000 }, { group: async () => {}, dm: async () => {}, log: (l) => lines.push(l) }),
    log: (l: string) => lines.push(l),
  };
  assert.deepEqual((await handleEvent(ready, deps))[1], { ok: true, dryRun: true, messages: 2, unlinked: ['bo'] });
});
