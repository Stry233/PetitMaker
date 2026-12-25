/**
 * The one gate every map load passes when its compatibility report changes the visitor's map
 * (`state/session/compatibility.ts:CompatibilityReport`): the choice is asked over the map that is open,
 * which nothing touches until the visitor chooses. Repair automatically opens the decoded map and
 * lands the report's plan as one undo step; by hand opens it with the objects where the save had them
 * and lets the visitor move or delete each until none stands against the rules. Cancel, in the
 * choice or in the hand repair, leaves (or brings back) the map that was open, with its history,
 * cameras and autosave as they were.
 *
 * A plan is made, and lands, without holding the page (`tools/repair/plan-aside.ts`): one that its
 * first slice does not end is made in a worker while the session says so (`planning`, `resting`),
 * and whatever ends the session stops the making. A landing its first slice does not end goes on in
 * slices between frames while the session says so (`landing`): the map takes no other edit until it
 * ends, and whatever ends the session first lands the rest at once.
 */
import { bumpObjectsVersion, cloneGridState, clonePlacedObject, mapVersionKey } from '../../core/model/grid-model';
import { objectRect } from '../../state/objects/object-geometry';
import { onMapEdited } from '../../core/commands/map-edits';
import type { GridState, PlacedObject } from '../../core/model/types';
import type { GridCellRef } from '../../core/grid/grids';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';
import { persistedCamera } from '../../io/save/sections/camera';
import { createDefaultRegistry } from '../../rules';
import { changesMap, handRepairHelps, type CompatibilityReport } from '../../state/session/compatibility';
import { isLegalMap, unresolved } from '../../rules/legality';
import { repairRules } from '../../rules/repair-rules';
import { applyRelocation, landAside, planAside, planJob, planJobOf, relocationLanding, type PlanJob, type RelocationResult } from '../../tools/repair';
import type { LoadedOriginal, PlanLandingUnderWay, PlanMaking, RepairSession } from '../../state/slices/repair-session';
import { batchStore, useEditorStore } from '../../state/store';
import { isAbortError } from '../../platform/async/abort';
import { afterPaint, coalesceToFrame } from '../../platform/async/after-paint';
import { SUPPORTS_JSON_FILES } from '../../platform/build/edition';
import { host } from '../host/host';
import { onActiveViewChange } from '../../view/active-view';
import { forgetGenerationScope } from '../operations/generate';
import { downloadOriginal } from '../export/json-export';
import { autosave } from '../live/autosave';
import { installLoadedMap, parkLiveEditor, restoreParkedMap } from '../live/context';
import { letGoOfUnopenedMap, returnToLeftMap, whenMapTaken } from '../live/leave-map';

const NONE: ReadonlySet<string> = new Set();

/** The report's object ids, in report order. */
const reportIds = (report: CompatibilityReport): string[] => report.objects.map((o) => o.object.id);

/** Cells of air the repair's pictures keep around what they show. */
const PREVIEW_MARGIN = 8;

/** The repair's two pictures of `state`: as the plan lands it (`auto`), and as a hand repair opens
 *  it, with the objects where the save had them (`hand`), both framed on the landmarks, objects and
 *  terrain involved (`fit`, cells, `x1` and `y1` exclusive). Each picture's flagged objects are what
 *  the live map would flag (`flaggedObjects`): in `handFlagged`, those a hand repair starts with; in
 *  `autoFlagged`, the objects the plan removes, where the save had them, and any it lands that would
 *  still stand against the rules. `ground` is the terrain cells whose own terrain the repair changes
 *  and the cells of the road tiles whose cut it fitted.
 *  Detached copies that share `state`'s notes; `state` is not changed. */
interface RepairPreviews {
  auto: GridState;
  hand: GridState;
  autoFlagged: PlacedObject[];
  handFlagged: PlacedObject[];
  ground: GridCellRef[];
  fit: { x0: number; y0: number; x1: number; y1: number };
}

/** The objects among `ids` that `state` holds against the rules (`rules/legality.ts:unresolved`),
 *  which a hand repair flags and leaves to take presses: the one reading of what is drawn flagged,
 *  on the live map and in the repair's pictures alike. */
