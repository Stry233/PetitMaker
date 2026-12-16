/*
 * Everything a group edit needs that `tools/objects/group-actions` may not touch: `showToast`, the
 * active view's animation hooks, `host`, the store. The operations themselves (`rotateGroup`,
 * `flipGroup`, `deleteGroup`, and what a selection's verb acts on in `operations/selection-verbs.ts`)
 * stay silent about all of it and hand back a result or take a hook instead; this module plays that
 * hook and reports what happened.
 *
 * Each action acts on the live editor (`currentEditor()`, `editorEventBus()`), as every caller is the
 * one app shell, and does nothing before a map is loaded.
 */
import type { PlacedObject, Rotation } from '../../core/model/types';
import { getCell } from '../../core/model/grid-model';
import { narrowToCatalog, selectedObjectIds, withoutCatalog, type BlockRef } from '../../state/selection/selection';
import { flipPress, quartersBetween, type FlipStep } from '../../core/base/coords';
import type { Translate } from '../../i18n/keys';
import { useEditorStore } from '../../state/store';
import { layerNumbersDrawn } from '../../state/map/layer-utils';
import { getActiveView } from '../../view/active-view';
import { groupTurnMarks } from '../../view/shared/overlay/turn-marks';
import {
  flipGroup, peelTerrain, rotateObject,
  type DeleteGroupResult, type QuarterTurn, type RotateResult,
} from '../../tools/objects';
import { showToast } from '../../platform/channels/toast-bus';
import { groupDeleteNotices } from '../../i18n/terms/copy-notices';
import { reportRefusal } from '../../core/commands/refusal';
import { host } from '../host/host';
import { rotateSessionLandmark, type SessionLandmarkResult } from '../operations/planet-session';
import { turnsInSession } from '../../state/session/planet-canvas';
import { GROUP_ROTATION_CAUSE, deleteInSelection, turnSelection, type SelectionWorld } from '../operations/selection-verbs';
import { currentEditor, editorEventBus, editorPort } from '../live/context';
import { selectedGroup } from '../../state/selection/placed-groups';
import { flipSelectedGroup, takeBackSelectedGroup, turnSelectedGroup } from './blueprint';

/**
 * Turn one object to `angle`: validate, execute, play the spin on success, emit
 * `validation-failed` on refusal. The single call path behind every single-object rotate, and the
 * singular twin of `rotateGroupAction` below. Null before a map is loaded.
 */
function rotateObjectAction(
  obj: PlacedObject,
  turn: { angle: Rotation; spin: { from: number; to: number } },
): RotateResult | null {
  const ed = currentEditor();
  if (!ed) return null;
  const result = rotateObject(ed.executor, ed.state, obj, turn.angle, turn.spin);
  if (result.ok) host.feedback.spin(obj.id, result.spin!.from, result.spin!.to);
  else reportRefusal(editorEventBus(), result.refusal);
  return result;
}

/**
 * Turn the planet session's landmark `id` by `quarterTurns` signed quarters: the spin
 * `rotateObjectAction` plays on success, `validation-failed` on refusal. A landmark's art rests
 * upright in every footprint, so the spin winds in from the old facing and lands at rest.
 */
function rotateSessionLandmarkAction(id: string, quarterTurns: QuarterTurn | 2 = 1): SessionLandmarkResult {
  const result = rotateSessionLandmark(editorPort, quarterTurns, id);
  if (!result.cmd) return result;
  if (result.success) host.feedback.spin(result.cmd.object.id, -90 * quarterTurns, 0);
  else reportRefusal(editorEventBus(), { cmd: result.cmd, errors: result.errors });
  return result;
}

/** The removal poof, as `deleteGroup`'s `onWillRemove` hook. Bound once, inside `deleteSelection`
 *  below. */
function poofRemoved(obj: PlacedObject): void {
  host.feedback.poof(obj.id);
}

/**
 * Delete every member of `ids` that isn't locked: the single call path behind every "delete this
 * selection" surface (`operations/selection-verbs.ts:deleteInSelection`), with the poof bound and a
 * partial result's counts said as a notice. Null before a map is loaded.
 */
export function deleteSelection(t: Translate, ids: readonly string[]): DeleteGroupResult | null {
  const ed = currentEditor();
  if (!ed) return null;
  const result = deleteInSelection(liveSelectionWorld(ed), ids, {
    takeBack: () => { takeBackSelectedGroup(); },
    poof: poofRemoved,
    keep: (refs) => useEditorStore.getState().setSelection(refs, { record: false }),
  });
  for (const n of groupDeleteNotices(t, result)) showToast(n.text, n.tone);
  return result;
}

/** The live editor as a selection verb's world. */
function liveSelectionWorld(ed: NonNullable<ReturnType<typeof currentEditor>>): SelectionWorld {
  const s = useEditorStore.getState();
  return {
    executor: ed.executor, state: ed.state, selection: s.selection, group: selectedGroup(s),
    report: (refusal) => reportRefusal(editorEventBus(), refusal),
  };
}

