/**
 * The /rules tools, independent of any model provider: each has a name, a description, a JSON
 * schema for its input and a `run` that validates the input and answers with text. All run
 * in-process on libaw (bot/vendor/libaw). A chat model's loop (rules/index.ts) or an MCP server can
 * expose them as they are.
 */
import { z } from 'zod';
import { lookupData, runScenario, searchRules, type Scenario } from './libaw.js';

/** One engine run, kept so a /rules wrong flag can show what the answer rested on. */
export type ScenarioLog = { scenario: unknown; actions: unknown; luck?: string; query?: unknown; result: unknown };

export type RulesTool = {
  name: string;
  description: string;
  /** JSON Schema of the input object. */
  parameters: Record<string, unknown>;
  /** Validates `input` and runs; bad input comes back as an error text, never a throw. */
  run: (input: unknown) => Promise<string>;
};

const unitSchema = z.object({
  id: z.number().int().describe('Unit id, unique in the scenario'),
  owner: z.number().int().describe('Player id (1 or 2 unless you list players)'),
  kind: z.string().describe('Unit name as in libaw: Infantry, Mech, Tank, Md.Tank, Neotank, Mega Tank, Recon, APC, Artillery, Rocket, Anti-Air, Missile, Piperunner, Fighter, Bomber, B-Copter, T-Copter, Stealth, Black Bomb, Battleship, Cruiser, Lander, Sub, Black Boat, Carrier'),
  x: z.number().int(),
  y: z.number().int(),
  hp: z.number().int().min(1).max(100).optional().describe('Internal HP 1-100 (displayed HP is this /10 rounded up). Default 100'),
  fuel: z.number().int().optional().describe('Default: full'),
  ammo: z.number().int().optional().describe('Default: full'),
  moved: z.boolean().optional(),
  carried_by: z.number().int().nullable().optional().describe("Transport id for cargo (it takes the transport's tile)"),
  cargo: z.array(z.number().int()).optional().describe('Ids of units this transport carries'),
  dived: z.boolean().optional().describe('Sub dived / Stealth hidden'),
});

const xy = z.array(z.number().int()).length(2);

const scenarioSchema = z.object({
  width: z.number().int().min(1).max(50),
  height: z.number().int().min(1).max(50),
  terrain: z.array(z.number().int()).optional().describe('Terrain id per tile, row-major (y*width+x). Default all Plains (1). Ids: 1 Plain, 2 Mountain, 3 Wood, 4 River, 15 Road, 26 Bridge, 28 Sea, 29 Shoal, 33 Reef, 34 Neutral City, 35 Neutral Base, 36 Neutral Airport, 37 Neutral Port, 38-42 Orange Star City/Base/Airport/Port/HQ, 43-47 Blue Moon City/Base/Airport/Port/HQ. unit_or_terrain_data gives others (pipes, seams, com towers, labs)'),
  buildings: z.array(z.object({
    x: z.number().int(),
    y: z.number().int(),
    terrain: z.number().int().describe("The building's terrain id"),
    owner: z.number().int().nullable().optional().describe('Player id, or null for neutral'),
    capture: z.number().int().optional().describe('Capture points left, default 20'),
  })).optional().describe('Every property (city, base, port, HQ, tower, lab) needs an entry here'),
  units: z.array(unitSchema),
  players: z.array(z.object({
    id: z.number().int(),
    co: z.string().optional().describe('CO name, e.g. Andy, Sami, Max; default "No CO"'),
    funds: z.number().int().optional(),
    power: z.enum(['N', 'Y', 'S']).optional().describe('Power active now: N none, Y CO power, S super power'),
    meter: z.number().int().optional().describe('Power meter; 90000 per star'),
  })).optional().describe('In turn order. Default players 1 and 2 with No CO'),
  current: z.number().int().optional().describe('Player to move, default the first'),
  day: z.number().int().optional(),
  weather: z.enum(['C', 'R', 'S']).optional().describe('Clear, Rain, Snow'),
  fog: z.boolean().optional(),
});

const actionSchema = z.object({
  type: z.enum(['move', 'build', 'power', 'end_turn']),
  unit_id: z.number().int().optional().describe('move: the unit'),
  to: xy.optional().describe("move: destination [x, y]; the unit's own tile to act without moving"),
  path: z.array(xy).optional().describe('move: optional exact path of tiles, starting on the unit'),
  then: z.object({
    type: z.enum(['wait', 'attack', 'capture', 'load', 'join', 'supply', 'hide', 'unhide', 'delete', 'unload', 'repair', 'launch', 'attack_seam']),
    target: xy.optional().describe('attack / repair / launch / attack_seam: [x, y]'),
    cargo_id: z.number().int().optional().describe('unload: which cargo'),
    to: xy.optional().describe('unload: where it goes'),
  }).optional().describe('move: what the unit does at the end (default wait)'),
  at: xy.optional().describe('build: the base/airport/port'),
  unit: z.string().optional().describe('build: unit name'),
  power: z.enum(['Y', 'S']).optional().describe('power: Y CO power, S super power'),
});

