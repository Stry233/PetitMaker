/*
 * The repair every load path runs on a decoded map before it is installed (`io/save/open-save.ts`):
 * what a landmark now stands over, and whatever else the current rules refuse, comes off the map
 * without being deleted, and the load reports it. `decodeSave` returns the map as saved; this works
 * on that detached `GridState`.
 */
import type { AffectedObject, CompatibilityIssue, CompatibilityReport, LandmarkFootprint, RoadCutChange, TerrainChange } from '../../state/session/compatibility';
import { baseTerrainAt, holdsBase } from '../../core/model/planet/template';
import { isLaidLandmark } from '../../core/model/planet/landmarks';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { TerrainType, type GridState, type MacroCell, type MacroCoord, type PlacedObject } from '../../core/model/types';
import { bumpCellsVersion, bumpObjectsVersion, clonePlacedObject, createDefaultTerrainCell } from '../../core/model/grid-model';
import { cellKey, rectsOverlap } from '../../core/grid/rect';
import { GRIDS, TERRAIN_GRID } from '../../core/game/profile';
import { footprintTerrain } from '../../core/grid/footprint';
import { illegalTerrain, OVERLAP_RULES, standingViolations, UNDER_LANDMARK } from '../../rules/legality';
import { yieldsSpacing } from '../../rules/placement/spacing';
import { getCatalogItem } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';
import { entriesCovering, getObjectIndex, roadLookup } from '../../state/objects/object-index';
import { roadCornersHeld } from '../../core/domain/edge-cut/road-cut-states';
import { copyCorners, isSquareCorners } from '../../core/model/corners';
import { backOffAt, type SettleActions } from './settle';
import { planJob, reportWithPlan } from './plan-job';
import { idsNear } from './relocation-plan';

/** What a load took off the map: `objects` taken, `cells` terrain cells changed (on a landmark
 *  other than its planet's base, or refused or flagged by the rules), `restored` cells given the base
 *  their planet lays under a landmark, which saves from before that terrain was saved leave
 *  empty. `reset` is set when the rules still failed after the settle, so every cell went back to its
 *  planet's base and every object was planned afresh. `report` is present when anything changed, a
 *  road tile's cut included. */
export interface LandmarkClearance {
  objects: number; cells: number; restored: number;
  /** Road tiles whose stored cut was none they may hold where they stand, now holding what they keep. */
  cuts: number;
  reset?: true; report?: CompatibilityReport;
}

/** The issue a rule id names: standing on or over another object, or any other refusal. */
const issueOf = (rule: string): CompatibilityIssue => (OVERLAP_RULES.has(rule) ? 'overlapping' : 'invalid');

/**
 * Takes every unlocked object a placement where it stands refuses (`standingViolations`), with its
 * rule, and the landmark it overlaps when that is why: the whole map first, then round after round
 * the objects within reach of what the last round took (`idsNear`), since one taken can leave another
 * refused (one that stood on it). Each round takes at least one or ends. An object in `resized` keeps
 * its place over what it now reaches: while anything else is refused, only that comes off, then of the
 * resized only those refused for something other than an overlap, then of those that overlap each
 * other the later in map order, and the rest are judged again once they have. Before any of that, an
 * object that gives way in a spaced pair (`rules/placement/spacing.ts:yieldsSpacing`) comes off alone, so
 * the one it stood too close to keeps its place whichever the save wrote first.
 */
function takeRefused(
  state: GridState, rules: RuleDispatcher, laid: readonly PlacedObject[], resized: ReadonlySet<string>,
  take: (o: PlacedObject, rule: string, landmark?: string) => void,
): void {
  let ids = [...state.objects.values()].filter((o) => !o.locked).map((o) => o.id);
  for (;;) {
    const refused = standingViolations(state, rules, ids);
    if (refused.size === 0) return;
    const others = [...refused].filter(([id]) => !resized.has(id));
    const yielding = others.filter(([id]) => givesWay(state, state.objects.get(id)!));
    const unfit = [...refused].filter(([, rule]) => !OVERLAP_RULES.has(rule));
    const round = yielding.length > 0 ? yielding : others.length > 0 ? others : unfit.length > 0 ? unfit : laterOfOverlapping(state, [...refused]);
    const rects = round.map(([id]) => objectRect(state.objects.get(id)!));
    for (const [id, rule] of round) {
      const o = state.objects.get(id)!;
      const under = rule === UNDER_LANDMARK ? laid.find((l) => rectsOverlap(objectRect(l), objectRect(o)))?.id : undefined;
      take(o, rule, under);
    }
    const off = new Set(round.map(([id]) => id));
    const deferred = [...refused.keys()].filter((id) => !off.has(id));
    ids = [...new Set([...idsNear(state, rects), ...deferred])];
  }
}

