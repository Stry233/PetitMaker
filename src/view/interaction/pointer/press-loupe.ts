/**
 * The loupe of a finger's press: the map magnified under the finger (`EditorView.showLoupe`) from
 * the press that asks for it, a stroke of a tool that magnifies or an item's preview over the map,
 * until that finger's press ends.
 */
import { pointerHovers } from '../../../platform/input/gesture-timing';
import { getActiveView } from '../../active-view';

export class PressLoupe {
  /** The finger whose press magnifies the map, null with none. It stands until that finger's press
   *  ends, through a lost focus that takes the loupe down. */
  finger: number | null = null;

  /** A finger's press magnifies the map under `at`, in layout px; a mouse or a pen, which shows its
   *  own hover and leaves the cells in sight, never does. */
  show(e: { pointerType: string; pointerId: number }, at: { x: number; y: number }): void {
    if (pointerHovers(e)) return;
    this.finger = e.pointerId;
    getActiveView()?.showLoupe(at);
  }

  /** The press is over: the loupe goes with it. */
  hide(): void {
    if (this.finger === null) return;
    this.finger = null;
    getActiveView()?.hideLoupe();
  }

  /** The window lost focus: the loupe goes, its press lives on, and the next move shows it again. */
  dim(): void {
    if (this.finger !== null) getActiveView()?.hideLoupe();
  }
}
