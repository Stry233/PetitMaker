/** The Smart Build macros: what the tools know about each one, and which macro an id, a shelf category or a road surface stands for. */
import type { CategoryId } from '../../core/model/types';
import { itemRole } from '../../state/catalog/catalog';
import type { ContentType } from '../../state/editing/edit-mode';
import type { Planting } from './planting/patch';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';
import type { GridId } from '../../core/grid/grids';
import type { I18nKey } from '../../i18n/keys';
import type { MacroRefusal } from './report';

/** What the tools need to know about one macro. */
interface MacroSpec {
  /** The grid the macro's cells lie on. */
  grid: GridId;
  /** Builds where the user pointed; otherwise it works over the whole buildable region, which is
   *  why the shell offers a reroll for it. */
  aimed: boolean;
  /** A drag from a source to a target whose course stays adjustable as a curve once it lands. */
  adjustable: boolean;
  /** How a press runs it: a spray laid along the pointer as it moves (whose options are the rise's,
   *  `spray-tool.ts`), a drag from source to target, or a planting stroke. */
  gesture: 'spray' | 'drag' | 'plant';
  /** The refusal a drag reports when the run kept nothing and named no code of its own. */
  emptyCode: MacroRefusal;
  /** What to say when the macro ran and kept nothing. */
  emptyReason: string;
  /** What a planting card plants, or null for every other macro. Its lead names the object shelf tab
   *  whose card the macro is. */
  planting: Planting | null;
  /** What the interface and Help call the action, or null for a macro no surface offers. */
  labelKey: I18nKey | null;
}

/** Available operations, including programmatic networks and category-specific planting. */
export const MACROS = {
  raise: { grid: TERRAIN_GRID, aimed: true, adjustable: false, gesture: 'spray', emptyCode: 'terrain-blocked', emptyReason: 'no ground here would take a rise', planting: null, labelKey: 'smart.raise' },
  stream: { grid: TERRAIN_GRID, aimed: true, adjustable: true, gesture: 'drag', emptyCode: 'river-blocked', emptyReason: 'no complete river can be built here', planting: null, labelKey: 'smart.stream' },
  'road-link': { grid: PLACEMENT_GRID, aimed: true, adjustable: true, gesture: 'drag', emptyCode: 'no-route', emptyReason: 'no route could be planned between these points', planting: null, labelKey: 'smart.road_link' },
  roads: { grid: PLACEMENT_GRID, aimed: false, adjustable: false, gesture: 'drag', emptyCode: 'nothing-to-connect', emptyReason: 'nothing on the map to connect', planting: null, labelKey: null },
  'patch-tree': { grid: PLACEMENT_GRID, aimed: true, adjustable: false, gesture: 'plant', emptyCode: 'terrain-blocked', emptyReason: 'no ground here would take a planting', planting: { lead: 'canopy', floor: 'groundcover' }, labelKey: 'smart.patch' },
  'patch-flora': { grid: PLACEMENT_GRID, aimed: true, adjustable: false, gesture: 'plant', emptyCode: 'terrain-blocked', emptyReason: 'no ground here would take a planting', planting: { lead: 'groundcover' }, labelKey: 'smart.patch' },
} as const satisfies Record<string, MacroSpec>;

export type MacroId = keyof typeof MACROS;
const MACRO_IDS = Object.keys(MACROS) as readonly MacroId[];

/** `id` as a macro id, or null for anything else an arming may hold. */
export function macroIdOf(id: string | null): MacroId | null {
  return id !== null && (MACRO_IDS as readonly string[]).includes(id) ? id as MacroId : null;
}

/** The macro whose card stands in the object shelf tab of `category`: the planting led by the role
 *  that category plays, or null. */
export function macroForShelfCategory(category: CategoryId): MacroId | null {
  const role = itemRole({ category });
  return role === undefined ? null : MACRO_IDS.find((id) => plantingOf(id)?.lead === role) ?? null;
}

/** The macro Smart Build arms on each terrain surface. */
const SURFACE_MACRO: Readonly<Record<ContentType, MacroId>> = { mountain: 'raise', water: 'stream', road: 'road-link' };

/** The macro Smart Build arms on the terrain surface `surface`. */
export function macroForSurface(surface: ContentType): MacroId {
  return SURFACE_MACRO[surface];
}

/** The macros the object shelf offers as cards. */
export const SHELF_MACRO_IDS: readonly MacroId[] = MACRO_IDS.filter((id) => plantingOf(id) !== null);

/** What the interface calls the macro's action, or null for a macro no surface offers. */
export function macroLabel(id: MacroId): I18nKey | null {
  return MACROS[id].labelKey;
}

/** What a planting card plants, or null for every other macro. */
export function plantingOf(id: MacroId): Planting | null {
  return MACROS[id].planting;
}
