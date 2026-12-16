/** Values a tool uses for an omitted argument. Handlers, schema text and approval descriptions read them here. */
import { getPavingMaterials } from '../../state/catalog/catalog';

export const TOOL_DEFAULTS = {
  terraceBaseRadius: 5,
  terraceTiers: 2,
  wallCrest: 6,
  wallDepth: 14,
  poolElevation: 1,
  riverWidth: 4,
  historySteps: 1,
} as const;

/** The size limits a call or a brief is held to. Tool descriptions, refusals and skill bodies read
 *  them here (`SKILL_TOKENS`), and `exec/executor.ts` sizes a brief's role by them. */
export const TOOL_LIMITS = {
  /** Object cells one paint_terrain call may name. */
  paintCells: 4000,
  /** Cells one build_road call may lay. */
  roadCells: 400,
  /** The rectangle one helper is given, a place a single drawing can hold: its cells and its longer side at most. */
  placeCells: 1600,
  placeSide: 56,
  /** The longest side of a district, which a lead of its own plans and divides into places. */
  districtSide: 72,
  /** The helpers and district leads of one job that work at the same time; a job briefs more in rounds, each once the last has returned. */
  helpersAtOnce: 4,
  /** The helpers and district leads one job may brief over all its rounds; the rest of its area it builds itself. */
  helpersPerJob: 12,
} as const;

/** The `{token}`s a skill body may name, filled from `TOOL_LIMITS` when the skill loads. */
export const SKILL_TOKENS: Readonly<Record<string, string>> = {
  paintCells: String(TOOL_LIMITS.paintCells),
  districtSide: String(TOOL_LIMITS.districtSide),
  helpersAtOnce: String(TOOL_LIMITS.helpersAtOnce),
};

/** The catalog's first road, the surface the tile brush arms by default. */
export const defaultRoadId = (): string => getPavingMaterials()[0]!.id;
