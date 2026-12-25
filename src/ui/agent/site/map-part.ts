/* The part of the window the map shows in beside the panel, which the marks on the map keep to. */
import { viewportSize } from '../../../platform/device/viewport/viewport-space';
import { visualRect } from '../../design/visual-rect';
import type { DockEdge } from '../../shell/dock/panel-frame';

/** A box on the window, in visual px. */
export interface WindowBox { left: number; top: number; width: number; height: number }

interface MapPart {
  /** The map's part of the window: all of it, less a docked panel's side. Its top is the window's. */
  left: number;
  right: number;
  bottom: number;
  /** The panel's own box, null with no panel standing. */
  over: WindowBox | null;
}

/** The map's part of the window beside the panel `cover` is, docked at `dock` or standing free on the map. */
export function mapPart(cover: Element | null | undefined, dock: DockEdge | null): MapPart {
  const { width, height } = viewportSize();
  const over = cover ? visualRect(cover) : null;
  return {
    left: dock === 'left' && over ? over.left + over.width : 0,
    right: dock === 'right' && over ? over.left : width,
    bottom: dock === 'bottom' && over ? over.top : height,
    over,
  };
}
