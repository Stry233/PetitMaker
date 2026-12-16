/**
 * The plate that reads, beside the pointer, the width and height in cells of a selection band or of
 * a brush's line, rectangle or circle while it is dragged (`gesture-channel.ts:dragSize`). It keeps its size at every map zoom and in both
 * views, stands below and right of the pointer clear of the cursor's picture, and moves to the
 * pointer's other side where the window's right or bottom edge leaves it no room. No part of it
 * takes pointer input.
 */
import { useSyncExternalStore } from 'react';
import { dragSize, onDragSizeChange } from '../../../../view/interaction/pointer/gesture-channel';
import { CURSOR_SIZE } from '../../../../assets/cursors/cursor-spec';
import { quantityParams, useLocale, useT } from '../../../../i18n/context';
import { radii, z } from '../../../design/styles';
import { DARK_PLATE, ON_DARK } from '../../../design/tokens';
import { roleFont } from '../../../design/text-weight';
import { useViewportSize } from '../../../design/scale';

/** The plate's height, its side padding, its gap from the pointer and the room its widest reading
 *  takes, in layout px. */
const PLATE = { h: 26, pad: 10, gap: 10, room: 104 } as const;

export function DragSize() {
  const size = useSyncExternalStore(onDragSizeChange, dragSize);
  const t = useT();
  const locale = useLocale();
  const view = useViewportSize();
  if (!size) return null;
  // Below the pointer the cursor's picture stands first; on the other sides only the gap.
  const right = size.x + PLATE.gap + PLATE.room <= view.w;
  const below = size.y + CURSOR_SIZE + PLATE.h <= view.h;
  return (
    <div
      aria-hidden
      data-testid="drag-size"
      style={{
        position: 'fixed', pointerEvents: 'none', zIndex: z.canvasControls,
        ...(right ? { left: size.x + PLATE.gap } : { right: view.w - size.x + PLATE.gap }),
        ...(below ? { top: size.y + CURSOR_SIZE } : { bottom: view.h - size.y + PLATE.gap }),
        height: PLATE.h, padding: `0 ${PLATE.pad}px`, borderRadius: radii.pill, boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', whiteSpace: 'nowrap',
        background: DARK_PLATE, color: ON_DARK, ...roleFont('label'),
      }}
    >
      {t('selection.band_size', quantityParams(locale, { w: size.w, h: size.h }))}
    </div>
  );
}