/** Whether `o` is the one that gives way to something it stands too close to on `state`. */
function givesWay(state: GridState, o: PlacedObject): boolean {
  const item = getCatalogItem(o.catalogId);
  return !!item && yieldsSpacing(state, item, objectRect(o, item), o.id);
}

/** Of `refused`, in map order, each that overlaps one before it that is kept; the first is always kept,
 *  so the last of any group that overlaps comes off. All of `refused` when none overlap. */
function laterOfOverlapping(state: GridState, refused: readonly (readonly [string, string])[]): (readonly [string, string])[] {
  const kept: ReturnType<typeof objectRect>[] = [];
  const later = refused.filter(([id]) => {
    const r = objectRect(state.objects.get(id)!);
    if (kept.some((k) => rectsOverlap(k, r))) return true;
    kept.push(r);
    return false;
  });
  return later.length > 0 ? later : [...refused];
}

/** `changes` with one entry per cell, in first-change order: what it held first and holds last. */
function mergedChanges(changes: readonly TerrainChange[]): TerrainChange[] {
  const byCell = new Map<string, TerrainChange>();
  for (const t of changes) {
    const key = cellKey(t.x, t.y);
    const first = byCell.get(key);
    byCell.set(key, first ? { ...first, after: t.after } : t);
  }
  return [...byCell.values()];
}

/**
 * Gives every road tile of `state` the corners it keeps where it stands
 * (`core/domain/edge-cut/road-cut-states.ts:roadCornersHeld`), as the cut repair does after an edit:
 * a tile holding a shape the editor does not make opens whole. Run once the map's objects have
 * settled, since a tile's cuts follow from its neighbours. Returns each tile it changed, with the
 * corners it held.
 */
function fitRoadCuts(state: GridState): RoadCutChange[] {
  const roads = roadLookup(state);
  const changed: RoadCutChange[] = [];
  for (const o of [...state.objects.values()]) {
    if (!o.corners || roads(o.position.x, o.position.y) !== o) continue;
    const held = roadCornersHeld(roads, o);
    if (held === o.corners) continue;
    changed.push({ id: o.id, x: o.position.x, y: o.position.y, before: copyCorners(o.corners) });
    o.corners = isSquareCorners(held) ? undefined : held;
    // Edited in place: re-indexed as a trim's apply does.
    bumpObjectsVersion(state, { added: [o] });
  }
  return changed;
}

const footprintOf = (o: PlacedObject): LandmarkFootprint =>
  ({ id: o.id, x: o.position.x, y: o.position.y, width: o.width ?? 0, height: o.height ?? 0 });
const centre = (r: LandmarkFootprint): MacroCoord => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/**
 * Takes off `state` what its landmarks now stand over and whatever else the current rules refuse,
 * each object keeping its taint, and reports it with the planner's plan, which is made when the
 * report's `plan` is first read (`plan-job.ts`); a map the rules built comes back as it went in. `asSaved` is where the save's landmarks stood (`ParsedSave.landmarksAsSaved`).
 * A landmark's cells get exactly its planet's base; a cell the rules refuse
 * (`rules/legality.ts:illegalTerrain`) goes back to the base; what a post-stroke rule then
 * flags gives way (`settle.ts:backOffAt`) a layer at a time, then to the base and
 * then to none, never into a landmark's ground; every object a placement where it stands refuses comes off. Should the
 * rules still fail, every cell returns to the base and every object is planned afresh,
 * so the map the plan lands on, and the one it leaves, pass `rules/legality.ts:isLegalMap`.
 * `resized` names the objects written at another footprint than their item's today, which keep
 * their place over what they now reach.
 */
