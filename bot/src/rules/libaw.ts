/**
 * libaw, the open-source AWBW rules engine, in-process for /rules: its rules docs and data tables
 * (searched as text) and the engine itself as WebAssembly (run on small positions). Vendored in
 * bot/vendor/libaw (see its README for the commit). Everything here is synchronous and local.
 */
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Engine = {
  legal(state: string): string;
  options(state: string, unit: number, x: number, y: number): string;
  reach(state: string, unit: number): string;
  build_menu(state: string, x: number, y: number): string;
  act_luck(state: string, action: string, mode: string, seed: number): string;
  preview(state: string, action: string): string;
};

/** bot/vendor/libaw, from src/rules/ (dev, tests) or dist/rules/ (the image). LIBAW_DIR overrides. */
export function libawDir(): string {
  if (process.env.LIBAW_DIR) return process.env.LIBAW_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', '..', 'vendor', 'libaw');
}

let engine: Engine | undefined;
function getEngine(): Engine {
  if (!engine) engine = createRequire(import.meta.url)(join(libawDir(), 'pkg', 'libaw_wasm.js')) as Engine;
  return engine;
}

// ── Docs and data ───────────────────────────────────────────────────────────

type Chunk = { doc: string; heading: string; text: string; lower: string };
type Data = {
  units: Record<string, Record<string, unknown>>;
  terrain: Record<string, { name: string; kind: string; defense: number; move: Record<string, number> }>;
  damage: Record<string, Record<string, number>>;
  cos: Record<string, Record<string, unknown>>;
};

let chunks: Chunk[] | undefined;
let data: Data | undefined;

function readJson(...p: string[]): any {
  return JSON.parse(readFileSync(join(libawDir(), ...p), 'utf8'));
}

export function libawData(): Data {
  if (!data) data = { units: readJson('data', 'units.json'), terrain: readJson('data', 'terrain.json'), damage: readJson('data', 'damage.json'), cos: readJson('data', 'cos.json') };
  return data;
}

/** The docs cut into searchable pieces: a heading's lines, at most ~1500 characters each; a
 *  table's rows are kept with its header so a row reads on its own. Rules cases are pieces too. */
function docChunks(): Chunk[] {
  if (chunks) return chunks;
  const out: Chunk[] = [];
  const push = (doc: string, heading: string, text: string) => {
    const t = text.trim();
    if (t) out.push({ doc, heading, text: t, lower: `${heading}\n${t}`.toLowerCase() });
  };
  const docsDir = join(libawDir(), 'docs');
  for (const f of readdirSync(docsDir).filter((n) => n.endsWith('.md')).sort()) {
    const lines = readFileSync(join(docsDir, f), 'utf8').split('\n');
    let heading = '';
    let buf: string[] = [];
    let tableHead: string[] = [];
    let inTable = false;
    const flush = () => {
      push(f, heading, buf.join('\n'));
      buf = [];
    };
    for (const line of lines) {
      if (/^#{1,4} /.test(line)) {
        flush();
        heading = line.replace(/^#+ /, '');
        inTable = false;
        continue;
      }
      if (line.startsWith('|')) {
        // Table rows: a few per piece, under the table's header, so a row reads on its own.
        if (!inTable) {
          flush();
          inTable = true;
          tableHead = [line];
          continue;
        }
        if (tableHead.length < 2) {
          tableHead.push(line);
          continue;
        }
        if (buf.length === 0) buf.push(...tableHead);
        buf.push(line);
        if (buf.length >= tableHead.length + 4) flush();
        continue;
      }
      if (inTable) {
        flush();
        inTable = false;
      }
      buf.push(line);
      if (buf.join('\n').length > 1500) flush();
    }
    flush();
  }
  const casesDir = join(libawDir(), 'cases');
  if (existsSync(casesDir)) {
    for (const f of readdirSync(casesDir).filter((n) => n.endsWith('.json')).sort()) {
      const c = JSON.parse(readFileSync(join(casesDir, f), 'utf8'));
      push(`rules case ${f}`, c.title || f, `${c.title}\nSource: ${c.source}\nAction: ${JSON.stringify(c.action)}\nExpect: ${JSON.stringify(c.expect)}`);
    }
  }
  chunks = out;
  return out;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'is', 'it', 'can', 'do', 'does', 'what', 'when',
  'how', 'if', 'with', 'for', 'be', 'by', 'at', 'as', 'its', 'are', 'that', 'this', 'from', 'my', 'i', 'you', 'there', 'they',
  'which', 'who', 'will', 'would', 'should', 'could', 'into', 'than', 'then', 'one', 'unit', 'units', 'awbw']);