const EXAMPLES = `Examples.
Can Artillery hit a B-Copter? {"scenario": {"width": 6, "height": 1, "units": [{"id": 1, "owner": 1, "kind": "Artillery", "x": 0, "y": 0}, {"id": 2, "owner": 2, "kind": "B-Copter", "x": 2, "y": 0}]}, "actions": [{"type": "move", "unit_id": 1, "to": [0, 0], "then": {"type": "attack", "target": [2, 0]}}]} -> the engine refuses (no weapon against air).
Tank hits Tank on plains: {"scenario": {"width": 4, "height": 1, "units": [{"id": 1, "owner": 1, "kind": "Tank", "x": 0, "y": 0}, {"id": 2, "owner": 2, "kind": "Tank", "x": 3, "y": 0}]}, "actions": [{"type": "move", "unit_id": 1, "to": [2, 0], "then": {"type": "attack", "target": [3, 0]}}], "luck": "worst"}
Can a Lander unload while on Sea? A Lander at sea next to a shoal, carrying a Tank: {"scenario": {"width": 3, "height": 1, "terrain": [28, 28, 29], "units": [{"id": 1, "owner": 1, "kind": "Lander", "x": 1, "y": 0, "cargo": [2]}, {"id": 2, "owner": 1, "kind": "Tank", "x": 1, "y": 0}]}, "query": {"options": {"unit": 1, "x": 1, "y": 0}}} -> only wait; then try moving it to the shoal [2, 0] and unloading.
Mega Tank out of ammo: give it "ammo": 0 and attack; the result shows whether it has a second weapon.`;

function tool<S extends z.ZodType>(name: string, description: string, schema: S, run: (input: z.infer<S>) => Promise<string>): RulesTool {
  const parameters = z.toJSONSchema(schema) as Record<string, unknown>;
  delete parameters.$schema;
  return {
    name,
    description,
    parameters,
    run: async (input) => {
      const p = schema.safeParse(input);
      if (!p.success) return JSON.stringify({ error: 'invalid input', issues: p.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) });
      try {
        return await run(p.data);
      } catch (err) {
        return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  };
}

/** The tools for one question; each scenario run is recorded in `log`. */
export function rulesTools(log: ScenarioLog[] = []): RulesTool[] {
  return [
    tool(
      'search_rules',
      "Keyword search over libaw's AWBW rules docs (unit/terrain/CO tables, rules findings checked against recorded AWBW games, rules cases). Call this for any rules question to find what libaw says, using the words AWBW players would use (unit names, \"unload\", \"capture\", \"fuel\", \"luck\", CO names). Returns the best-matching snippets with the doc each came from.",
      z.object({ query: z.string().describe('Keywords, e.g. "lander unload sea" or "Sonja counter"') }),
      async ({ query }) => {
        const hits = searchRules(query, 5);
        return hits.length ? JSON.stringify(hits) : 'No matches. Try other words (unit names, rule names).';
      }
    ),
    tool(
      'unit_or_terrain_data',
      'Exact libaw data for one unit (cost, move, move type, fuel, ammo, vision, range, second weapon, base damage against and from every unit), one CO (day-to-day effects and powers), or a terrain (movement cost per move type, defence stars, terrain ids for scenarios). Call this before quoting a number.',
      z.object({ name: z.string().describe('A unit, CO or terrain name, e.g. "Mega Tank", "Sami", "Shoal", "Pipe Seam"') }),
      async ({ name }) => JSON.stringify(lookupData(name))
    ),
    tool(
      'run_scenario',
      `Runs libaw's AWBW engine on a small position you describe. Call this whenever the question is whether something is legal or what an action does (damage, capture, loading/unloading, supply, joining, powers, fuel). Build the smallest board that shows the rule; coordinates are [x, y] from the top left. Anything left out takes its usual value: Plains, full HP/fuel/ammo, players 1 and 2 with No CO, player 1 to move. Optional queries look at the starting position (legal: every legal action; options: the menu for a unit moved to x,y; reach: where a unit can move and attack; build_menu: what a property builds). Then each action runs in order, stopping at the first the engine refuses (the refusal says why). Attacks also report the HP range from lowest to highest luck. Results list every unit and player after each action (hp is internal 1-100).\n\n${EXAMPLES}`,
      z.object({
        scenario: scenarioSchema,
        actions: z.array(actionSchema).optional().describe('Actions in order, for the player to move'),
        luck: z.enum(['average', 'best', 'worst', 'random']).optional().describe("Luck for attacks, from the mover's side. Default average"),
        query: z.object({
          legal: z.boolean().optional(),
          options: z.object({ unit: z.number().int(), x: z.number().int(), y: z.number().int() }).optional(),
          reach: z.number().int().optional(),
          build_menu: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
        }).optional(),
      }),
      async ({ scenario, actions, luck, query }) => {
        let result: unknown;
        try {
          result = runScenario(scenario as Scenario, actions ?? [], luck ?? 'average', query ?? {});
        } catch (err) {
          result = { error: err instanceof Error ? err.message : String(err) };
        }
        log.push({ scenario, actions: actions ?? [], luck, query, result });
        const text = JSON.stringify(result);
        return text.length > 12000 ? text.slice(0, 12000) + '… (cut)' : text;
      }
    ),
  ];
}