function flaggedObjects(state: GridState, ids: Iterable<string>): PlacedObject[] {
  return unresolved(state, createDefaultRegistry(), ids).map((id) => state.objects.get(id)!);
}

/** The objects a hand repair answers for on `state`: the report's, in report order, then every other
 *  unlocked object, since the repair ends only on a map the rules accept whole. */
function handIds(state: GridState, report: CompatibilityReport): string[] {
  const ids = reportIds(report);
  const inReport = new Set(ids);
  for (const o of state.objects.values()) if (!o.locked && !inReport.has(o.id)) ids.push(o.id);
  return ids;
}

/** Puts the report's objects back on `state` where the save had them, as a hand repair opens the
 *  map; one already on it stays. Returns those put back. */
function putBackSaved(state: GridState, report: CompatibilityReport): PlacedObject[] {
  const back = report.objects.map((o) => clonePlacedObject(o.object)).filter((o) => !state.objects.has(o.id));
  for (const o of back) state.objects.set(o.id, o);
  bumpObjectsVersion(state, { added: back });
  return back;
}

/** Reads `report.plan`, so the window asks for its pictures once the plan is made. */
export function repairPreviews(state: GridState, report: CompatibilityReport): RepairPreviews {
  const auto = cloneGridState(state), hand = cloneGridState(state);
  // Either choice opens the loaded map with its notes, so both pictures draw them.
  if (state.annotations) auto.annotations = hand.annotations = state.annotations;
  const landed = report.plan.moves.flatMap((m) => (m.proposal.kind === 'no-place' ? [] : [clonePlacedObject(m.proposal.to)]));
  for (const o of landed) auto.objects.set(o.id, o);
  bumpObjectsVersion(auto, { added: landed });
  putBackSaved(hand, report);
  const lost = new Set(report.plan.moves.filter((m) => m.proposal.kind === 'no-place').map((m) => m.id));
  const autoFlagged = [
    ...report.objects.filter((o) => lost.has(o.object.id)).map((o) => clonePlacedObject(o.object)),
    ...flaggedObjects(auto, landed.map((o) => o.id)),
  ];
  const handFlagged = flaggedObjects(hand, handIds(hand, report));
  const ground = [
    ...report.terrain.filter((t) => t.before !== null).map(({ x, y }): GridCellRef => ({ x, y, grid: TERRAIN_GRID })),
    ...report.cuts.map(({ x, y }): GridCellRef => ({ x, y, grid: PLACEMENT_GRID })),
  ];
  const rects = [
    ...report.landmarks.map((l) => ({ x: l.now.x, y: l.now.y, w: l.now.width, h: l.now.height })),
    ...[...report.objects.map((o) => o.object), ...landed].map((o) => objectRect(o)),
    ...ground.map(({ x, y }) => ({ x, y, w: 1, h: 1 })),
  ];
  const fit = {
    x0: Math.floor(Math.min(...rects.map((r) => r.x))) - PREVIEW_MARGIN,
    y0: Math.floor(Math.min(...rects.map((r) => r.y))) - PREVIEW_MARGIN,
    x1: Math.ceil(Math.max(...rects.map((r) => r.x + r.w))) + PREVIEW_MARGIN,
    y1: Math.ceil(Math.max(...rects.map((r) => r.y + r.h))) + PREVIEW_MARGIN,
  };
  return { auto, hand, autoFlagged, handFlagged, ground, fit };
}

/** Whether a load's report changes the visitor's map (`state/session/compatibility.ts:changesMap`).
 *  The repair is asked only then. */
export function asksRepair(report: CompatibilityReport | undefined): report is CompatibilityReport {
  return !!report && changesMap(report);
}


/** What waits on a hand repair: run once the repair is finished and the map is the tab's for good,
 *  and never where the repair is cancelled. */
let afterRepair: (() => void) | null = null;
/** A hand repair is opening its map, while its session still asks the choice. */
let openingByHand = false;

