/* tslint:disable */
/* eslint-disable */

/**
 * Apply one action (contract format) for the player to move, if legal.
 */
export function act(state: string, action: string, seed: number): string;

/**
 * Apply one action with the planner's luck mode ("random", "average", "best", "worst").
 */
export function act_luck(state: string, action: string, mode: string, seed: number): string;

/**
 * The engine's greedy baseline's next action for the player to move, in the contract format.
 */
export function bot_move(state: string): string;

/**
 * Play the bot's whole turn: `level` is "random" or "greedy". Returns a frame per action.
 */
export function bot_turn(state: string, level: string, seed: number): string;

/**
 * The build menu of the building at (x, y) (`actions::build_menu`): {"units": [{"unit", "cost"}, ...]},
 * cheapest first, at its owner's prices.
 */
export function build_menu(state: string, x: number, y: number): string;

/**
 * The COs a game can use, "No CO" first: [{name, powers: "full" | "partial" | "none"}].
 */
export function cos(): string;

/**
 * Each player's income at their next turn start: {"<player id>": funds}.
 */
export function income(state: string): string;

/**
 * Legal actions for the player to move, in the contract's format, with labels.
 */
export function legal(state: string): string;

/**
 * What a unit may do after moving to (x, y) (its own tile: no move), as the menu there would
 * offer it (`actions::options_at`): {"options": [then, ...]}, each `then` in the contract's format.
 */
export function options(state: string, unit_id: number, x: number, y: number): string;

/**
 * A position from an AWBW turn file as it stands (HP ranges kept, unlike `start`), for planning
 * the turn of a game in progress.
 */
export function position(turn_file: string): string;

/**
 * The server's `preview` (docs/socket-api.md): an attack played on copies at the lowest and the
 * highest luck rolls, as HP after. Nothing changes.
 */
export function preview(state: string, action: string): string;

/**
 * Where a unit can move and what it could fire on (`actions::reach`): {"moves": [[x, y]...], "attack": [...]}.
 */
export function reach(state: string, unit_id: number): string;

/**
 * A new game from an AWBW turn file (a map's day-1 start).
 */
export function start(turn_file: string): string;

/**
 * A new game with chosen COs: `opts` is {"cos": [first player's, second's], "powers": bool,
 * "weather"?: "clear" | "rain" | "snow" | "random"}.
 * "No CO" (or an unknown name) plays without a CO; powers need `powers` and a CO.
 */
export function start_with(turn_file: string, opts: string): string;

/**
 * The position as an AWBW turn file (the bot contract's state), using the turn file the planner
 * loaded as the template for what the engine doesn't model.
 */
export function turn_file(state: string, template: string): string;

/**
 * What player `pid` (and their team) may see (`fog::player_view`): {"state": the view,
 * "vision": per-tile counts of what sees it (row-major), or null without fog}. Dived Subs and
 * hidden Stealths out of sight are gone from the view and an enemy Sonja's HP is "?", fog or not.
 * `fog`: true applies fog rules to a game without them (what the team could see if it had fog).
 */
export function view(state: string, pid: number, fog: boolean): string;
