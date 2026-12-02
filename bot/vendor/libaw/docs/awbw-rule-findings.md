# libaw vs AWBW rules: findings

Compiled 2026-11-11 from a rules review. Rules are described as behaviour;
no AWBW source is included. Game ids refer to the cached public replays in
`libaw-data`. "Replays" means recorded games show it; "Rules only" means no recorded
game has the situation, so it rests on AWBW's rules alone.

## Fixed: combat rules

Replay check unchanged: all 6,848,173 checks over 499 league and 5 team games.

| # | AWBW rule | Evidence |
|---|---|---|
| 1 | Damage is computed in double precision in AWBW's order of operations, rounded to one decimal the way AWBW does it, then cut to a whole point. A raw x.95 counts as x+1 only when the float product reaches the double nearest to x.95. Pipe seams follow the same rule. | Replays: a recorded game turn 26 (79.95 on paper, 79 dealt); all 2,243 seam hits. AWBW's public damage calculator agrees: a 5 HP Neotank on a 5 HP Infantry in a city shows 53-56% (56.95 on paper), a 5 HP Tank on a 6 HP Recon on a plain 39-44% (39.95 on paper) |
| 2 | Sonja's counterattack x1.5 multiplies her own attack value only, not com towers, the power bonus or luck. | Rules only |
| 3 | Kanbei's counterattacks get the same x1.5 under Samurai Spirit. | Rules only |
| 4 | Javier's defence against indirect fire: +20, +40 under Tower Shield, +80 under Tower of Power. | AWBW's damage calculator: Artillery on Javier's Tank on a Road under Tower of Power shows 7% (0% on a Plain) |
| 5 | Kindle's High Society counts every owned property, com towers and labs included (games started after 2024-08-13). | Rules only |
| 6 | Colin's Power of Money uses the funds held at each attack, unrounded (+3% per 1000). | Rules only |
| 7 | Good luck and bad luck are separate uniform rolls, subtracted (Sonja, Flak, Jugger). | Rules only |
| 8 | Out of ammo: Mech vs Artillery is 32. Machine guns can hit Piperunners (Mech 6, B-Copter 6, Tank 6, Md.Tank 8, Neotank 10, Mega Tank 10). | Rules only |
| 9 | Max's and Sensei's Rockets take -10% attack like their other weakened units; Max's Rockets also lose 1 range. | AWBW's damage calculator: Max's or Sensei's Rocket on a Md.Tank on a Road shows 49-58% (55-64% without the penalty); on a Plain, 44-52% (49-57%) |
| 10 | Jugger's powers cost 3 and 7 stars. | Rules only |

Follow-up in `awbw-bot`: its own luck roller (`src/play.rs`) should call `co::roll_luck`.

## Fixed: rules backed by recorded games

Replay check unchanged apart from one new check, `power.missile_aim` (60 of 60).