/** Holds `run` until the hand repair that is starting or under way is finished; false, with nothing
 *  held, where none is. What came with a map (the conversation its file carried) is taken in this
 *  way, so that a cancelled repair leaves everything beside the map that was open as it was. A map
 *  the automatic repair opens is the tab's as it opens, though its session still asks while the plan
 *  lands: it has no way back, and nothing is held for it. */
export function onceRepaired(run: () => void): boolean {
  if (!openingByHand && useEditorStore.getState().repairSession?.phase !== 'hand') return false;
  afterRepair = run;
  return true;
}

/**
 * Opens a decoded map, `pending`, through `install`: at once when its report changes nothing of the
 * visitor's, else after the visitor's choice, asked over the open map, which stays untouched until
 * then. `install` opens `pending` with whatever travels with it and reports the import; `original` is
 * the map as the load brought it, which Export first downloads while the choice is asked.
 */
export function openThroughRepair(report: CompatibilityReport | undefined, pending: GridState, install: () => void, original: LoadedOriginal): void {
  // A repair still landing on the open map lands whole, and is saved, before another map takes its place.
  const waited = landRepairNow();
  if (waited) { void waited.then(() => openThroughRepair(report, pending, install, original)); return; }
  afterRepair = null;
  if (!asksRepair(report)) { install(); return; }
  // A repair asked over one still asked takes its place.
  stopMaking(useEditorStore.getState().repairSession);
  const job = planJobOf(report);
  const planning = job ? makeAside(job) : null;
  if (!useEditorStore.getState().gridState) {
    // No map is open to ask over: the map opens repaired, its plan made and landed as any other.
    const asked: ChooseSession = { phase: 'choose', report, pending, install, original };
    if (!planning) { void landAsked(asked); return; }
    install();
    // The map is open and takes no edit until its plan is made and has landed; whatever ends the
    // session first makes and lands the plan at once.
    let did: RelocationResult | null | undefined;
    const finish = (): RelocationResult => {
      planning.stop();
      if (did === undefined) did = applyPlan(report);
      return did ?? { moved: 0, removed: 0, unplanned: 0 };
    };
    const landed = planning.ended.then(() => {
      if (did === undefined) return landInstalled(asked);
      // Landed at once by whatever came first: the session it left standing ends here.
      const now = useEditorStore.getState().repairSession;
      if (now?.phase === 'choose' && now.report === report) endRepair();
      return did;
    });
    // Until the plan lands, how far it stands is how far its making does.
    useEditorStore.getState().setRepairSession({ ...asked, landing: { finish, landed, share: planning.share, planned: planning.ended } });
    return;
  }
  batchStore(() => {
    const store = useEditorStore.getState();
    store.setRepairSession({ phase: 'choose', report, pending, install, original, ...(planning ? { planning } : {}) });
    store.setModal('landmarkRepair', true);
  });
  if (!planning) return;
  void planning.ended.then(() => {
    const session = useEditorStore.getState().repairSession;
    if (session?.phase !== 'choose' || session.planning !== planning) return;
    const { planning: _ended, ...asked } = session;
    useEditorStore.getState().setRepairSession(asked);
  });
}

/** Has `job`'s plan made without holding the page: null where its first slice made it, else the
 *  making under way. A making that fails leaves the plan to whoever reads it next. */
function makeAside(job: PlanJob): PlanMaking | null {
  const controller = new AbortController();
  const wait = planAside(job, controller.signal);
  if (!wait) return null;
  return {
    stop: () => controller.abort(),
    share: () => job.share,
    ended: wait.catch((err: unknown) => { if (!isAbortError(err)) console.error('[repair] the plan was not made off the page thread', err); }),
  };
}

/** Stops whatever plan `session` is still having made, and lands at once what is left of a plan
 *  still landing on the map it opened, so the map is whole before anything else is done with it. */
function stopMaking(session: RepairSession | null): void {
  if (session?.phase === 'choose') {
    session.planning?.stop();
    session.landing?.finish();
  } else session?.resting?.stop();
}

/** The live map with `report`'s plan landed on it as one undo step. */
function applyPlan(report: CompatibilityReport): RelocationResult | null {
  const { gridState: state, commandExecutor: ex } = useEditorStore.getState();
  if (!state || !ex) return null;
  const result = applyRelocation(ex, state, report.plan);
  autosave.schedule(state);
  return result;
}

