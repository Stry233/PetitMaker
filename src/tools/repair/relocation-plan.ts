/*
 * Where objects a load took off the map (or a hand repair left standing illegally) could stand
 * again, and putting them there. The planner is pure: it judges every spot on a copy of the map
 * through the rule registry it is handed, as a placement would be judged, and returns the plan.
 * `applyRelocation` lands a plan on a map through that map's executor as one undo step.
 */
import type { CommandExecutor, Stroke } from '../../core/commands/command-executor';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import type { PlannedMove, RelocationPlan, RelocationResult } from '../../state/session/compatibility';
import { copyCorners } from '../../core/model/corners';
import { bumpObjectsVersion, cloneGridState, clonePlacedObject } from '../../core/model/grid-model';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { isCoating } from '../../core/model/catalog/traits';
import type { GridState, MacroCoord, PlacedObject, ValidationError } from '../../core/model/types';
import { ProvSource, type SourceContext } from '../../core/provenance/types';
import { cellKey, rectsOverlap, type Rect } from '../../core/grid/rect';
import { landmarkRects, standingViolations } from '../../rules/legality';
import { viewWithout } from '../../state/objects/view-without';
import { widestExclusion } from '../../rules/placement/spacing';
import { getCatalogItem } from '../../state/catalog/catalog';
import { createExecutor } from '../../state/executor';
import { objectRect, surfaceElevationAt } from '../../state/objects/object-geometry';
import { entriesNear, getObjectIndex } from '../../state/objects/object-index';

/** How far from the spot its shift points it to an object may be planned, in cells. */
const RELOCATION_RADIUS = 16;

export type { RelocationResult };

/** An object to plan for, and the shift its first tries follow: the move of the landmark it made
 *  room for, in cells, or none when that is unknown. */
export interface RelocationItem { object: PlacedObject; shift: MacroCoord }

/** The relocation's authorship: the editor's own repair, so each object keeps the taint it had. */
const REPAIR: SourceContext = { source: ProvSource.AutoRepair };

/** "rule|x,y" for every cell a violation names. */
function violationKeys(violations: readonly ValidationError[]): Set<string> {
  const keys = new Set<string>();
  for (const v of violations) for (const c of v.cells) keys.add(`${v.ruleId}|${cellKey(c.x, c.y)}`);
  return keys;
}

/** `o` moved by (dx, dy), standing on the ground there, sharing nothing mutable with `o`. */
function shifted(state: GridState, o: PlacedObject, dx: number, dy: number): PlacedObject {
  const x = o.position.x + dx, y = o.position.y + dy;
  return {
    ...o, position: { x, y }, elevation: surfaceElevationAt(state, x, y),
    ...(o.corners ? { corners: copyCorners(o.corners) } : {}),
  };
}

/** Where a landing happens: the map, its executor, its landmarks' footprints and the post-stroke check. */
interface Landing { state: GridState; ex: CommandExecutor; landmarks: readonly Rect[]; holds: () => boolean }

/**
 * Lands `moved` (the members' new copies) on `state` through `ex`, all or none: each copy must pass
 * the pre-command rules on the map without the members, the members standing on the map are lifted,
 * and the map then breaks no post-stroke rule it did not break before (`holds`). Returns the objects
 * as they landed, or null with the map as it was.
 */
function landAll({ state, ex, landmarks, holds }: Landing, moved: readonly PlacedObject[], probe: GridState = state): PlacedObject[] | null {
  const rules = ex.getRegistry();
  const { width, height } = state.template;
  for (const o of moved) {
    const r = objectRect(o);
    if (r.x < 0 || r.y < 0 || r.x + r.w > width || r.y + r.h > height) return null;
    if (landmarks.some((l) => rectsOverlap(l, r))) return null;
  }
  for (const o of moved) {
    if (rules.validatePreCommand(rules.resolve(placeObjectCommand(o), probe), probe).length > 0) return null;
  }
  return ex.transaction({}, (tx) => {
    for (const o of moved) {
      if (state.objects.has(o.id) && !ex.execute(removeObjectCommand(o)).success) { tx.rollback(); return null; }
    }
    for (const o of moved) {
      if (!ex.execute(placeObjectCommand(o)).success) { tx.rollback(); return null; }
    }
    if (!holds()) { tx.rollback(); return null; }
    return moved.map((o) => clonePlacedObject(state.objects.get(o.id)!));
  });
}

