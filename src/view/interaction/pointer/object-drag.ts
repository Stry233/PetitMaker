/**
 * Drag-to-move's pointer side: a press on a selected object arms it, the drag clears the
 * threshold, and every move and the release hand the map point under the pointer to the
 * `tools/pointer/objects` drag session, which previews and commits the move.
 */
import type { MacroCoord } from '../../../core/model/types';
import { useEditorStore } from '../../../state/store';
import { getActiveToolManager, getActiveView } from '../../active-view';
import { ObjectDragSession } from '../../../tools/pointer/objects';
import { travelledPast } from '../../../platform/input/gesture-timing';
import { reportRefusal } from '../../../core/commands/refusal';
import { setCursorDrag } from '../cursor-controller';
import { showToast } from '../../../platform/channels/toast-bus';
import { translate } from '../../../i18n/context';

export class ObjectDrag {
  /** True once the armed press has travelled past the drag threshold. */
  dragging = false;
  private startX = 0;
  private startY = 0;
  /** Where the pointer was last heard, in the units `move` takes: the press, then every move. */
  private lastX = 0;
  private lastY = 0;
  private threshold = 0;
  private readonly session = new ObjectDragSession({
    state: () => useEditorStore.getState().gridState,
    executor: () => useEditorStore.getState().commandExecutor,
    selection: () => useEditorStore.getState().selection,
    setSelection: (blocks) => useEditorStore.getState().setSelection(blocks, { record: false }),
    report: (refusal) => reportRefusal(useEditorStore.getState().eventBus, refusal),
    notify: (text, tone) => showToast(text, tone),
    t: translate,
    placementDrag: () => getActiveToolManager()?.getContext().placementDrag ?? null,
  });

  /** Whether a press armed a move, until the release or a cancel. */
  get armed(): boolean { return this.session.armed; }

  /** Arms a move of the selection anchored on `anchorId`, or with `copy` a copy of it, pressed at
   *  (x, y); `fallback` is the pressed cell, the anchor when no view can read the pointer, and
   *  `dragThreshold` the pressing pointer's (`gesture-timing.ts:timingFor`). */
  arm(anchorId: string, x: number, y: number, fallback: MacroCoord, { dragThreshold, copy = false }: { dragThreshold: number; copy?: boolean }): void {
    const grab = getActiveView()?.projection.screenToPoint(x, y) ?? null;
    if (!this.session.begin(anchorId, grab, fallback, copy)) return;
    // Reported like a pan or an orbit is: the drag is a first-class cursor state, so the press has
    // feedback whichever tool armed it.
    setCursorDrag('object');
    this.startX = this.lastX = x;
    this.startY = this.lastY = y;
    this.threshold = dragThreshold;
  }

  /** Arms a move of the blueprint placement the selection is, or with `copy` a copy of it, pressed at
   *  (x, y) on cell `fallback` inside it. */
  armPlacement(x: number, y: number, fallback: MacroCoord, { dragThreshold, copy = false }: { dragThreshold: number; copy?: boolean }): void {
    const grab = getActiveView()?.projection.screenToPoint(x, y) ?? null;
    if (!this.session.beginPlacement(grab, fallback, {}, copy)) return;
    setCursorDrag('object');
    this.startX = this.lastX = x;
    this.startY = this.lastY = y;
    this.threshold = dragThreshold;
  }

  /** Drops the armed drag without committing anything. */
  cancel(): void {
    this.dragging = false;
    this.session.cancel();
  }

  /** Arm past the threshold, then preview the drop. Returns whether the drag owns this move. */
  move(x: number, y: number): boolean {
    if (this.session.armed) { this.lastX = x; this.lastY = y; }
    if (this.session.armed && !this.dragging
      && travelledPast(x - this.startX, y - this.startY, this.threshold)) {
      this.dragging = true;
    }
    const view = getActiveView();
    if (!this.dragging || !view) return false;
    this.session.preview(view, view.projection.screenToPoint(x, y));
    return true;
  }

  /** The point the drag was last shown at, where a release that names no point drops it. */
  get last(): { x: number; y: number } { return { x: this.lastX, y: this.lastY }; }

  /** Commits the drag released at (x, y). */
  drop(x: number, y: number): void {
    this.dragging = false;
    // The release returns before the machine's shared button-0 cleanup, so the drag state it
    // published has to be retired here or the cursor stays on `move` after the drop.
    setCursorDrag('none');
    const view = getActiveView();
    view?.overlay.clearGhost();
    if (!view) { this.session.cancel(); return; }
    this.session.commit(view, view.projection.screenToPoint(x, y));
  }
}