type ChooseSession = Extract<RepairSession, { phase: 'choose' }>;

/**
 * Lands `report`'s plan on the live map without holding the page: at once where the landing's first
 * slice ends it, else in slices between frames, the map taking no other edit meanwhile (`under`
 * says so in the session, and the executor answers that a stroke is held open). `under` is handed
 * the landing as it starts and told when it ended. `dropped` aborts once the map is given up, which
 * leaves the landing where it stands and answers null. Null too where no map is open.
 */
function landLive(
  plan: CompatibilityReport['plan'], under: { starts: (landing: PlanLandingUnderWay) => void; ended: () => void }, dropped?: AbortSignal,
): RelocationResult | null | Promise<RelocationResult | null> {
  const { gridState: state, commandExecutor: ex } = useEditorStore.getState();
  if (!state || !ex) return null;
  const landing = relocationLanding(ex, state, plan);
  const wait = landAside(landing, dropped);
  if (!wait) return landing.result();
  const release = ex.watchGesture(() => !landing.done && !dropped?.aborted);
  // Another tab asking for the map gets it whole: what is left lands before the tab's last save.
  const offTaken = whenMapTaken(() => { if (!dropped?.aborted) landing.result(); });
  const landed = wait.then(() => {
    release();
    offTaken();
    under.ended();
    return landing.done ? landing.result() : null;
  });
  under.starts({ finish: () => landing.result(), landed, share: () => landing.share });
  return landed;
}

/** Opens `asked`'s map and lands its plan as `landLive` does, the session standing with its window
 *  until the landing ends. The plan is made already. */
function landAsked(asked: ChooseSession): RelocationResult | null | Promise<RelocationResult | null> {
  // Installed while the session still asks, so autosave holds still from here to the end.
  asked.install();
  return landInstalled(asked);
}

/** Lands `asked`'s plan on its map, which is open, and ends the repair once it has landed. */
function landInstalled(asked: ChooseSession): RelocationResult | null | Promise<RelocationResult | null> {
  const state = useEditorStore.getState().gridState;
  const ends = (): void => {
    const now = useEditorStore.getState().repairSession;
    if (now?.phase === 'choose' && now.report === asked.report) endRepair();
    if (state && useEditorStore.getState().gridState === state) autosave.schedule(state);
  };
  const result = landLive(asked.report.plan, {
    starts: (landing) => useEditorStore.getState().setRepairSession({ ...asked, landing }),
    ended: ends,
  });
  if (!(result instanceof Promise)) ends();
  return result;
}

/** Which notice Export first reads before the download: the image's for a picture opened as it came. */
export function unrepairedFormat(session: RepairSession | null): 'json' | 'image' {
  return session?.phase === 'choose' && session.original.kind === 'file' ? session.original.format : 'json';
}

/** Whether Export first is offered while the choice is asked: an edition that reads no save files
 *  offers no save file to keep. */
export function canExportUnrepaired(session: RepairSession | null): boolean {
  return session?.phase === 'choose' && (unrepairedFormat(session) === 'image' || SUPPORTS_JSON_FILES);
}

interface UnrepairedExportHooks {
  /** The responsibility notice; resolves whether it was confirmed. */
  confirmNotice: () => Promise<boolean>;
}

/** Downloads the asked map as the load brought it, before any repair, once the notice was confirmed,
 *  and leaves the choice open: the open map, its history and its exported mark stay as they are.
 *  Whether a file was written; none is once the choice ended while the notice stood. */
export async function exportUnrepaired(hooks: UnrepairedExportHooks): Promise<boolean> {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'choose' || !canExportUnrepaired(session)) return false;
  if (!await hooks.confirmNotice()) return false;
  // The same choice still asked: its session is written again when its plan arrives.
  const now = useEditorStore.getState().repairSession;
  if (now?.phase !== 'choose' || now.report !== session.report || now.landing) return false;
  return downloadOriginal(session.original);
}

/** Opens the asked map and lands its plan as one undo step: what the choice's picture showed. A plan
 *  still being made, or still landing, is finished here, on the page's thread (`repairOncePlanned`
 *  holds the page for neither). */
