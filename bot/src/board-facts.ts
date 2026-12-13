// What the interestingness picker (interest.ts) needs from a game page beyond the turn sample: how
// many properties are still neutral, HQs being captured, and whether units are hidden (fog). Read
// from the page the worker already loads each turn: no extra AWBW request.
import type { BoardFacts } from './interest.js';

const PROPERTY = /(City|Base|Airport|Port|HQ|Com Tower|Lab)$/;
const json = (html: string, name: string): Record<string, any> | undefined => {
  const raw = html.match(new RegExp(`${name}\\s*=\\s*(\\{[\\s\\S]*?\\});\\s*\\n`))?.[1];
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
};
const values = (x: unknown): any[] => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);

export function parseBoardFacts(html: string): BoardFacts | undefined {
  const buildings = json(html, 'buildingsInfo');
  const players = json(html, 'playersInfo');
  const units = json(html, 'unitsInfo') ?? {};
  if (!buildings || !players) return undefined;
  const all = values(buildings).flatMap((col) => values(col));
  const props = all.filter((b) => PROPERTY.test(String(b?.terrain_name ?? '')));
  const owned = (b: any) => b?.buildings_players_id !== '' && b?.buildings_players_id != null;
  const team = new Map<string, string>();
  const name = new Map<string, string>();
  for (const p of values(players)) {
    team.set(String(p.players_id), String(p.players_team || p.players_id));
    name.set(String(p.players_id), String(p.users_username || p.players_id));
  }
  const hidden = (u: any) => !/^[\d.]+$/.test(String(u?.units_hit_points ?? ''));
  const at = new Map<string, any>();
  for (const u of values(units)) if (u?.units_carried !== 'Y') at.set(`${u.units_x},${u.units_y}`, u);
  const hqCaptures: NonNullable<BoardFacts['hqCaptures']> = [];
  for (const b of props) {
    if (!/HQ$/.test(String(b.terrain_name)) || Number(b.buildings_capture ?? 20) >= 20 || !owned(b)) continue;
    const u = at.get(`${b.buildings_x},${b.buildings_y}`);
    const owner = String(b.buildings_players_id);
    if (!u || team.get(String(u.units_players_id)) === team.get(owner)) continue;
    hqCaptures.push({ owner: name.get(owner) ?? owner, by: name.get(String(u.units_players_id)) ?? '?',
      left: Number(b.buildings_capture), hp: hidden(u) ? 10 : Math.max(1, Math.ceil(Number(u.units_hit_points))) });
  }
  return { neutral: props.filter((b) => !owned(b)).length, total: props.length, hqCaptures,
    fog: values(units).some(hidden) || /gameFog\s*=\s*["']Y/.test(html) };
}