function terms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/[^a-z0-9.\-]+/).map((t) => t.replace(/^[.\-]+|[.\-]+$/g, '')).filter((t) => t.length >= 2 && !STOP.has(t)))];
}

/** Keyword search over the docs: each term scores by how often it appears (with diminishing
 *  returns), more for a heading hit, and more again for pieces matching several terms. */
export function searchRules(query: string, limit = 5): Array<{ doc: string; heading: string; text: string; score: number }> {
  const ts = terms(query);
  if (!ts.length) return [];
  const scored = docChunks().map((c) => {
    let score = 0;
    let hits = 0;
    for (const t of ts) {
      const n = c.lower.split(t).length - 1;
      if (n > 0) {
        hits++;
        score += 1 + Math.log2(n);
        if (c.heading.toLowerCase().includes(t)) score += 1;
      }
    }
    return { c, score: hits ? score * (1 + hits / ts.length) : 0 };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ c, score }) => ({ doc: c.doc, heading: c.heading, text: c.text, score: Math.round(score * 10) / 10 }));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A unit's stats and damage rows, a terrain's costs and defence, or a CO's powers, by name. */
export function lookupData(name: string): unknown {
  const d = libawData();
  const n = norm(name);
  if (!n) return { error: 'empty name' };
  const exactUnit = Object.keys(d.units).find((k) => norm(k) === n);
  const unitName = exactUnit ?? Object.keys(d.units).find((k) => norm(k).includes(n) || n.includes(norm(k)));
  // A partial unit match ("pipe" -> Piperunner) also lists the terrain that matches.
  const tileMatches = exactUnit ? [] : Object.entries(d.terrain).filter(([, t]) => norm(t.name).includes(n) || norm(t.kind).includes(n));
  if (unitName) {
    const vs: Record<string, number> = {};
    for (const [att, row] of Object.entries(d.damage)) if (row[unitName] !== undefined) vs[att] = row[unitName];
    return {
      unit: unitName,
      stats: d.units[unitName],
      base_damage_dealt: d.damage[unitName] ?? {},
      base_damage_taken_from: vs,
      note: 'Base damage % at full HP before CO, terrain and luck; a missing target means no weapon against it. Move types: F foot, B boots, T treads, W tires, A air, S sea, L lander, P pipe.',
      ...(tileMatches.length ? { terrain_also_matching: tileMatches.slice(0, 12).map(([id, t]) => ({ id: Number(id), ...t })) } : {}),
    };
  }
  const coName = Object.keys(d.cos).find((k) => norm(k) === n);
  if (coName) return { co: coName, ...d.cos[coName] };
  const tiles = Object.entries(d.terrain).filter(([, t]) => norm(t.name) === n || norm(t.kind) === n);
  const loose = tiles.length ? tiles : Object.entries(d.terrain).filter(([, t]) => norm(t.name).includes(n));
  if (loose.length) {
    return {
      terrain: loose.slice(0, 12).map(([id, t]) => ({ id: Number(id), ...t })),
      more: loose.length > 12 ? loose.length - 12 : undefined,
      note: 'move: movement cost per move type (missing = impassable). defense: terrain stars. ids are what a scenario state uses.',
    };
  }
  return { error: `nothing named "${name}" among units, COs or terrain` };
}

// ── Scenarios ───────────────────────────────────────────────────────────────