export function repairAutomatically(): RelocationResult | null {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'choose') return null;
  if (session.landing) {
    const result = session.landing.finish();
    endRepair();
    // Saved as a landing that ends by itself saves it, so a map opened in its place next leaves it stored.
    const { gridState: state } = useEditorStore.getState();
    if (state) autosave.schedule(state);
    return result;
  }
  endRepair();
  session.install();
  return applyPlan(session.report);
}

/** Lands at once what is left of the automatic repair landing on the map, and ends the repair, so a
 *  player's press that reads the map whole or replaces it goes on over the whole map. A plan still
 *  being made off the page's thread is waited for, not made here: then the answer settles once it
 *  has landed, and null means the map is whole already. */
export function landRepairNow(): Promise<void> | null {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'choose' || !session.landing) return null;
  // The session's own wait on the making, registered first, starts the landing this then finishes.
  if (session.landing.planned) return session.landing.planned.then(async () => { await landRepairNow(); });
  repairAutomatically();
  return null;
}

/**
 * The automatic repair without holding the page: the asked map opens once its plan is made, at once
 * where it is, and the plan lands as `landLive` lands it, the session standing with its window
 * until then. A call while it lands joins it; null where the choice was answered or dropped first.
 */
export function repairOncePlanned(): RelocationResult | null | Promise<RelocationResult | null> {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'choose') return null;
  if (session.landing) return session.landing.landed;
  if (!session.planning) return landAsked(session);
  const { report } = session;
  return session.planning.ended.then(() => {
    const now = useEditorStore.getState().repairSession;
    if (now?.phase !== 'choose' || now.report !== report) return null;
    return now.landing ? now.landing.landed : landAsked(now);
  });
}

/**
 * Puts the report's objects back where the save had them and opens the map under the repair's rules
 * (`rules/repair-rules.ts`), at rest, where only those objects take presses. What the load changed
 * that leaves nothing to place is already made in the map it opens. False, with the choice left
 * open, when none is asked or the report holds nothing to place by hand (`handRepairHelps`).
 */
export function repairByHand(): boolean {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'choose' || session.landing || !handRepairHelps(session.report)) return false;
  // A hand repair reads no plan.
  session.planning?.stop();
  const cancelTo = parkLiveEditor(host.camera.get2d() ?? null, host.camera.get3d() ?? null);
  // Installed while the session still asks, so autosave holds still from here to the end.
  openingByHand = true;
  try { session.install(); } finally { openingByHand = false; }
  const state = useEditorStore.getState().gridState;
  if (!state) return false;
  const ids = new Set(reportIds(session.report));
  putBackSaved(state, session.report);
  state.unsettled = ids;
  batchStore(() => {
    const store = useEditorStore.getState();
    store.loadMap(state, repairRules(createDefaultRegistry(), () => state.unsettled ?? NONE));
    forgetGenerationScope(state);
    store.setRepairSession({ phase: 'hand', report: session.report, cancelTo, left: [...ids] });
    store.setEditMode({ mode: null });
    store.setModal('landmarkRepair', false);
  });
  refreshLeft();
  return true;
}

/** The plan for what a hand repair still has, on its map as it stands: the map, its version then
 *  and the job. Null where no hand repair is under way. */
function restPlan(): { state: GridState; version: string; job: PlanJob } | null {
  const { repairSession: session, gridState: state } = useEditorStore.getState();
  if (!session || session.phase !== 'hand' || !state) return null;
  const shifts = new Map(session.report.objects.map((o) => [o.object.id, o.shift]));
  const items = session.left.filter((id) => state.objects.has(id))
    .map((id) => ({ object: state.objects.get(id)!, shift: shifts.get(id) ?? { x: 0, y: 0 } }));
  return { state, version: mapVersionKey(state), job: planJob(state, createDefaultRegistry(), items) };
}