/** A check that `state` breaks no post-stroke rule beyond those it breaks now. */
function holdsAgainstNow(state: GridState, rules: RuleDispatcher): () => boolean {
  const baseline = violationKeys(rules.validatePostStroke(state));
  return baseline.size === 0
    ? () => rules.validatePostStroke(state, { firstOnly: true }).length === 0
    : () => [...violationKeys(rules.validatePostStroke(state))].every((k) => baseline.has(k));
}

/**
 * Plans where `items` could stand on `state` without changing it. Each item belongs to one pattern
 * (`patternsOf`); a pattern tries rigid shifts, its own `shift` rounded to whole cells first and then
 * the shifts nearest it within `RELOCATION_RADIUS`, first with every member when it follows a
 * landmark's move, then with its items alone, and takes the first where each moved copy passes the rules. Items no shift fits are planned
 * one at a time, each at the nearest such spot. Each spot is judged with the earlier ones taken, so
 * the plan lands as a whole. Deterministic: one map and one item list give one plan.
 */
export function planRelocation(state: GridState, rules: RuleDispatcher, items: readonly RelocationItem[]): RelocationPlan {
  const steps = planRelocationSteps(state, rules, items);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** How far a plan or a landing stands, 0 to 1, as its steps write it: it never falls, and reaches 1
 *  as the last step ends. */
export interface StepShare { share: number }

/** Raises `progress` to `share`, never lowering it. */
const reach = (progress: StepShare | undefined, share: number): void => {
  if (progress && share > progress.share) progress.share = Math.min(1, share);
};

/** The share of a plan's time spent placing the items, the rest going to its closing read: 0.987 to
 *  0.997 measured on stacked maps of 1,200 to 8,000 set-aside objects. */
const PLACING_SHARE = 0.99;
/** The share of a landing's time spent landing the groups, the rest going to its closing check:
 *  0.939 to 0.959 on the same maps. */
const LANDING_SHARE = 0.95;

/**
 * `planRelocation` a step at a time, for a caller that must not hold its thread for the whole plan:
 * it yields after each try and each object read, so the longest stretch between two yields is one
 * judgement of the map, and returns the plan `planRelocation` returns. `state` is read at the first
 * step and whenever a landing is withdrawn, so it stays as it is until the last one. `progress` is
 * told how far it stands: the items placed or given up of those to place, then the closing read.
 */
export function* planRelocationSteps(
  state: GridState, rules: RuleDispatcher, items: readonly RelocationItem[], progress?: StepShare,
): Generator<void, RelocationPlan, void> {
  const scratch = cloneGridState(state);
  // The regional load limit is no legality rule: a full region trips its own notice, never the repair.
  scratch.ignoreChunkLoad = true;
  // An item still standing on the map (one left to place by hand) is planned as if it were off it.
  const lifted = items.flatMap((i) => (scratch.objects.has(i.object.id) ? [scratch.objects.get(i.object.id)!] : []));
  for (const o of lifted) scratch.objects.delete(o.id);
  if (lifted.length > 0) bumpObjectsVersion(scratch, { removed: lifted });
  const ex = createExecutor(scratch, rules);
  const holds = holdsAgainstNow(scratch, rules);
  const landing: Landing = { state: scratch, ex, landmarks: landmarkRects(scratch), holds };
  const shiftOf = new Map(items.map((i) => [i.object.id, i.shift]));
  const moves: PlannedMove[] = [];
  let group = 0;
  // Items placed or given up, of those to place.
  let decided = 0;
  const decide = (n: number): void => {
    decided += n;
    reach(progress, PLACING_SHARE * (decided / Math.max(1, items.length)));
  };
  // Every try lands as the editor's own repair and reports no refusal.
  const tryLanding = (moved: readonly PlacedObject[], probe?: GridState): PlacedObject[] | null =>
    ex.transaction({ silent: true, source: REPAIR }, () => landAll(landing, moved, probe));
  function* tryShifts(members: readonly PlacedObject[], candidates: readonly MacroCoord[], kind: 'pattern-shift' | 'group-shift'): Generator<void, boolean, void> {
    const probe = viewWithout(scratch, members);
    const rects = members.map((o) => objectRect(o));
    const { width, height } = scratch.template;
    // A shift that takes a footprint off the map or onto a landmark is passed over before any copy is made.
    const clear = (dx: number, dy: number): boolean => rects.every((r) => {
      const at = { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h };
      return at.x >= 0 && at.y >= 0 && at.x + at.w <= width && at.y + at.h <= height && !landing.landmarks.some((l) => rectsOverlap(l, at));
    });
    for (const { x, y } of candidates) {
      if (!clear(x, y)) continue;
      const landed = tryLanding(members.map((o) => shifted(scratch, o, x, y)), probe);
      yield;
      if (!landed) continue;
      for (const to of landed) moves.push({ id: to.id, group, proposal: { kind, shift: { x, y }, to } });
      group++;
      return true;
    }
    return false;
  }
  for (const { members, taken } of yield* patternsOf(scratch, items.map((i) => i.object))) {
    const shift = shiftOf.get(taken[0]!.id)!;
    const candidates = shiftsNear(shift, RELOCATION_RADIUS);
    // A pattern moves whole only to follow its landmark's move; without one, moving members the
    // load did not take would only nudge the visitor's work.
    const follows = shift.x !== 0 || shift.y !== 0;
    if (follows && members.length > taken.length && (yield* tryShifts(members, candidates, 'pattern-shift'))) { decide(taken.length); continue; }
    if (yield* tryShifts(taken, candidates, 'group-shift')) { decide(taken.length); continue; }
    for (const o of taken) {
      let landed: PlacedObject[] | null = null;
      for (const { x, y } of candidates) {
        landed = tryLanding([shifted(scratch, o, x, y)]);
        yield;
        if (landed) break;
      }
      moves.push({ id: o.id, group: group++, proposal: landed ? { kind: 'single-move', to: landed[0]! } : { kind: 'no-place' } });
      decide(1);
    }
  }
  const plan = { moves: yield* withdrawUntilLegal(state, scratch, rules, moves, progress) };
  reach(progress, 1);
  return plan;
}

/** How far an object's footprint reaches into another's legality, in cells: the widest spacing an
 *  item keeps from its kind, and a cell for touching. Terrain, which the door and flatness rules
 *  read, no landing changes. */
const legalityReach = (): number => widestExclusion() + 1;

/** The unlocked objects of `state` whose legality an object at `rects` can change, in map order. */
export function idsNear(state: GridState, rects: readonly Rect[]): string[] {
  if (rects.length === 0) return [];
  const reach = legalityReach();
  const index = getObjectIndex(state);
  const ids = new Set<string>();
  for (const r of rects) {
    const around = { x: r.x - reach, y: r.y - reach, w: r.w + 2 * reach, h: r.h + 2 * reach };
    for (const e of entriesNear(index, around)) if (!e.obj.locked && rectsOverlap(e.rect, around)) ids.add(e.obj.id);
  }
  return [...state.objects.keys()].filter((id) => ids.has(id));
}

/** How many objects one step of a closing read judges. */
const CLOSING_READ = 64;

/**
 * `moves` with the last landed groups withdrawn until every object on `scratch` (the plan landed on
 * `state`'s copy) within reach of a landing (`idsNear`) stands legally: a withdrawn group's items stay
 * off the map and the members it would have moved stay where `state` has them. Each round withdraws
 * one group, so it ends within the plan's group count, and the plan with no landing at all leaves the
 * map as the caller made it. A round reads the objects a few at a time, each judged alone on the
 * same map, and yields between.
 */
function* withdrawUntilLegal(
  state: GridState, scratch: GridState, rules: RuleDispatcher, moves: PlannedMove[], progress?: StepShare,
): Generator<void, PlannedMove[], void> {
  let plan = moves;
  const landed = () => plan.flatMap((m) => (m.proposal.kind === 'no-place' ? [] : [objectRect(m.proposal.to)]));
  for (;;) {
    const ids = idsNear(scratch, landed());
    let refused = false;
    for (let at = 0; at < ids.length && !refused; at += CLOSING_READ) {
      refused = standingViolations(scratch, rules, ids.slice(at, at + CLOSING_READ)).size > 0;
      // A later round, after a withdrawal, reads again what the first read; the share holds meanwhile.
      reach(progress, PLACING_SHARE + (1 - PLACING_SHARE) * Math.min(1, (at + CLOSING_READ) / ids.length));
      yield;
    }
    if (!refused) break;
    const last = plan.reduce((g, m) => (m.proposal.kind === 'no-place' ? g : Math.max(g, m.group)), -1);
    if (last < 0) break;
    const group = plan.filter((m) => m.group === last);
    const off = group.flatMap((m) => { const o = scratch.objects.get(m.id); return o ? [o] : []; });
    for (const o of off) scratch.objects.delete(o.id);
    const back = group.flatMap((m) => { const o = state.objects.get(m.id); return o ? [clonePlacedObject(o)] : []; });
    for (const o of back) scratch.objects.set(o.id, o);
    bumpObjectsVersion(scratch, { removed: off, added: back });
    plan = plan.flatMap((m) => (m.group !== last ? [m] : state.objects.has(m.id) ? [] : [{ ...m, proposal: { kind: 'no-place' as const } }]));
  }
  return plan;
}

/**
 * Lands `plan` on `state` through its executor `ex` as one undo step: each planned object goes to
 * its planned spot, lifted first where it stands. The members of one group land together or not at
 * all; a group that no longer fits (a spot taken since the plan) is left as it is, and a planned
 * object off the map that does not land stays off it.
 */
export function applyRelocation(ex: CommandExecutor, state: GridState, plan: RelocationPlan): RelocationResult {
  return relocationLanding(ex, state, plan).result();
}

/** A plan being landed a step at a time, for a caller that must not hold its thread for the whole
 *  landing. Nothing else may change the map between its first step and its last. */
export interface PlanLanding {
  /** Whether the landing is done. */
  readonly done: boolean;
  /** How far it stands, 0 to 1 (`StepShare`): the groups landed, then the closing check. */
  readonly share: number;
  /** Lands until it is done or `pause`, asked after each step, answers true. Whether it is done. */
  advance(pause: () => boolean): boolean;
  /** What the landing did, the rest of it landed now where it is not done. */
  result(): RelocationResult;
}

/**
 * `applyRelocation` a step at a time: a step lands one group or reads a few objects of the closing
 * check, and however the steps are sliced the map, the result and the one undo step are those of
 * the whole landing. The regional load limit is off on `state` from the first step to the last.
 */
export function relocationLanding(ex: CommandExecutor, state: GridState, plan: RelocationPlan): PlanLanding {
  const did: RelocationResult = { moved: 0, removed: 0, unplanned: 0 };
  let steps: Generator<void, void, void> | null = null;
  // The stroke of the first slice, which the last one folds into one undo entry.
  let whole: Stroke | null = null;
  let enforced: boolean | undefined;
  let done = false;
  const progress: StepShare = { share: 0 };
  const advance = (pause: () => boolean): boolean => {
    if (done) return true;
    ex.transaction({ silent: true, source: REPAIR }, (stroke) => {
      if (!steps) {
        // The plan was judged without the regional load limit, so it lands without it.
        enforced = state.ignoreChunkLoad;
        state.ignoreChunkLoad = true;
        whole = stroke;
        steps = landSteps(ex, state, plan, did, progress);
      }
      try {
        for (;;) {
          if (steps.next().done) { done = true; break; }
          if (pause()) return;
        }
        if (whole!.size > 0) whole!.collapse();
      } catch (err) {
        // A landing that throws leaves the map as it found it, its earlier slices included.
        done = true;
        whole!.rollback();
        throw err;
      } finally {
        if (done) { if (enforced === undefined) delete state.ignoreChunkLoad; else state.ignoreChunkLoad = enforced; }
      }
    });
    return done;
  };
  return {
    get done() { return done; },
    get share() { return done ? 1 : progress.share; },
    advance,
    result: () => { advance(() => false); return { ...did }; },
  };
}

/** The landing's steps: each group, then the closing check; `did` counts as they go. */
function* landSteps(ex: CommandExecutor, state: GridState, plan: RelocationPlan, did: RelocationResult, progress: StepShare): Generator<void, void, void> {
  const landing: Landing = { state, ex, landmarks: landmarkRects(state), holds: holdsAgainstNow(state, ex.getRegistry()) };
  const groups = new Map<number, PlacedObject[]>();
  for (const m of plan.moves) {
    if (m.proposal.kind === 'no-place') { if (!state.objects.has(m.id)) did.removed++; continue; }
    const members = groups.get(m.group);
    if (members) members.push(clonePlacedObject(m.proposal.to));
    else groups.set(m.group, [clonePlacedObject(m.proposal.to)]);
  }
  let landedGroups = 0;
  for (const members of groups.values()) {
    const off = members.filter((o) => !state.objects.has(o.id)).length;
    if (landAll(landing, members, viewWithout(state, members))) did.moved += members.length;
    else did.removed += off;
    reach(progress, LANDING_SHARE * (++landedGroups / groups.size));
    yield;
  }
  did.unplanned = yield* takeIllegal(ex, state, plan.moves.flatMap((m) => {
    const at = state.objects.get(m.id);
    return [...(at ? [objectRect(at)] : []), ...(m.proposal.kind === 'no-place' ? [] : [objectRect(m.proposal.to)])];
  }), progress);
  reach(progress, 1);
}

/**
 * The closing check of every landing: what still stands against the rules (`standingViolations`)
 * within reach of the plan's spots, where they were and where they land (`idsNear`), comes off the
 * map through `ex`, round after round, each round reading around what the last one took. Each takes
 * at least one object or ends, so it stops within the map's object count. How many it took. A round
 * reads the objects a few at a time, each judged alone on the map as the round found it, and
 * yields between.
 */
function* takeIllegal(ex: CommandExecutor, state: GridState, spots: readonly Rect[], progress: StepShare): Generator<void, number, void> {
  const rules = ex.getRegistry();
  let taken = 0;
  let around = spots;
  for (;;) {
    const ids = idsNear(state, around);
    const bad: string[] = [];
    for (let at = 0; at < ids.length; at += CLOSING_READ) {
      bad.push(...standingViolations(state, rules, ids.slice(at, at + CLOSING_READ)).keys());
      reach(progress, LANDING_SHARE + (1 - LANDING_SHARE) * Math.min(1, (at + CLOSING_READ) / ids.length));
      yield;
    }
    around = bad.map((id) => objectRect(state.objects.get(id)!));
    const took = bad.filter((id) => ex.execute(removeObjectCommand({ id })).success).length;
    taken += took;
    if (took === 0) return taken;
  }
}

/** The whole-cell shifts within `radius` of `shift`, nearest it first; a tie goes to the shorter
 *  move, then to reading order, so every run tries them in the same order. */
function shiftsNear(shift: MacroCoord, radius: number): MacroCoord[] {
  const out: { x: number; y: number; off: number; len: number }[] = [];
  for (let y = Math.floor(shift.y - radius); y <= Math.ceil(shift.y + radius); y++) {
    for (let x = Math.floor(shift.x - radius); x <= Math.ceil(shift.x + radius); x++) {
      const off = Math.hypot(x - shift.x, y - shift.y);
      if (off <= radius) out.push({ x, y, off, len: Math.hypot(x, y) });
    }
  }
  out.sort((a, b) => a.off - b.off || a.len - b.len || a.y - b.y || a.x - b.x);
  return out.map(({ x, y }) => ({ x, y }));
}

/** Whether two footprints touch, edge or corner, or overlap: the 8-neighbour contact of patterns. */
function touching(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/** A pattern: the objects that move as one, with the taken ones among them. */
interface Pattern { members: PlacedObject[]; taken: PlacedObject[] }

/**
 * `taken`'s patterns on `state` (which does not hold them): for each item a taken object is, the
 * objects of that item, taken or standing unlocked on the map, joined by touching footprints; a
 * component holding a taken object is a pattern, so a frame of one paving moves as one while
 * neighbours of other items stay. Patterns come in the order of their first taken object, and each
 * lists its solids before its coatings, so a coating lands after whatever stands on it.
 */
function* patternsOf(state: GridState, taken: readonly PlacedObject[]): Generator<void, Pattern[], void> {
  const isTaken = new Set(taken.map((o) => o.id));
  // The taken objects of each item, in taken order: what a member's item is searched among.
  const takenOf = new Map<string, PlacedObject[]>();
  for (const t of taken) {
    const of = takenOf.get(t.catalogId);
    if (of) of.push(t); else takenOf.set(t.catalogId, [t]);
  }
  const index = getObjectIndex(state);
  const seen = new Set<string>();
  const patterns: { first: number; members: PlacedObject[] }[] = [];
  for (const [first, start] of taken.entries()) {
    if (seen.has(start.id)) continue;
    const members: PlacedObject[] = [];
    const queue = [start];
    seen.add(start.id);
    while (queue.length > 0) {
      const o = queue.pop()!;
      members.push(o);
      const r = objectRect(o);
      const near = [
        ...takenOf.get(start.catalogId)!,
        ...entriesNear(index, { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 })
          .map((e) => e.obj).filter((n) => n.catalogId === start.catalogId && !n.locked),
      ];
      for (const n of near) {
        if (seen.has(n.id) || !touching(r, objectRect(n))) continue;
        seen.add(n.id);
        queue.push(n);
      }
      yield;
    }
    patterns.push({ first, members });
  }
  const coating = (o: PlacedObject): boolean => {
    const item = getCatalogItem(o.catalogId);
    return !!item && isCoating(item);
  };
  const order = (list: PlacedObject[]) => [...list.filter((o) => !coating(o)), ...list.filter(coating)];
  return patterns.sort((a, b) => a.first - b.first).map(({ members }) => {
    const ordered = order(members);
    return { members: ordered, taken: ordered.filter((o) => isTaken.has(o.id)) };
  });
}