| # | AWBW rule | Evidence |
|---|---|---|
| A1 | Weather set by a power (Olaf, Drake) lasts until the start of the caster's next turn, then reverts. A later weather power takes over the timer. It reverts to the game's own weather (`State::weather_setting`; the records don't carry the setting, so a recorded game reverts to clear). Random weather is libaw's own draw per day (`rules::base_weather`): AWBW documents no odds. | 93 of 93 clean casts; the step check shows 0 weather mismatches after the fix |
| A2 | Under Victory March, Sami's transports keep only their usual +1 movement; only Infantry and Mech gain +2. | 41 transport moves, none using the extra point (a recorded game turn 25). The Power record's listing is a display quirk for loaded transports; the replay checker now ignores it. |
| A3 | A dived Sub or hidden Stealth is invisible to other teams in games without fog too, unless one of their units is adjacent or it stands on their property. A path into it is a trap. It can be attacked only if it was revealed before the attacker moved. The player view now leaves such units out with or without fog. | Five no-fog traps: a recorded game turn 60; a recorded game turns 95, 110, 121; a recorded game turn 63. The own-property reveal is rules only. |
| A4 | On a map with no HQs, capturing a player's last lab eliminates them, exactly like an HQ capture. | Games N, N, N, team N. 105 of 502 cached games are on such maps. |
| A5 | Capture limit: after a completed capture, a player owning at least the game's limit of properties (towers and labs not counted) wins. League and live games set it to 70% of the map's income properties, rounded down. `State::capture_limit` is off unless set, as in AWBW's custom games (the records don't carry the setting); `rules::league_capture_limit` gives the league value and the match runner takes `MATCH_CAPTURE_LIMIT=league`. | a recorded game turn 41 (32 of 46). The public pages of 7 recorded league games all show a capture limit of 70% of the map's income properties, rounded down. |
| A6 | Missile aim (Rachel, Von Bolt, Sturm), below. | New replay check: 60 of 60 comparable power uses (173 of 173 by 2026-11-29) |
| A7 | Property repair, exact HP: at 8.0 or more the unit goes to exactly 10.0 (free for a 9.x unit); below 8.0 it gains exactly 2.0 and keeps its fraction (7.4 becomes 9.4). Rachel: 7.0 or more goes to 10.0, otherwise +3.0. | With the tighter HP, all 47,057 recorded attacks still fit |
| A8 | A unit that uses ammo spends 1 on every pipe-seam attack, even at 0 (ammo goes to -1). | a recorded game turn 32 |
| A9 | Unit limit: no build once the player has the game's limit of units, carried ones included. League default 50 (65 on high-funds maps). `State::unit_limit` is off unless set (the records don't carry the setting, and custom games can raise it: one custom game reaches 60 units); `rules::LEAGUE_UNIT_LIMIT` is 50 and the match runner takes `MATCH_UNIT_LIMIT=league`. At the limit the generator offers no builds. | Consistent: nobody builds at 50+ in 42,614 builds (a recorded game turn 43). All 50 games on the public list of completed league games show a unit limit of 50. |
| A10 | T-Copter, Lander and Black Boat can't unload while standing on Sea or Reef. Cruiser and Carrier can unload anywhere (an APC never stands on Sea). On the site, a transport that has moved unloads by choosing Wait and then being clicked again, which opens an Unload menu only where its cargo can get off; the move menu itself offers Unload only to a transport that hasn't moved. | 0 of about 3,900 recorded unloads; AWBW's game page code; confirmed live by the transport test in advancewarsbyweb/awbw-functional-tests PR #22 (a T-Copter over Sea gets no menu, over land just Unload; a Cruiser at sea gets Unload) |
| B1 | Sensei's APC, T-Copter, Lander and Black Boat always move +1. | Confirmed in a hot-seat test game on AWBW (recorded game): Sensei's APC shows 7 movement |
| B2 | A property repair is all or nothing: if the full step isn't affordable there is no repair (the unit is still resupplied). | Rules only |
| B5 | Missiles, silos and Kindle's Urban Blight leave a unit at no less than exactly 0.1 HP. | Rules only |

Also here: a player's power now ends at the start of their turn, before repairs,
so Hachi's turn-start repairs cost 90%.

**A6 in detail.** Every map tile is scored, rows top to bottom, then left to right; the
strictly highest score wins, and nothing is fired if no tile scores above 0. A tile's score
sums over the 13-tile blast area, with the caster's own team counted negative. Per unit with
displayed HP h, the loss L is 3, or h-1 if h <= 3, or 0.1 if h <= 1; price is the owner's CO
price.
- Rachel fires three missiles, all aimed on the board as it stood before any landed, then
  all applied. First: L x weight (4 for Infantry/Mech, doubled for an enemy on a building
  it is capturing, 1 if h <= 1). Second: price x L, ties to the blast with more unit value
  (price x h). Third: L, ties to the blast with more displayed HP. Ties left over go to the
  first tile scanned.