export type ScenarioUnit = {
  id: number; owner: number; kind: string; x: number; y: number;
  hp?: number; fuel?: number; ammo?: number; moved?: boolean;
  carried_by?: number | null; cargo?: number[]; dived?: boolean; stunned?: boolean;
};
export type ScenarioPlayer = { id: number; co?: string; funds?: number; team?: string; power?: 'N' | 'Y' | 'S'; meter?: number };
export type Scenario = {
  width: number; height: number;
  terrain?: number[];
  buildings?: Array<{ x: number; y: number; terrain: number; owner?: number | null; capture?: number }>;
  units: ScenarioUnit[];
  players?: ScenarioPlayer[];
  current?: number; day?: number; weather?: 'C' | 'R' | 'S'; funds_per_property?: number;
  fog?: boolean; powers?: boolean; dives?: boolean; seams?: boolean; deletes?: boolean;
};

/** The engine's full state from a compact scenario: anything left out takes its usual value
 *  (Plains everywhere, full HP, full fuel and ammo, two players with No CO, player 1 to move). */
export function scenarioState(sc: Scenario): Record<string, unknown> {
  const d = libawData();
  const w = sc.width, h = sc.height;
  if (!(w > 0 && h > 0 && w * h <= 2500)) throw new Error('width and height must be positive, at most 2500 tiles');
  const terrain = sc.terrain?.length ? [...sc.terrain] : new Array(w * h).fill(1);
  if (terrain.length !== w * h) throw new Error(`terrain has ${terrain.length} tiles; width*height is ${w * h}`);
  for (const b of sc.buildings || []) terrain[b.y * w + b.x] = b.terrain;
  const units: Record<string, unknown> = {};
  for (const u of sc.units || []) {
    const kind = Object.keys(d.units).find((k) => norm(k) === norm(u.kind));
    if (!kind) throw new Error(`unknown unit kind "${u.kind}"`);
    const st = d.units[kind] as { fuel: number; ammo: number };
    const hp = u.hp ?? 100;
    units[String(u.id)] = {
      id: u.id, owner: u.owner, kind, x: u.x, y: u.y, hp: { lo: hp, hi: hp },
      fuel: u.fuel ?? st.fuel, ammo: u.ammo ?? st.ammo, moved: !!u.moved, stunned: !!u.stunned,
      carried_by: u.carried_by ?? null, cargo: u.cargo ?? [], dived: !!u.dived,
    };
  }
  // Cargo listed on one side only: fill in the other.
  for (const u of Object.values(units) as any[]) {
    if (u.carried_by != null) {
      const t = units[String(u.carried_by)] as any;
      if (t && !t.cargo.includes(u.id)) t.cargo.push(u.id);
    }
    for (const c of u.cargo) {
      const cu = units[String(c)] as any;
      if (cu) { cu.carried_by = u.id; cu.x = u.x; cu.y = u.y; }
    }
  }
  const owners = [...new Set([1, 2, ...(sc.units || []).map((u) => u.owner)])].sort((a, b) => a - b);
  const given = new Map((sc.players || []).map((p) => [p.id, p]));
  const ids = sc.players?.length ? sc.players.map((p) => p.id) : owners;
  const players = ids.map((id, order) => {
    const p = given.get(id) || { id };
    const co = p.co && p.co !== 'No CO' ? Object.keys(d.cos).find((k) => norm(k) === norm(p.co!)) : undefined;
    if (p.co && p.co !== 'No CO' && !co) throw new Error(`unknown CO "${p.co}"`);
    const stars = (k: 'cop' | 'scop') => Number((co && (d.cos[co][k] as any)?.PowerStars) || 0) * 90000;
    return {
      id, team: p.team ?? String(id), co: co ?? 'No CO', funds: p.funds ?? 0, eliminated: false, order,
      power: p.power ?? 'N', meter: p.meter ?? 0, cop_cost: stars('cop'), scop_cost: stars('scop'), power_attack: 0,
    };
  });
  return {
    width: w, height: h, terrain,
    buildings: (sc.buildings || []).map((b) => [b.x, b.y, { terrain: b.terrain, owner: b.owner ?? null, capture: b.capture ?? 20 }]),
    units, players, current: sc.current ?? ids[0], day: sc.day ?? 5, funds_per_property: sc.funds_per_property ?? 1000,
    weather: sc.weather ?? 'C', move_override: {}, powers: sc.powers ?? true, seams: sc.seams ?? true,
    dives: sc.dives ?? true, deletes: sc.deletes ?? false, fog: sc.fog ?? false, partial: false, banned: [],
  };
}

