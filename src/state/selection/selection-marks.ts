/**
 * What a map view marks for a selection, derived from the selection and the map in one place. A
 * view is handed the whole of it (`ToolOverlay.setSelectionMarks`) and shows that and nothing else,
 * so no writer clears, appends or remembers what stood before.
 */
import type { GridState, MacroCoord } from '../../core/model/types';
import type { Rect } from '../../core/grid/rect';
import type { GridId } from '../../core/grid/grids';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';
import { getCell } from '../../core/model/grid-model';
import { isCoatingItem } from '../../core/model/catalog/traits';
import { getCatalogItem } from '../catalog/catalog';
import { getPlacedObjectSize, objectElevation } from '../objects/object-geometry';
import type { BlockRef } from './selection';

/**
 * One thing marked. An `object` is a placed object over its footprint `rect` on the placement grid:
 * a view that draws bodies outlines its body, a flat view marks the footprint. A `box` is a rect on
 * `grid`: `exact` is the outline of a regular body (a terrain cell, a lone road, a picked cell),
 * which every view draws; any other box is a footprint only a flat view frames (a placed blueprint,
 * a ring carried through a turn), the interface framing the projected bodies elsewhere.
 */
export type SelectionMark =
  | { readonly kind: 'object'; readonly id: string; readonly rect: Rect }
  | { readonly kind: 'box'; readonly rect: Rect; readonly grid: GridId; readonly exact: boolean };

/** Everything a view shows for a selection. */
export interface SelectionMarks {
  readonly marks: readonly SelectionMark[];
  /** Several members marked together, each in a ring inside the brackets of the whole; false is at
   *  most one mark, standing alone. */
  readonly plural: boolean;
  /** The layer a lone mark's label names; null without a label. */
  readonly layer: number | null;
  /** Whether a lone mark plays its entrance every time it is set, as a picked cell, a placed
   *  blueprint's footprint and a ring carried through a turn do; false plays it once, when the mark
   *  replaces another. */
  readonly entersEachTime: boolean;
}

export const NO_SELECTION_MARKS: SelectionMarks = { marks: [], plural: false, layer: null, entersEachTime: false };

/** What the marks read beside the selection: whether the map's layer numbers are drawn (a lone
 *  mark is labelled only while they are not), the picked cell, and the footprint of a placed
 *  blueprint selected whole (`placed-groups.ts:selectedGroupFrame`). */
interface SelectionMarkFacts {
  showNumbers: boolean;
  picked?: MacroCoord | null;
  frame?: Rect | null;
}

const box = (rect: Rect, grid: GridId, exact: boolean): SelectionMark => ({ kind: 'box', rect, grid, exact });

const lone = (mark: SelectionMark, layer: number | null, entersEachTime: boolean): SelectionMarks =>
  ({ marks: [mark], plural: false, layer, entersEachTime });

/** The mark of one member, null for an object the map no longer holds. A road standing `alone` is
 *  flat and regular, so like a terrain cell it is marked by its exact box. */
function markOf(gs: GridState, ref: BlockRef, alone: boolean): SelectionMark | null {
  if (ref.kind === 'terrain') return box({ x: ref.x, y: ref.y, w: 1, h: 1 }, TERRAIN_GRID, true);
  const obj = gs.objects.get(ref.id);
  if (!obj) return null;
  const size = getPlacedObjectSize(obj);
  const rect = { x: obj.position.x, y: obj.position.y, w: size.w, h: size.h };
  return alone && isCoatingItem(getCatalogItem(obj.catalogId)) ? box(rect, PLACEMENT_GRID, true) : { kind: 'object', id: obj.id, rect };
}

/** The layer a lone member stands on. */
function layerOf(gs: GridState, ref: BlockRef): number {
  if (ref.kind === 'terrain') return getCell(gs.cells, ref.x, ref.y)?.terrain?.elevation ?? 0;
  const obj = gs.objects.get(ref.id);
  return obj ? objectElevation(gs, obj) : 0;
}

/**
 * The marks of the selection `refs` on `gs`. A placed blueprint selected whole is its one footprint,
 * whatever it holds; with nothing selected a picked cell (EDIT-54) is that cell's exact box,
 * unlabelled, since it names a place and not a layer; one member stands alone with its layer's
 * label; several stand together, unlabelled, since one label cannot speak for members on different
 * layers.
 */
export function selectionMarks(gs: GridState, refs: readonly BlockRef[], { showNumbers, picked = null, frame = null }: SelectionMarkFacts): SelectionMarks {
  if (frame) return lone(box(frame, PLACEMENT_GRID, false), null, true);
  if (refs.length === 0) return picked ? lone(box({ x: picked.x, y: picked.y, w: 1, h: 1 }, PLACEMENT_GRID, true), null, true) : NO_SELECTION_MARKS;
  if (refs.length === 1) {
    const mark = markOf(gs, refs[0]!, true);
    return mark ? lone(mark, showNumbers ? null : layerOf(gs, refs[0]!), false) : NO_SELECTION_MARKS;
  }
  return { marks: refs.flatMap((ref) => markOf(gs, ref, false) ?? []), plural: true, layer: null, entersEachTime: false };
}

/**
 * The marks of objects part-way through a turn: each member's footprint as the map now holds it,
 * `dx`, `dy` cells from where it stands (zero for an object spinning in place), since the map took
 * the turn before the animation began and only the centre travels. A member the map no longer
 * holds is left out.
 */
export function turningMarks(gs: GridState, members: readonly { id: string; dx: number; dy: number }[], showNumbers: boolean): SelectionMarks {
  const plural = members.length > 1;
  let layer: number | null = null;
  const marks = members.flatMap((m) => {
    const obj = gs.objects.get(m.id);
    if (!obj) return [];
    const size = getPlacedObjectSize(obj);
    if (!plural && !showNumbers) layer = objectElevation(gs, obj);
    return [box({ x: obj.position.x + m.dx, y: obj.position.y + m.dy, w: size.w, h: size.h }, PLACEMENT_GRID, false)];
  });
  return { marks, plural, layer, entersEachTime: true };
}