- Von Bolt: price x L.
- Sturm: price x displayed HP; the centre must be a tile holding an enemy unit; the first
  tile scanned wins ties.

Rechecked 2026-11-29 on every missile power cached (179 in 117 games, fog games included,
since the export shows every unit): all 173 checkable classic powers match, 66 of them
settled by a tie and 20 by the value or HP tie-break; 4 are skipped for Sonja's hidden HP.
Recorded damage matches too (stacked missiles, the 0.1 HP floor). The same pass found the
checker treating 45 fog games as fogless, the ones whose `fog_array` is written as an object
rather than a list (`awbw::is_fog`); counted as fog games, clean turns over the whole cache
go from 96.1% to 99.6%. The test boards in
`crates/engine/tests/parity_turns.rs` show each rule on a minimal board.

## AWBW's "Z" engine

AWBW began trialling a new server engine ("Z") in 2026, meant to play exactly like the
classic PHP one. Its records can be told apart: every unit object in a Z Move or Power record
carries `"type": "Detailed"`, which PHP records never do (`awbw::z_engine`). The replay
checker scores Z games apart from classic ones (`games: N classic, M Z`, then `Z`-prefixed
lines that `tools/metrics.py` ignores), so a Z-only behaviour can't pass for an engine bug.
**Classic records set the rules; Z differences are listed here, not followed.**

Cached Z games (2026-11-29): one, recorded game (Rachel vs Andy, 41 turns). Everything
matches the classic rules (41 of 41 turns clean, all attacks) except:

- **Missile aim.** Both of Rachel's Covering Fires (turns 36 and 40) land elsewhere than the
  classic rule puts them: 0 of 6 missiles. Four went to a tile tied for the best score but
  later in the scan (the classic rule keeps the first). On turn 36 the second missile skipped
  a strictly better blast, (12,10) over (10,11), which would tie only if the B-Copter at
  (14,10) were left out. On turn 40 the third went to (9,7), 90 against 120 on the board
  before the power, a best only on the board after the first two landed. No single variant
  fits all six. The damage at the recorded targets is the classic damage.
- **Record format.** NextTurn's `repaired` lists units at their HP before the repair
  (classic: after); the repair itself is the classic one.