/** The units and players after an action, without the board, so a result reads at a glance. */
function summary(state: any): unknown {
  const units = Object.values(state.units || {}).map((u: any) => ({
    id: u.id, owner: u.owner, kind: u.kind, x: u.x, y: u.y,
    hp: u.hp.lo === u.hp.hi ? u.hp.hi : `${u.hp.lo}-${u.hp.hi}`, display_hp: Math.ceil(u.hp.hi / 10),
    fuel: u.fuel, ammo: u.ammo, moved: u.moved,
    ...(u.carried_by != null ? { carried_by: u.carried_by } : {}), ...(u.cargo?.length ? { cargo: u.cargo } : {}),
    ...(u.dived ? { dived: true } : {}),
  }));
  const players = (state.players || []).map((p: any) => ({ id: p.id, co: p.co, funds: p.funds, power: p.power, meter: p.meter }));
  const buildings = (state.buildings || []).map(([x, y, b]: any) => ({ x, y, terrain: b.terrain, owner: b.owner, capture: b.capture }));
  return { units, players, ...(buildings.length ? { buildings } : {}), current: state.current, day: state.day, weather: state.weather };
}

export type ScenarioQuery = { legal?: boolean; options?: { unit: number; x: number; y: number }; reach?: number; build_menu?: { x: number; y: number } };
export type ScenarioRun = { results: unknown[]; error?: string };

/** Runs a scenario: any queries on the starting position, then each action in turn (stopping at
 *  the first the engine refuses). Luck: "best"/"worst" for the mover, "average", or "random". */
export function runScenario(sc: Scenario, actions: unknown[] = [], luck = 'average', query: ScenarioQuery = {}): ScenarioRun {
  const e = getEngine();
  let state: any;
  try {
    state = scenarioState(sc);
  } catch (err) {
    return { results: [], error: err instanceof Error ? err.message : String(err) };
  }
  const results: unknown[] = [];
  const parse = (s: string) => JSON.parse(s);
  let json = JSON.stringify(state);
  // A state the engine can't read fails every call; say so once.
  const legalAll = parse(e.legal(json));
  if (legalAll.error) return { results, error: legalAll.error };
  if (query.legal) {
    const labels = (legalAll.actions as any[]).map((a) => a.label);
    results.push({ query: 'legal', count: labels.length, labels: labels.slice(0, 80), more: labels.length > 80 ? labels.length - 80 : undefined });
  }
  if (query.options) results.push({ query: 'options', ...query.options, ...parse(e.options(json, query.options.unit, query.options.x, query.options.y)) });
  if (query.reach !== undefined) results.push({ query: 'reach', unit: query.reach, ...parse(e.reach(json, query.reach)) });
  if (query.build_menu) results.push({ query: 'build_menu', ...query.build_menu, ...parse(e.build_menu(json, query.build_menu.x, query.build_menu.y)) });
  for (const [i, a] of actions.entries()) {
    const aj = JSON.stringify(a);
    const isAttack = (a as any)?.then?.type === 'attack';
    const pre = isAttack ? parse(e.preview(json, aj)) : undefined;
    const r = parse(e.act_luck(json, aj, luck, 1));
    if (r.error) {
      // Say what the unit could do instead, so a refusal explains itself.
      const uid = (a as any)?.unit_id;
      const now = parse(e.legal(json));
      const mine = uid === undefined ? [] : ((now.actions || []) as any[]).filter((x) => x.action?.unit_id === uid).map((x) => x.label);
      results.push({
        action: i, refused: r.error,
        ...(uid !== undefined ? { legal_for_this_unit: mine.length ? mine.slice(0, 30) : 'none (it cannot act at all here)', more: mine.length > 30 ? mine.length - 30 : undefined } : {}),
      });
      break;
    }
    json = JSON.stringify(r.state);
    results.push({
      action: i, label: r.label, ...(pre && !pre.error ? { damage_range: { low_luck: pre.low_luck, high_luck: pre.high_luck } } : {}),
      ...(r.winner != null ? { winner: r.winner } : {}), after: summary(r.state),
    });
  }
  return { results };
}
