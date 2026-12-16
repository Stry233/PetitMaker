/**
 * The stroke runners every write tool runs under: one call is one silent stroke group and one undo
 * step. Silencing keeps the error toast off agent edits, whose refusals go back to the model.
 * Pre-command rejections skip their command; post-stroke violations roll commands back until the
 * map is legal and report what was retained. Model-facing text is English with the rule's hint.
 */
import { sameTerrain } from '../../core/model/grid-model';
import type { Command, MacroCoord, PlacedObject, ValidationError } from '../../core/model/types';
import type { CommandExecutor, Stroke } from '../../core/commands/command-executor';
import type { HistoryEntry } from '../../core/commands/command-apply';
import { getPlacedObjectSize } from '../../state/objects/object-geometry';
import { footprintCells } from '../../core/grid/footprint';
import { cellsBounds, regionBounds, cellKey } from '../../core/grid/rect';
import { ProvSource, type SourceContext } from '../../core/provenance/types';
import type { CellSet } from '../../core/grid/grids';
import type { ToolResultDetail } from '../core/types';
import { regionTokens } from './reading/serialize';
import { objectCellsOver, terrainUnder } from './cells';
import type { AgentToolDeps } from './deps';
import { unionBox, type CellBox } from './geometry';
import { allRejectedOutcome, BANNERS, capLines, dedupe, formatErrors, revertedOutcome } from './feedback';
import type { ToolOutcome } from './spec';

/**
 * The refusals as rule keys and params for the panel's detail well (`ToolResultDetail.violations`),
 * beside the model's English. Deduped by key and params, and capped because details are persisted.
 */
const VIOLATION_MAX = 4;

/** The carrier as a spreadable, so a caller never writes `violations: undefined` into a detail that
 *  travels into storage. */
function withViolations(
  list: NonNullable<ToolResultDetail['violations']> | undefined,
): { violations?: NonNullable<ToolResultDetail['violations']> } {
  return list ? { violations: list } : {};
}