export function clearUnderLandmarks(
  state: GridState, rules: RuleDispatcher, asSaved: readonly LandmarkFootprint[] = [], resized: ReadonlySet<string> = new Set(),
): LandmarkClearance {
  const cleared: LandmarkClearance = { objects: 0, cells: 0, restored: 0, cuts: 0 };
  const laid = [...state.objects.values()].filter(isLaidLandmark);
  const rects = laid.map((l) => objectRect(l));
  const affected: Omit<AffectedObject, 'shift'>[] = [];
  const terrain: TerrainChange[] = [];
  const took = new Set<number>();
  const taken: PlacedObject[] = [];
  const takeOff = (o: PlacedObject): void => {
    bumpObjectsVersion(state, { removed: [o] });
    state.objects.delete(o.id);
    taken.push(o);
  };
  for (const o of [...state.objects.values()]) {
    if (o.locked) continue;
    const at = rects.findIndex((l) => rectsOverlap(l, objectRect(o)));
    if (at < 0) continue;
    takeOff(o);
    took.add(at);
    affected.push({ object: clonePlacedObject(o), issue: 'covered', landmark: laid[at]!.id });
  }
  // The base a planet lays under a landmark is fixed; the settle below repairs around it, never into it.
  const held = new Set<string>();
  // A cell gives way to the base, or to none where it holds that already.
  const giveBack = (cell: MacroCell, x: number, y: number) => {
    const after = holdsBase(state.template, x, y, cell) ? null : baseTerrainAt(state.template, x, y);
    terrain.push({ x, y, before: cell.terrain, after });
    cell.terrain = after;
    bumpCellsVersion(state);
    cleared.cells++;
  };
  // What a post-stroke rule flags gives way a layer at a time: a mountain above the base and
  // above layer 1 drops a layer, anything else gives way whole.
  const giveWay = (cell: MacroCell, x: number, y: number) => {
    const t = cell.terrain;
    const laid = baseTerrainAt(state.template, x, y);
    const floor = Math.max(1, laid?.type === TerrainType.Mountain ? laid.elevation : 0);
    if (!t || t.type !== TerrainType.Mountain || t.patchOnly || t.elevation <= floor) { giveBack(cell, x, y); return; }
    const after = createDefaultTerrainCell(TerrainType.Mountain, t.elevation - 1);
    terrain.push({ x, y, before: t, after });
    cell.terrain = after;
    bumpCellsVersion(state);
    cleared.cells++;
  };
  rects.forEach((l, i) => {
    const before = terrain.length;
    const under = footprintTerrain(l);
    for (let y = Math.max(0, under.y); y < Math.min(state.template.height, under.y + under.h); y++) {
      for (let x = Math.max(0, under.x); x < Math.min(state.template.width, under.x + under.w); x++) {
        const cell = state.cells[y]?.[x];
        if (!cell) continue;
        const laidTerrain = baseTerrainAt(state.template, x, y);
        if (laidTerrain) held.add(cellKey(x, y));
        if (holdsBase(state.template, x, y, cell)) continue;
        if (cell.terrain) { cleared.cells++; }
        else if (!laidTerrain) continue;
        if (laidTerrain) cleared.restored++;
        terrain.push({ x, y, before: cell.terrain, after: laidTerrain ?? null, landmark: laid[i]!.id });
        cell.terrain = laidTerrain ?? null;
      }
    }
    if (terrain.length > before) took.add(i);
  });
  if (terrain.length > 0) bumpCellsVersion(state);
  // An object on the ground a landmark rests on (its footprint's terrain cells, which reach past
  // its edge where the grids are offset) that the rules refuse there is covered by it too.
  const grounds = rects.map((l) => {
    const under = footprintTerrain(l);
    const offset = GRIDS[TERRAIN_GRID].offset;
    return { x: under.x + offset.x, y: under.y + offset.y, w: under.w, h: under.h };
  });
  const onGround = [...state.objects.values()].filter((o) => !o.locked && grounds.some((g) => rectsOverlap(g, objectRect(o))));
  for (const [id, rule] of standingViolations(state, rules, onGround.map((o) => o.id))) {
    const o = state.objects.get(id)!;
    const at = grounds.findIndex((g) => rectsOverlap(g, objectRect(o)));
    takeOff(o);
    took.add(at);
    affected.push({ object: clonePlacedObject(o), issue: 'covered', landmark: laid[at]!.id, rule });
  }
  // A cell the rules refuse as it stands goes back to the base.
  const judgedAt = state.cellsVersion;
  const refusedTerrain = illegalTerrain(state, rules);
  for (const c of refusedTerrain) {
    if (!held.has(cellKey(c.x, c.y))) giveBack(state.cells[c.y]![c.x]!, c.x, c.y);
  }

  let flaggedBy = '';
  const act: SettleActions = {
    eraseTerrain: (c) => { giveWay(state.cells[c.y]![c.x]!, c.x, c.y); return true; },
    removeObject: (o) => {
      takeOff(o);
      affected.push({ object: clonePlacedObject(o), issue: issueOf(flaggedBy), rule: flaggedBy });
      return true;
    },
  };
  // The first unlocked object over the cell in map order. Objects a round takes leave the index only
  // when the round ends, so the index is read through what still stands.
  const standingAt = (c: { x: number; y: number }) => {
    const cellRect = { x: c.x, y: c.y, w: 1, h: 1 };
    return entriesCovering(getObjectIndex(state), cellRect)
      .find((e) => state.objects.has(e.obj.id) && !e.obj.locked && rectsOverlap(e.rect, cellRect))?.obj;
  };
  // Every round takes something or ends the settle, so it stops within the map's cell and object count.
  for (;;) {
    const violations = rules.validatePostStroke(state);
    if (violations.length === 0) break;
    const before = taken.length + cleared.cells;
    const seen = new Set<string>();
    for (const v of violations) {
      flaggedBy = v.ruleId;
      for (const c of v.cells) {
        const key = cellKey(c.x, c.y);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!state.cells[c.y]?.[c.x]) continue;
        backOffAt(state, act, c, { standingAt, held });
      }
    }
    if (taken.length + cleared.cells === before) break;
  }
  takeRefused(state, rules, laid, resized, (o, rule, landmark) => {
    takeOff(o);
    affected.push({ object: clonePlacedObject(o), issue: landmark ? 'covered' : issueOf(rule), ...(landmark ? { landmark } : {}), rule });
  });
  // Every object stands legally now (`takeRefused`); what is left to fail is the terrain, which reads
  // the cells alone: while none changed (each change above bumps their version) the first reading holds.
  const stillRefused = (): MacroCoord[] => (state.cellsVersion === judgedAt ? refusedTerrain : illegalTerrain(state, rules));
  if (rules.validatePostStroke(state, { firstOnly: true }).length > 0 || stillRefused().length > 0) {
    cleared.reset = true;
    state.cells.forEach((row, y) => row.forEach((cell, x) => {
      if (holdsBase(state.template, x, y, cell)) return;
      const laidTerrain = baseTerrainAt(state.template, x, y);
      terrain.push({ x, y, before: cell.terrain, after: laidTerrain });
      cell.terrain = laidTerrain;
      cleared.cells++;
    }));
    bumpCellsVersion(state);
    for (const o of [...state.objects.values()]) {
      if (o.locked) continue;
      takeOff(o);
      affected.push({ object: clonePlacedObject(o), issue: 'invalid' });
    }
  }
  const cuts = fitRoadCuts(state);
  cleared.cuts = cuts.length;
  if (taken.length + terrain.length + cuts.length === 0) return cleared;
  cleared.objects = taken.length;

  const shifts = laid.map((l) => {
    const was = asSaved.find((s) => s.id === l.id);
    const now = footprintOf(l);
    const moved = was && (was.x !== now.x || was.y !== now.y || was.width !== now.width || was.height !== now.height);
    const shift = was ? { x: centre(now).x - centre(was).x, y: centre(now).y - centre(was).y } : { x: 0, y: 0 };
    return { shift, landmark: { id: l.id, ...(moved ? { was: { ...was } } : {}), now, distance: Math.round(Math.hypot(shift.x, shift.y)) } };
  });
  const shiftOf = (id: string | undefined): MacroCoord => shifts[laid.findIndex((l) => l.id === id)]?.shift ?? { x: 0, y: 0 };
  const objects = affected.map((a) => ({ ...a, shift: shiftOf(a.landmark) }));
  // The plan is made when it is first read, from the map as it stands here.
  cleared.report = reportWithPlan({
    landmarks: shifts.filter((_, i) => took.has(i)).map((s) => s.landmark),
    objects,
    terrain: mergedChanges(terrain),
    cuts,
  }, planJob(state, rules, objects));
  return cleared;
}