Not reproduced in this game: wrong damage rounding (a player's report about Z games);
every Z attack here dealt the classic damage.

## Fixed: rules-only details

No recorded game exercises these, so they rest on AWBW's rules. Two were confirmed in a hot-seat test game on AWBW (recorded game): Jake's Piperunner gains 1 range under his power (B10), and a damaged Infantry inside Hawke's APC is not healed by Black Wave (B6). Replay check unchanged.

| # | AWBW rule |
|---|---|
| B3 | An Eagle copter that ends at 0 fuel crashes like any other aircraft. |
| B6 | Hawke's heal skips carried units; Andy's includes them. |
| B7 | Andy's and Hawke's heals affect only the player's own units in team games. |
| B8 | Sasha's War Bonds pays on the victim's price to its owner (Kanbei 120%, Colin 80%, Hachi 90%, or 50% under his power), and also when Sonja's super makes her strike first. Unsettled for Hachi under his power: AWBW's game page values his units at 90% even then; not checked live (it needs both power meters charged). |
| B9 | Power costs stop growing after the 10th use (3x base). |
| B10 | Jake's powers give +1 range to every indirect except Battleship and Carrier, so Piperunners too. |
| B12 | A counterattack on a hidden Stealth does no damage unless the defender is a Fighter or Stealth (dived Sub: Cruiser or Sub). The defender still spends ammo. |
| B19 | Kindle's urban bonus applies on properties only, not on pipes. |
| B11 | Sensei's spawns stop at the unit limit, walking his empty cities by row, then column. |
| B4 | Black Boat repair: +1.0 keeping the fraction; a 9.x unit is topped up to 10.0 free only if it also needs fuel or ammo. |
| B14 | In fog, properties outside vision appear neutral with full capture points (HQs keep their owner), and an enemy Sonja's unit HP is unknown. |
| B15 | Elimination by losing all units is checked only when a unit is destroyed, on any day including day 1; a player who simply has no units is not out. With 3+ players the loser's properties turn neutral (the HQ becomes a neutral city) and their turn is skipped. Unsettled for a rout by attack: no recorded game has one. A live hot-seat test (recorded games) showed the routed player keeping their Base and HQ, but that looks like a hot-seat fault, not the rule (see "Checked live" below). Recorded eliminations in 3+ player games always change the buildings: by HQ capture (8 cases, e.g. a recorded game) they go to the captor; by resignation (2, a recorded game) they turn neutral; either way the HQ becomes a City. |
| B16 | ~~Two transports of one kind can join when the combined cargo fits.~~ Wrong, fixed 2026-11-25 (44d29a0): Join is offered only when neither unit carries anything. See "Checked live" below. |
| B18 | An in-place unload blocked by an unseen unit is rejected without costing the transport its move. |
| B20 | Under Sonja's super, attacking a direct unit that could hit back but has no ammo and no second weapon does nothing at all. |
| B21 | Max's powers speed up the Black Bomb too (every unit that isn't an indirect, a foot soldier or a transport). |
| B22 | Sasha gets no +100 per property when the game's funds per property is 0. |
| B23 | A Cruiser out of ammo can't fire at all, not even at aircraft (it has no second weapon as AWBW counts them). Confirmed live (recorded game): the game page still offers Fire, but the server answers "Unit is out of ammos!". |
| B24 | Under Sonja's Counter Break the attacker's strike, which comes second, is resolved as a counterattack: an attacking Sonja, or Kanbei under Samurai Spirit, gets the x1.5 counter bonus on it. |
| B25 | Resigning: in a team game a player can resign only on their own turn; in a 1v1, at any time. If the game goes on, the resigner's properties turn neutral and their HQ a neutral city (recorded: a recorded game, a Day 1 resignation in a 12-player, two-team game), and their units are removed. Source for the turn rule: the user, who plays AWBW (2026-11-28). **To verify live:** the turn rule in both game types, a free-for-all (3+ players, no shared teams; allowed at any time for now), and what happens to the resigner's units (the recorded resignation had none). Engine: `sim::resign`, which the socket server's `resign` calls (it used to allow a resign at any time and leave the properties with the player). A Cypress test is written for the live check. |

Also here: `tools/gen_data.py` now keeps the Drake values `data/cos.json` already had by
hand, so regenerating the data no longer reverts them.

## Checked live on AWBW (2026-11-25/26)

A rules audit listed the rules no recorded game exercises and compared them with AWBW's game
page code (what its menus offer). The doubtful ones were then played out in hot-seat games on a
throwaway test account, with Cypress tests from advancewarsbyweb/awbw-functional-tests (PR #22
for the transport tests; the others are on a local branch). The page only shows what it offers:
twice here the server decided differently.