/**
 * Plans the objects a hand repair still has and lands them, as one undo step, with the automatic
 * repair's closing check (`applyRelocation`), without holding the page: at once where the plan's and
 * the landing's first slices end them and no stroke is held open on the map, else once the plan is
 * made off the page's thread and has landed in slices, the session saying so meanwhile (`resting`,
 * and `landing` while it lands). A press held on the map is waited out, and a map edited before the
 * landing starts is planned again as it then stands, so the plan that lands was made for the map it
 * lands on. A second call meanwhile joins the first; null where no hand repair is under way or it
 * ended before the plan landed.
 */
export function repairTheRest(): RelocationResult | null | Promise<RelocationResult | null> {
  const session = useEditorStore.getState().repairSession;
  if (session?.phase !== 'hand') return null;
  if (session.resting) return session.resting.landed;
  const first = restPlan();
  const ex = useEditorStore.getState().commandExecutor;
  if (!first || !ex) return null;
  const { report } = session;
  let stopped = false;
  let making = makeAside(first.job);
  let finish: (() => void) | null = null;
  // Cancel gives the hand repair's map up for the one that was open before it, where there is one.
  const dropped = new AbortController();
  const stop = (): void => {
    stopped = true;
    making?.stop();
    if (session.cancelTo) dropped.abort(); else finish?.();
  };
  // The hand repair this rest was asked of, while it still stands on its map.
  const standing = (state: GridState): Extract<RepairSession, { phase: 'hand' }> | null => {
    const { repairSession: now, gridState } = useEditorStore.getState();
    return !stopped && now?.phase === 'hand' && now.report === report && gridState === state ? now : null;
  };
  const rested = (): void => {
    const now = useEditorStore.getState().repairSession;
    if (now?.phase === 'hand' && now.report === report) {
      const { resting: _rested, landing: _landed, ...hand } = now;
      useEditorStore.getState().setRepairSession(hand);
    }
    refreshLeft();
  };
  const lands = (state: GridState, job: PlanJob): RelocationResult | null | Promise<RelocationResult | null> => landLive(job.plan(), {
    starts: (landing) => {
      finish = landing.finish;
      const now = standing(state);
      if (now) useEditorStore.getState().setRepairSession({ ...now, landing });
    },
    ended: () => { finish = null; },
  }, dropped.signal);
  if (!making && !ex.heldOpen()) {
    const result = lands(first.state, first.job);
    if (!(result instanceof Promise)) { refreshLeft(); return result; }
    const landed = result.then((did) => { rested(); return did; });
    markResting(report, { stop, landed });
    return landed;
  }
  const landed = (async (): Promise<RelocationResult | null> => {
    let at = first;
    for (;;) {
      await making?.ended;
      // A press held on the map ends before the landing starts: the landing is no part of its stroke.
      while (standing(at.state) && ex.heldOpen()) await afterPaint();
      if (!standing(at.state)) return null;
      if (mapVersionKey(at.state) === at.version) break;
      const next = restPlan();
      if (!next) return null;
      at = next;
      making = makeAside(next.job);
    }
    const did = await lands(at.state, at.job);
    if (standing(at.state)) rested();
    return did;
  })();
  markResting(report, { stop, landed });
  return landed;
}

/** Writes `resting` on the hand repair of `report`, as it stands now. */
function markResting(report: CompatibilityReport, resting: NonNullable<Extract<RepairSession, { phase: 'hand' }>['resting']>): void {
  const now = useEditorStore.getState().repairSession;
  if (now?.phase === 'hand' && now.report === report) useEditorStore.getState().setRepairSession({ ...now, resting });
}

/** Ends a hand repair once nothing stands against the rules (`isLegalMap`): the map reopens under
 *  its ordinary rules with a fresh history, as a map just opened. False while anything is left. */
export function finishRepair(): boolean {
  const { repairSession: session, gridState: state } = useEditorStore.getState();
  if (!session || session.phase !== 'hand' || session.resting || !state || session.left.length > 0) return false;
  if (!isLegalMap(state, createDefaultRegistry())) { refreshLeft(); return false; }
  delete state.unsettled;
  batchStore(() => {
    installLoadedMap(state, createDefaultRegistry());
    forgetGenerationScope(state);
    endRepair();
  });
  autosave.schedule(state);
  const run = afterRepair;
  afterRepair = null;
  run?.();
  return true;
}