function detailViolations(errors: ValidationError[]): NonNullable<ToolResultDetail['violations']> | undefined {
  const out: NonNullable<ToolResultDetail['violations']> = [];
  const seen = new Set<string>();
  for (const e of errors) {
    const key = `${e.message}|${JSON.stringify(e.messageParams ?? {})}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ruleId: e.ruleId,
      message: e.message,
      ...(e.messageParams ? { params: e.messageParams } : {}),
    });
    if (out.length === VIOLATION_MAX) break;
  }
  return out.length > 0 ? out : undefined;
}

/* ── stroke runner: One stroke group per write tool call ─────────────── */

const SNAPSHOT_MAX = 24;

/** Token snapshot of the object cells over the edited terrain, appended to write results so the
 *  model sees the actual outcome without a follow-up inspect_region call. */
function bboxSnapshot(deps: AgentToolDeps, terrain: readonly MacroCoord[]): string {
  const over = objectCellsOver(terrain);
  if (!over) return '';
  // pad 1 so containment/support context around the edit is visible
  const x1 = over.x1 - 1, y1 = over.y1 - 1, x2 = over.x2 + 1, y2 = over.y2 + 1;
  if (x2 - x1 + 1 > SNAPSHOT_MAX || y2 - y1 + 1 > SNAPSHOT_MAX) return '';
  return `\nResult (current state of the edited area):\n${regionTokens(deps.getState(), { x1, y1, x2, y2 })}`;
}

/**
 * Where a history entry changed the map: the terrain cells it snapshotted and the footprint, not the
 * anchor, of every object it put on or took off, so a building straddling the boundary counts as
 * outside. Read from the entry's snapshots because a collapsed group keeps only its last command.
 * Footprints are covered cells (floor/ceil-expanded): a half-anchored bridge or ramp lands on no
 * integer anchor the region guard's membership set holds.
 */
function entryCells(entry: Pick<HistoryEntry, 'before' | 'objectOps'>): { ground: MacroCoord[]; objects: MacroCoord[] } {
  return { ground: entry.before.map((s) => s.coord), objects: [...entry.objectOps?.added ?? [], ...entry.objectOps?.removed ?? []].flatMap(coveredCells) };
}

/** The cells `o` covers, as the region rule counts them. */
function coveredCells(o: PlacedObject): MacroCoord[] {
  const size = getPlacedObjectSize(o);
  return footprintCells(o.position.x, o.position.y, size.w, size.h);
}

export type RegionGuard = { has(c: MacroCoord): boolean; hasGround(c: MacroCoord): boolean; bounds: string };

/**
 * The region the agent is confined to, as a membership test plus the bounds to quote back, or null
 * when the user has painted nothing and the whole map is fair game. The region is object cells; its
 * ground is the terrain those cells rest on, so terrain painted under the region's cells is inside it.
 */
export function regionGuard(deps: AgentToolDeps): RegionGuard | null {
  const region = deps.getRegion();
  const b = regionBounds(region);
  if (!b) return null;
  const inside = new Set(region.map((c) => cellKey(c.x, c.y)));
  const ground = new Set(terrainUnder(region, deps.getState()).map((c) => cellKey(c.x, c.y)));
  return {
    has: (c) => inside.has(cellKey(c.x, c.y)),
    hasGround: (c) => ground.has(cellKey(c.x, c.y)),
    bounds: `${b.count} cells within (${b.x1},${b.y1})-(${b.x2},${b.y2})`,
  };
}

/**
 * The region rule: the first place any of `entries` touches outside the region, in words, or null. Both
 * stroke runners pass the history the stroke left, whose commands are as applied, since bridge and
 * ramp traits snap position as the command resolves.
 */
function firstStray(guard: RegionGuard, entries: readonly HistoryEntry[]): string | null {
  for (const entry of entries) {
    const { ground, objects } = entryCells(entry);
    const out = objects.find((c) => !guard.has(c));
    if (out) return `(${out.x},${out.y})`;
    const off = ground.find((c) => !guard.hasGround(c));
    if (!off) continue;
    // Named by the cells resting on that ground, all of which lie outside the region.
    const over = objectCellsOver([off])!;
    return `the ground between cells (${over.x1},${over.y1})-(${over.x2},${over.y2})`;
  }
  return null;
}

/** The first cell any of `objects` would cover outside the region, in words, or null: the region
 *  rule asked before the objects are placed. */
export function strayObject(guard: RegionGuard, objects: readonly PlacedObject[]): string | null {
  for (const o of objects) {
    const out = coveredCells(o).find((c) => !guard.has(c));
    if (out) return `(${out.x},${out.y})`;
  }
  return null;
}

/** Where a stray reached, against the region it left: the one wording of the region rule. */
export const strayWords = (at: string, guard: RegionGuard): string => `${at}, outside the region the user selected (${guard.bounds})`;

/** The terrain cells whose terrain differs across `entries`, read from the snapshots, which a
 *  collapsed group retains in full. */
function changedGround(entries: readonly HistoryEntry[]): MacroCoord[] {
  const cells = new Map<string, MacroCoord>();
  for (const entry of entries) {
    const before = new Map(entry.before.map((s) => [cellKey(s.coord.x, s.coord.y), s.cell.terrain]));
    for (const s of entry.after) {
      const key = cellKey(s.coord.x, s.coord.y);
      if (!sameTerrain(before.get(key), s.cell.terrain, { patchOnly: 'exact' })) cells.set(key, s.coord);
    }
  }
  return [...cells.values()];
}

/** What `entries` changed, as a detail's counts: the cells whose terrain differs across them and the
 *  objects put on or taken off. */
function entriesTally(entries: readonly HistoryEntry[], ground = changedGround(entries)): Pick<ToolResultDetail, 'cells' | 'objects'> {
  const objects = new Set<string>();
  for (const entry of entries) {
    for (const obj of entry.objectOps?.added ?? []) objects.add(obj.id);
    for (const obj of entry.objectOps?.removed ?? []) objects.add(obj.id);
  }
  return { ...(ground.length > 0 ? { cells: ground.length } : {}), ...(objects.size > 0 ? { objects: objects.size } : {}) };
}

/** The cells `entries` changed, as their box: the cells over the terrain that differs across them and
 *  the cells of every object they put on or took off. */
function changedBox(entries: readonly HistoryEntry[]): CellBox | undefined {
  const over = objectCellsOver(changedGround(entries));
  const objects = cellsBounds(entries.flatMap((entry) => entryCells(entry).objects));
  return unionBox([
    over ? { origin: { x: over.x1, y: over.y1 }, width: over.x2 - over.x1 + 1, height: over.y2 - over.y1 + 1 } : undefined,
    objects ? { origin: { x: objects.x, y: objects.y }, width: objects.w, height: objects.h } : undefined,
  ]);
}

/**
 * What a call did to the map's history, read around it: `before` is the history as the call found
 * it. Entries are compared by identity, so an undo's pops, a redo's returns and a collapsed group
 * all read as they stand. Nothing for a call that left the history alone, unless `always`.
 */
export function historyChange(
  exec: Pick<CommandExecutor, 'getUndoEntries' | 'sourceOf'>, before: readonly HistoryEntry[], always: boolean,
): Pick<ToolResultDetail, 'history' | 'changed'> {
  const after = exec.getUndoEntries();
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  // Only the assistant's entries are what the call changed: the user may edit while a call waits.
  const mine = ownStep({});
  const left = after.slice(from).filter((entry) => mine(exec.sourceOf(entry)));
  if (!always && from === before.length && left.length === 0) return {};
  const changed = changedBox(left);
  return { history: { from, to: after.length }, ...(changed ? { changed } : {}) };
}

function postStrokeDetail(stroke: Stroke, violations: ValidationError[]): ToolResultDetail {
  const entries = stroke.entries();
  return {
    reverted: true,
    ...(entries.length > 0 ? { partialRevert: true } : {}),
    ...entriesTally(entries),
    ...withViolations(detailViolations(violations)),
  };
}

/** What a stray earns. One rule, so one wording, whichever runner or tool caught it. */
export function outOfRegionResult(at: string, guard: RegionGuard): ToolOutcome {
  return {
    isError: true,
    detail: { regionBlocked: true },
    content: `${BANNERS.outOfRegion} this edit reached ${strayWords(at, guard)}. Nothing was applied. Every cell you write, and every object you place or `
      + `remove, must lie inside that region — an object counts by its whole footprint, not its corner. `
      + `Re-plan within it, or ask the user to change the selection.`,
  };
}

/** The tool every stroke of the assistant's is recorded under. */
const AGENT = 'agent';

/** The author both stroke runners name: a model wrote this content, accepted by the user or not. */
function agentSource(deps: AgentToolDeps): SourceContext {
  const src = deps.getProvenanceSource?.() ?? {};
  return { source: src.userApproved ? ProvSource.AiAccepted : ProvSource.AiWrite, tool: AGENT, ai: src, ...(deps.work ? { work: deps.work } : {}) };
}

/**
 * Whether a history step recorded under a source is the assistant's own, and, where `deps` names a
 * piece of work (a script), that work's own. The one test of whose step it is: a step is never
 * the assistant's for standing where its work stands or for arriving while it worked.
 */
export function ownStep(deps: Pick<AgentToolDeps, 'work'>): (source: SourceContext | undefined) => boolean {
  const work = deps.work;
  return (source) => source?.tool === AGENT && (work === undefined || source.work === work);
}

/** Whose step a take-back may cross; `beside` tells a step beside the map (a selection) from a map entry. */
export type OwnStep = (source: SourceContext | undefined, beside: boolean) => boolean;

type History = Pick<CommandExecutor,
  'historyDepth' | 'ownOnTop' | 'undoEdit' | 'redoEdit' | 'discardEdit' | 'getUndoEntries' | 'getRedoEntries' | 'takeOf' | 'sourceOf' | 'heldOpen'>;

/**
 * The map entries one job's own undo took back, each with the take-back that removed it (`CommandExecutor.takeOf`): the
 * only steps that job's redo may bring back. An entry the user undid, or redid and undid again since, reads another
 * take-back and is theirs.
 */
export type TakenBack = Map<HistoryEntry, number>;

/** Files what the redo history gained since it held `had` entries as taken back by this job. */
function fileTaken(exec: History, had: number, taken: TakenBack | undefined): void {
  if (!taken) return;
  for (const entry of exec.getRedoEntries().slice(had)) taken.set(entry, exec.takeOf(entry)!);
}

/**
 * Takes the newest map entry back when it is `own`, with the steps beside the map above it. Every take-back of the
 * assistant's goes through here, so nothing is taken back for standing above a depth or for arriving while a call waited.
 * `forGood` forgets the entry, so no redo by hand repeats it; otherwise it is filed in `taken`, which is what the job's
 * redo may bring back. `held`, `foreign` and `stuck` leave everything as it was: a stroke of someone else's is open over
 * the history; the newest step, or one the undo would also take to keep the map legal, is not `own`; or there was
 * nothing to take.
 */
export function takeBackOne(exec: History, own: OwnStep, forGood = false, taken?: TakenBack): 'taken' | 'held' | 'foreign' | 'stuck' {
  const depth = exec.historyDepth();
  if (depth === 0) return 'stuck';
  if (exec.heldOpen()) return 'held';
  const reach = exec.ownOnTop(own);
  if (reach === 0) return 'foreign';
  if (forGood) return exec.discardEdit() ? 'taken' : 'stuck';
  const had = exec.getRedoEntries().length;
  if (!exec.undoEdit()) return 'stuck';
  if (depth - exec.historyDepth() > reach) { exec.redoEdit(); return 'foreign'; }
  fileTaken(exec, had, taken);
  return 'taken';
}

/**
 * Redoes one step when everything it brings back is `own` and was taken back by this job's own undo (`taken`): a step the
 * user undid stays undone, and so does everything beneath it. Whether one came back.
 */
export function bringBackOne(exec: History, own: OwnStep, taken: TakenBack | undefined): boolean {
  const depth = exec.historyDepth();
  const waiting = exec.getRedoEntries();
  const next = waiting[waiting.length - 1];
  if (!next || !taken || taken.get(next) !== exec.takeOf(next) || exec.heldOpen() || !exec.redoEdit()) return false;
  const came = exec.getUndoEntries().slice(depth);
  if (exec.ownOnTop(own) >= came.length && came.every((entry) => taken.get(entry) === exec.takeOf(entry))) {
    for (const entry of came) taken.delete(entry);
    return true;
  }
  // The undo that puts them back is a new take-back: the entries that were this job's to bring back stay so.
  const mine = came.filter((entry) => taken.get(entry) === exec.takeOf(entry));
  exec.undoEdit();
  for (const entry of mine) taken.set(entry, exec.takeOf(entry)!);
  return false;
}

/** The entries `own` recorded that the history holds now and `before` did not: what one call left, whatever else arrived while it waited. */
export function leftSince(exec: History, before: readonly HistoryEntry[], own: OwnStep): HistoryEntry[] {
  const had = new Set(before);
  return exec.getUndoEntries().filter((entry) => !had.has(entry) && own(exec.sourceOf(entry), false));
}

/**
 * Takes `entries` back for good, newest first, each only while it is the newest step of the history: it stops at a step
 * of anyone else's. How many of them still stand.
 */
export function takeBackEntries(exec: History, entries: readonly HistoryEntry[], own: OwnStep): number {
  const left = [...entries];
  while (left.length > 0) {
    const stack = exec.getUndoEntries();
    if (stack[stack.length - 1] !== left[left.length - 1] || takeBackOne(exec, own, true) !== 'taken') break;
    left.pop();
  }
  return left.length;
}

/**
 * Closes a stroke for either runner: any applied command (snapped crossings and follow-up trims
 * included) outside the region rolls the whole call back as a refusal; otherwise the stroke commits.
 */
function closeStroke(
  tx: Stroke, guard: RegionGuard | null, reconcile: boolean | undefined,
): { refusal: ToolOutcome } | { violations: ValidationError[] } {
  const stray = guard ? firstStray(guard, tx.entries()) : null;
  if (stray) {
    // Nothing half-applies: an undo has to restore what the user was looking at.
    tx.rollback();
    return { refusal: outOfRegionResult(stray, guard!) };
  }
  return { violations: tx.commit({ reconcile }) };
}

/** A write waits this long, in steps, for a stroke of someone else's to close, and a job's writes stop waiting once this many in a row were refused. */
const HELD_STEPS = 40;
const HELD_STEP_MS = 50;
const HELD_PATIENCE = 3;
/** What the assistant owes back waits this long, in steps, for that stroke: as long as a script may hang. */
const OWED_STEPS = 2400;

const timer = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Waits, where the user's gesture or a generation run holds a stroke open, for it to close: up to the bound, cut short by
 * Stop, and not at all once the job has been refused `HELD_PATIENCE` writes in a row. Whether the map is free to write now.
 * Nothing of the assistant's is recorded or taken back while one is open, so the user's stroke commits, cancels and
 * undoes as if the assistant were not there. `owed` is the wait of a take-back the assistant owes (a failed script's
 * writes): a held button is no reason for them to stay, so it waits out the press, cut only by Stop and its own bound.
 */
export async function freeToWrite(deps: AgentToolDeps, owed = false): Promise<boolean> {
  const exec = deps.getExecutor();
  if (!exec.heldOpen()) return true;
  if (!owed && (deps.script?.heldOff ?? 0) >= HELD_PATIENCE) return false;
  const pause = deps.pause ?? timer;
  for (let step = 0; step < (owed ? OWED_STEPS : HELD_STEPS) && exec.heldOpen() && !deps.stopped?.(); step++) await pause(HELD_STEP_MS);
  return !exec.heldOpen();
}

/** What a call earns that found a stroke of someone else's still open. Counted per job, so a job is told to stop trying. */
export function heldResult(deps: AgentToolDeps): ToolOutcome {
  const refused = deps.script ? ++deps.script.heldOff : 1;
  return {
    isError: true,
    content: refused < HELD_PATIENCE
      ? 'The user is editing the map just now, so this edit was not made and nothing changed. Make the same call again.'
      : `The user is still editing the map: ${refused} edits in a row were not made, and nothing changed. `
        + 'Stop editing, say what is left to do, and let the user tell you when to go on.',
  };
}

/** The job's count of writes refused in a row ends with a write that was let in. */
function letIn(deps: AgentToolDeps): void {
  if (deps.script) deps.script.heldOff = 0;
}

interface StrokeOptions {
  /** Pure edge-cut strokes skip the reconcile pass: a silhouette-only cut cannot invalidate another cut. */
  reconcile?: boolean;
}

export function runStroke(
  deps: AgentToolDeps,
  commands: Command[],
  okMessage: (ok: number) => string,
  opts: StrokeOptions & {
    snapshot?: CellSet;
    /** Runs inside the silent stroke after the commands (an auto edge-cut), so its trims share the undo step. */
    afterApply?: (exec: CommandExecutor) => void;
  } = {},
): ToolOutcome {
  const { snapshot, afterApply } = opts;
  const exec = deps.getExecutor();
  if (exec.heldOpen()) return heldResult(deps);
  letIn(deps);
  let ok = 0; const failures: string[] = [];
  // The refusals as rules, beside the model's English (see `detailViolations`).
  const rejected: ValidationError[] = [];
  const guard = regionGuard(deps);
  // Crashes restore the whole call, including commands that have already applied.
  const stroke = exec.transaction({ source: agentSource(deps) }, (tx): { refusal: ToolOutcome } | { tx: Stroke; violations: ValidationError[]; tally: Pick<ToolResultDetail, 'cells' | 'objects'> } => {
    exec.transaction({ silent: true }, () => {
      for (const cmd of commands) {
        const depth = tx.size;
        const r = exec.execute(cmd);
        if (!r.success) { failures.push(formatErrors(r.errors)); rejected.push(...r.errors); continue; }
        ok++;
        // A stray stops the batch before the rest of it runs; closing the stroke refuses it.
        if (guard && firstStray(guard, tx.entries().slice(depth))) return;
      }
      if (ok > 0) afterApply?.(exec);
    });
    const tally = entriesTally(tx.entries());
    const closed = closeStroke(tx, guard, opts.reconcile);
    return 'refusal' in closed ? closed : { tx, violations: closed.violations, tally };
  });
  if ('refusal' in stroke) return stroke.refusal;
  const { tx, violations, tally: changed } = stroke;
  if (violations.length > 0) return revertedOutcome('the edit', violations, postStrokeDetail(tx, violations));
  if (ok === 0 && failures.length > 0) return allRejectedOutcome(failures, withViolations(detailViolations(rejected)));
  let msg = okMessage(ok);
  if (failures.length > 0) {
    msg += `\nPartially applied — ${failures.length} command(s) rejected:\n${capLines(dedupe(failures)).join('\n')}`;
  }
  if (snapshot) {
    msg += bboxSnapshot(deps, snapshot.cells);
    deps.onFlash?.([snapshot]);
  }
  const tally = { ...changed, ...withViolations(detailViolations(rejected)) };
  const detail: ToolResultDetail | undefined = Object.keys(tally).length > 0 ? tally : undefined;
  return { isError: failures.length > 0, content: msg, detail };
}

/** What `runStrokeBody` settles to: a finished refusal to return as is, or the body's result with
 *  the terrain cells the stroke changed. */
type StrokeBodyOutcome<T> = { refusal: ToolOutcome } | { result: T; detail?: ToolResultDetail; ground: MacroCoord[] };

/**
 * The callback variant of runStroke, for a stroke body that issues its own commands (a per-cell loop
 * or a populator call). Same stroke group, author and region check, read off the stroke once the
 * body settles. A stray or a post-stroke revert comes back as the refusal, the revert worded with
 * `label`. The body never waits: the stroke names the assistant as author of every command issued
 * while it is open, so nothing else may run before it closes. Where a stroke of someone else's is
 * open, the body waits for it to close first (`freeToWrite`) and is refused if it does not.
 */
export function runStrokeBody<T>(
  deps: AgentToolDeps,
  label: string,
  body: () => T,
  opts: StrokeOptions = {},
): Promise<StrokeBodyOutcome<T>> {
  const exec = deps.getExecutor();
  const guard = regionGuard(deps);
  // Same guarantee as runStroke: a crash never leaves half-applied, unvalidated edits.
  const record = (): StrokeBodyOutcome<T> => exec.transaction({ source: agentSource(deps) }, (tx): StrokeBodyOutcome<T> => {
    const result = exec.transaction({ silent: true }, () => body());
    if (result instanceof Promise) throw new Error('a stroke body cannot wait: its stroke closes when it returns');
    const ground = changedGround(tx.entries());
    const tally = entriesTally(tx.entries(), ground);
    const closed = closeStroke(tx, guard, opts.reconcile);
    if ('refusal' in closed) return closed;
    if (closed.violations.length > 0) {
      return { refusal: revertedOutcome(label, closed.violations, postStrokeDetail(tx, closed.violations)) };
    }
    return { result, ground, ...(Object.keys(tally).length > 0 ? { detail: tally } : {}) };
  });
  const run = (): StrokeBodyOutcome<T> => {
    if (exec.heldOpen()) return { refusal: heldResult(deps) };
    letIn(deps);
    return record();
  };
  if (exec.heldOpen()) return freeToWrite(deps).then(run);
  try { return Promise.resolve(run()); } catch (err) { return Promise.reject(err instanceof Error ? err : new Error(String(err))); }
}
