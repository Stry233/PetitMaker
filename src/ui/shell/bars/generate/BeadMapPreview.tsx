import { useLayoutEffect, useRef, useState } from 'react';
import { clampBeadPlacement, type BeadDesign, type BeadSize } from '../../../../core/model/bead-design';
import type { BeadMapPhoto } from '../../../../editor/session/bead-art';
import type { MacroCoord } from '../../../../core/model/types';
import { clientPoint } from '../../../../platform/device/viewport-space';
import { visualRect } from '../../../design/visual-rect';
import { paintBeadChart } from '../../../../view/shared/bead-chart';
import { ActionButton } from '../../../primitives/ActionButton';
import { beadCopy } from '../../../../i18n/terms/bead-art';

const ARROWS: Partial<Record<string, MacroCoord>> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

export function BeadMapPreview({ photo, origin, design, map, disabled, onMove }: {
  photo: BeadMapPhoto; origin: MacroCoord; design: BeadDesign; map: BeadSize; disabled: boolean; onMove: (at: MacroCoord) => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ pointer: number; point: MacroCoord; origin: MacroCoord; next: MacroCoord } | null>(null);
  const [dragging, setDragging] = useState<MacroCoord | null>(null);
  const { frame } = photo;
  const at = dragging ?? origin;
  // Reuse the unmodified full map and move only the lightweight colour chart during a drag.
  const moving = dragging !== null || at.x !== photo.origin.x || at.y !== photo.origin.y;
  useLayoutEffect(() => { if (ghost.current) paintBeadChart(ghost.current, design, false); }, [design]);
  return (
    <div className="bead-map-frame" style={{ width: `min(100%, ${370 * frame.width / frame.height}px)` }}>
      <img ref={image} src={moving ? photo.base : photo.src} alt={beadCopy.map_preview} draggable={false} />
      <ActionButton interaction="action" className="bead-map-placement" aria-label={beadCopy.move_design} disabled={disabled}
        title={beadCopy.move_design} data-testid="bead-map-placement" data-x={at.x} data-y={at.y}
        style={{ left: `${100 * (at.x - frame.x) / frame.width}%`, top: `${100 * (at.y - frame.y) / frame.height}%`,
          width: `${100 * design.width / frame.width}%`, height: `${100 * design.height / frame.height}%` }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          gesture.current = { pointer: event.pointerId, point: clientPoint(event), origin, next: origin };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = gesture.current;
          if (!start || start.pointer !== event.pointerId || !image.current) return;
          const bounds = visualRect(image.current), point = clientPoint(event);
          if (!bounds.width || !bounds.height) return;
          const next = clampBeadPlacement({
            x: start.origin.x + Math.round((point.x - start.point.x) * frame.width / bounds.width),
            y: start.origin.y + Math.round((point.y - start.point.y) * frame.height / bounds.height),
          }, map, design);
          start.next = next;
          setDragging(next.x === origin.x && next.y === origin.y ? null : next);
        }}
        onPointerUp={(event) => {
          const start = gesture.current;
          if (start?.pointer !== event.pointerId) return;
          gesture.current = null;
          onMove(start.next);
          setDragging(null);
        }}
        onLostPointerCapture={() => { gesture.current = null; setDragging(null); }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 1;
          const delta = ARROWS[event.key];
          if (!delta) return;
          event.preventDefault();
          onMove(clampBeadPlacement({ x: origin.x + delta.x * step, y: origin.y + delta.y * step }, map, design));
        }}>
        <canvas ref={ghost} aria-hidden hidden={!moving} />
      </ActionButton>
    </div>
  );
}