/** Leaves the map that was open as it was: while the choice is asked nothing was opened, and a hand
 *  repair brings back the map that was open before it, with its own history and cameras. */
export function cancelRepair(): void {
  afterRepair = null;
  const session = useEditorStore.getState().repairSession;
  // The automatic repair, once its map is open and its plan is landing, has no way back but Undo.
  if (!session || (session.phase === 'choose' && session.landing)) return;
  if (session.phase === 'choose' || !session.cancelTo) {
    // Nothing was opened: a stored map held for the tab while the question stood is free again.
    letGoOfUnopenedMap();
    endRepair();
    return;
  }
  const { cancelTo } = session;
  const state = useEditorStore.getState().gridState;
  if (state) delete state.unsettled;
  batchStore(() => {
    restoreParkedMap(cancelTo);
    endRepair();
  });
  // The map that was open is the tab's again, as it was before the map under repair took its place.
  returnToLeftMap();
  host.camera.queue(persistedCamera(cancelTo.camera2d ?? undefined, cancelTo.camera3d ?? undefined) ?? null);
}

/** Ends a repair whose map gives way to another the caller opens at once: the choice closes with
 *  nothing opened, and a hand repair's map leaves the screen for the map that was open before it,
 *  which the tab is not taken back to. */
export function endRepairUnopened(): void {
  afterRepair = null;
  const session = useEditorStore.getState().repairSession;
  if (!session) return;
  if (session.phase !== 'hand' || !session.cancelTo) { endRepair(); return; }
  const { cancelTo } = session;
  const state = useEditorStore.getState().gridState;
  if (state) delete state.unsettled;
  batchStore(() => {
    restoreParkedMap(cancelTo);
    endRepair();
  });
}

function endRepair(): void {
  stopMaking(useEditorStore.getState().repairSession);
  batchStore(() => {
    const store = useEditorStore.getState();
    store.setRepairSession(null);
    store.setModal('landmarkRepair', false);
  });
}

/** Re-reads which objects still stand against the rules, the report's first and then any other the
 *  hand repair's moves left refused: only those take presses and are drawn flagged. */
function refreshLeft(): void {
  const { repairSession: session, gridState: state } = useEditorStore.getState();
  if (!session || session.phase !== 'hand' || !state) return;
  const flagged = flaggedObjects(state, handIds(state, session.report));
  const left = flagged.map((o) => o.id);
  state.unsettled = new Set(left);
  if (left.length !== session.left.length || left.some((id, i) => id !== session.left[i])) {
    useEditorStore.getState().setRepairSession({ ...session, left });
  }
  host.flagged.show(flagged.length > 0 ? flagged : null);
}

/** The session's objects left to repair, as `refreshLeft` last read them. */
function drawLeft(state: GridState, left: readonly string[]): void {
  host.flagged.show(left.length > 0 ? left.map((id) => state.objects.get(id)!) : null);
}

/** Keeps the hand repair's count and flags current for as long as the editor lives; returns the stop. */
export function installRepairWatch(): () => void {
  const store = useEditorStore;
  let shown: Extract<RepairSession, { phase: 'hand' }> | null = null;
  const coalesced = coalesceToFrame(refreshLeft);
  const sync = (): void => {
    const session = store.getState().repairSession;
    const hand = session?.phase === 'hand' ? session : null;
    if (hand === shown) return;
    if (!hand) host.flagged.show(null);
    else if (shown === null || hand.left !== shown.left) drawLeft(store.getState().gridState!, hand.left);
    shown = hand;
  };
  const takeDown = (): void => { if (shown) host.flagged.show(null); shown = null; };
  const offStore = store.subscribe(sync);
  const offView = onActiveViewChange(() => { const was = shown; shown = null; if (was) sync(); });
  // A landing's own edits are read once, when it has ended.
  const offEdits = onMapEdited(store.getState().eventBus, () => {
    const session = store.getState().repairSession;
    if (session?.phase === 'hand' && !session.landing) coalesced.run();
  });
  sync();
  return () => { offStore(); offView(); offEdits(); coalesced.cancel(); takeDown(); };
}