| Rule | Engine before | AWBW | Evidence | Engine now |
|---|---|---|---|---|
| A transport carrying anything can't Join, and can't be joined (B16) | Join when the cargo together fits | No Join to or from a loaded transport: moving a loaded APC onto a damaged APC opens no menu; an empty APC gets Join | Game page code (`!targetCargo && !currentCargo`); live, transport test in PR #22. No recorded game has a loaded join, so the old rule was an assumption | Fixed (44d29a0) |
| Unloading at sea (A10) | Already right | As A10 | Live, PR #22 | Unchanged |
| A Cruiser out of ammo (B23) | Can't fire | Can't fire: the page offers Fire on aircraft and ships, the server refuses | Live, recorded game: nine shots at a Carrier took its ammo from 9 to 0; then a shot at a Fighter got "Unit is out of ammos!" and did nothing | Unchanged (the audit had it wrong) |
| A Cruiser's shot at a Stealth uses no ammo | Uses none (any air unit counts as an anti-air target) | Uses none | Live, recorded game: ammo stayed at 9 after it destroyed a Stealth | Unchanged |
| A Md.Tank out of ammo against a Md.Tank | Machine gun, base 1 | No Fire offered | Game page: its second-weapon table has no Md.Tank row for a Md.Tank (every other machine-gun value matches it). Not checked live | Fixed: no attack |
| Missile Silo targets | `is_legal` took only tiles within 2 of an enemy, plus one tile that hits nobody | Any tile on the map | Game page code (aims with the cursor anywhere); live, recorded game: an Infantry launched at an empty tile 4 away with no unit near it, and the silo emptied | `is_legal` accepts any tile on the map. `legal_actions` still offers the short list, so a search's choices stay few |
| With 3+ players, who gets the properties of a player routed by an attack (B15) | Neutral; the HQ becomes a neutral city | Unknown. The hot-seat test showed them still the routed player's, HQ included, but this is probably a hot-seat fault: the page also stopped offering End Turn, and both the game page code (eliminationHandler: to the eliminating player if the server names one, else neutral; HQ to City either way) and every recorded elimination change the buildings and the HQ | Hot-seat recorded games (not trusted); game page code; 10 recorded eliminations in 3+ player games (8 by capture, 2 by resignation), none by attack | Unchanged; unsettled. Needs a game between separate accounts, or a recorded rout by attack |
| War Bonds on Hachi's units under his power (B8) | 50% | Page code suggests 90% | Not yet checked live. A test is written (Sasha vs Hachi trading Mega Tanks to charge both meters, then Barter and War Bonds, reading the Fire reply's `gainedFunds`) but waits for AWBW's game socket, which was refusing connections | Unchanged; unsettled |

## Open

Left for the engine's author: each needs new machinery rather than a corrected rule.

| # | AWBW rule | Engine now |
|---|---|---|
| B17 | Teleport tiles: every unit crosses them for 0 movement and 0 fuel in any weather, a path may jump along a chain of them, nothing may stop or be dropped on one, and they are never visible in fog. No league map has them. Team recorded game has them: 108 of its fog-map misses are Teleport tiles the engine shows. | Treated like plains |
| B21 | The Black Bomb can explode: 5 HP to every uncarried unit within 3 tiles, own included, floor 0.1, and the bomb is gone. Banned by default. | No such action |
| B22 | Optional game settings: lab units (buildable only while the player owns a lab), a day limit (most properties wins), starting funds. | Lab units modelled (2026-12-01): `State::lab_units`, default none; the generator offers a lab unit only to a player owning a Lab, the simulator applies a recorded build either way. Evidence: the league list pages show a "Lab:" restriction beside "Banned:" for each game, "None" in all 1160; recorded custom games build Mega Tanks and Piperunners with no Lab owned (team recorded game from day 3, its one Lab neutral at every one of them; 131 builds in 43 games on maps without Labs). Live recorded game locks Mega Tank and Piperunner. Not settled: whether a teammate's Lab counts (the engine requires one's own). Day limit and starting funds: not modelled |

## Checked and matching

Damage chart, unit stats, CO attack and defence tables, power costs, terrain stars, movement
costs in every weather, fuel use on about 199,000 recorded moves, capture points, build
rules and prices, income, turn order, fuel burn and crashes, repair costs, APC supply, meter
charging, power expiry, movement and range under powers (about 585,000 unit snapshots), and
fog vision (the recorded fog map is reproduced in all 2,852 fog turn files).

## Not settled

- Repair order when funds run short part-way through a turn start: AWBW's rules don't
  define one, and no recorded game has the situation. The engine repairs in unit-id order.
- A Sonja unit with vision 1 in rain: the engine gives it 1 tile, which reproduces every
  recorded fog map.