/**
 * Turn the selection a quarter either way (`operations/selection-verbs.ts:turnSelection`): several
 * objects play the per-tick arc paint the button drives (reading state live each tick, not a
 * closed-over snapshot, so a concurrent edit can't paint a stale frame), and a refusal goes out as
 * `validation-failed` whether the caller was a click or a keypress. The rotate shortcut and the
 * selection card's button run this one body.
 */
export function rotateSelection(delta: 90 | -90): void {
  const ed = currentEditor();
  if (!ed) return;
  const inSession = useEditorStore.getState().planetSession !== null;
  turnSelection(liveSelectionWorld(ed), delta, {
    turnGroup: (_group, turn) => { turnSelectedGroup(turn); },
    groupTurn: (turn) => {
      const view = getActiveView();
      view?.animateGroupRotation(turn, (eased) => {
        const liveGs = useEditorStore.getState().gridState;
        if (view && liveGs) view.overlay.setSelectionMarks(groupTurnMarks(liveGs, turn, eased, layerNumbersDrawn(useEditorStore.getState())));
      });
    },
    spin: (id, from, to) => host.feedback.spin(id, from, to),
    ...(inSession ? {
      sessionLandmark: (obj: PlacedObject, turn: QuarterTurn) => {
        if (!turnsInSession(obj, true)) return false;
        rotateSessionLandmarkAction(obj.id, turn);
        return true;
      },
    } : {}),
  });
}

/** Each plural selection's place in Flip's cycle, keyed by the selection it was pressed on, so any
 *  new selection starts the cycle again. */
const selectionFlips = new WeakMap<readonly BlockRef[], FlipStep>();

/**
 * Flip the selection to the next place in Flip's cycle: a placed blueprint selected whole about its
 * frame's centre, keeping its place in the cycle on the group, and two or more objects as one rigid
 * body about the centre of their bounding box, refused whole as a turn is; a single object has no
 * flip. The flip shortcut and the selection card's Flip run this one body.
 */
export function flipSelection(): void {
  const s = useEditorStore.getState();
  const ed = currentEditor();
  if (!ed) return;
  if (flipSelectedGroup()) return;
  if (s.selection.length < 2) return;
  const { next, turn } = flipPress(selectionFlips.get(s.selection) ?? 0);
  const res = ed.executor.withCause(GROUP_ROTATION_CAUSE, () => flipGroup(ed.executor, ed.state, selectedObjectIds(s.selection), turn, (motion) => {
    getActiveView()?.animateGroupRotation(motion);
  }));
  if (res.moved > 0) selectionFlips.set(useEditorStore.getState().selection, next);
  reportRefusal(editorEventBus(), res.refusal);
}

/** Turn `obj` to `angle`, the planet session's landmark by the shorter way round. Whether it now
 *  stands at `angle` (true when it already did). */
export function rotateObjectTo(obj: PlacedObject, angle: Rotation): boolean {
  if (obj.rotation === angle) return true;
  if (turnsInSession(obj, useEditorStore.getState().planetSession !== null)) {
    const clockwise = quartersBetween(obj.rotation, angle);
    const turns = clockwise === 3 ? -1 : clockwise as 1 | 2;
    return rotateSessionLandmarkAction(obj.id, turns).success;
  }
  // The rotated footprint is validated before the object is touched: a refused angle reports and
  // leaves the object as it was.
  return rotateObjectAction(obj, { angle, spin: { from: obj.rotation, to: angle } })?.ok === true;
}

/** Narrows the selection to its objects of catalog item `catalogId`, as one selection step; false
 *  where it holds none. */
export function narrowSelectionTo(catalogId: string): boolean {
  const s = useEditorStore.getState();
  const refs = s.gridState ? narrowToCatalog(s.selection, s.gridState, catalogId) : [];
  if (refs.length === 0) return false;
  s.setSelection(refs);
  return true;
}

/** Takes the selection's objects of catalog item `catalogId` out of it, as one selection step, which
 *  clears the selection where no other object is selected; false where it holds none. */
export function dropFromSelection(catalogId: string): boolean {
  const s = useEditorStore.getState();
  if (!s.gridState) return false;
  const rest = withoutCatalog(s.selection, s.gridState, catalogId);
  if (rest.length === selectedObjectIds(s.selection).length) return false;
  if (rest.length === 0) s.clearSelection();
  else s.setSelection(rest);
  return true;
}

/** Delete one object, through `deleteSelection` so a locked object reports the refusal a group of
 *  locked members gets; the selection empties. */
export function deleteOneObject(t: Translate, id: string): void {
  deleteSelection(t, [id]);
  useEditorStore.getState().clearSelection({ record: false });
}

/** Peel the top terrain layer at (x, y) as one undo step; the selection empties. Nothing on bare
 *  ground. Whether a layer went. */
export function peelTerrainAt(x: number, y: number): boolean {
  const ed = currentEditor();
  const cell = ed ? getCell(ed.state.cells, x, y) : null;
  if (!ed || !cell?.terrain) return false;
  const peeled = peelTerrain(ed.executor, x, y, cell).ok;
  useEditorStore.getState().clearSelection({ record: false });
  return peeled;
}
