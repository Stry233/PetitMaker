import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { beadCopy } from '../../../../i18n/terms/bead-art';
import { clamp } from '../../../../core/base/math';
import type { BeadDesign, BeadSize } from '../../../../core/model/bead-design';
import type { MacroCoord } from '../../../../core/model/types';
import { clientPoint, toClientPoint } from '../../../../platform/device/viewport-space';
import { adjustBeadCrop, beadImageFrame, drawBeadCrop, type BeadCropEdge } from '../../../../tools/generation/facts';
import type { BeadFit, SourceRect, SourcePixels } from '../../../../tools/generation/stencil';
import { paintBeadChart, paintBeadRules } from '../../../../view/shared/bead-chart';
import { cursors } from '../../../design/styles';
import { ActionButton } from '../../../primitives/ActionButton';
import { useDevicePixelRatio, useSurfaceZoom, useViewportSize } from '../../../design/scale';
import { visualRect } from '../../../design/visual-rect';
import { useObservedSize } from '../../../primitives/use-observed-size';

const between = (value: number, max = 1) => Math.max(0, Math.min(max, value));

export function BeadCanvas({ design, grid, entered, onPaint }: { design: BeadDesign; grid: boolean; entered: boolean; onPaint: (index: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const dpr = useDevicePixelRatio();
  const zoom = useSurfaceZoom();
  const { w: viewportWidth, h: viewportHeight } = useViewportSize();
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const { width, height } = design;
  const x = between(cursor.x, width - 1), y = between(cursor.y, height - 1);
  useLayoutEffect(() => { if (ref.current) paintBeadChart(ref.current, design, false); }, [design]);

  const alignGrid = useCallback(() => {
    const colors = ref.current, overlay = gridRef.current;
    if (!colors || !overlay) return;
    const frame = visualRect(colors);
    if (frame.width <= 0 || frame.height <= 0) return;
    const origin = toClientPoint(frame.left, frame.top);
    const left = origin.x * dpr, top = origin.y * dpr;
    const w = frame.width * dpr, h = frame.height * dpr;
    const x = left - Math.round(left), y = top - Math.round(top);
    overlay.width = Math.max(1, Math.round(w + x));
    overlay.height = Math.max(1, Math.round(h + y));
    // The colours can scale with the window. Move and size the transparent grid by the fraction
    // of the chart needed to snap both of its edges to the display's physical pixel grid.
    overlay.style.left = `${-100 * x / w}%`;
    overlay.style.top = `${-100 * y / h}%`;
    overlay.style.width = `${100 * overlay.width / w}%`;
    overlay.style.height = `${100 * overlay.height / h}%`;
    const ctx = overlay.getContext('2d');
    if (ctx) paintBeadRules(ctx, { width, height }, { x, y, w, h });
  }, [dpr, width, height]);
  useObservedSize(() => grid ? ref.current : null, alignGrid, [grid, alignGrid, zoom, viewportWidth, viewportHeight, entered]);
  useEffect(() => {
    if (!grid) return;
    // Scrolling the window body can change the fractional position without resizing the chart.
    window.addEventListener('scroll', alignGrid, true);
    return () => window.removeEventListener('scroll', alignGrid, true);
  }, [alignGrid, grid]);
  return (
    <div className="bead-chart" style={{ width: `min(100%, ${370 * width / height}px)`, backgroundSize: `${200 / width}% ${200 / height}%` }}>
      <canvas ref={ref} tabIndex={0} aria-label={beadCopy.cell(x + 1, y + 1)} data-testid="bead-chart" style={{ cursor: cursors.clickable }}
        onClick={(event) => {
          const frame = event.currentTarget.getBoundingClientRect();
          const cx = between(Math.floor((event.clientX - frame.left) / frame.width * width), width - 1);
          const cy = between(Math.floor((event.clientY - frame.top) / frame.height * height), height - 1);
          setCursor({ x: cx, y: cy });
          onPaint(cy * width + cx);
        }}
        onKeyDown={(event) => {
          switch (event.key) {
            case 'ArrowLeft': setCursor({ x: between(x - 1, width - 1), y }); break;
            case 'ArrowRight': setCursor({ x: between(x + 1, width - 1), y }); break;
            case 'ArrowUp': setCursor({ x, y: between(y - 1, height - 1) }); break;
            case 'ArrowDown': setCursor({ x, y: between(y + 1, height - 1) }); break;
            case 'Enter': case ' ': onPaint(y * width + x); break;
            default: return;
          }
          event.preventDefault();
        }} />
      {grid && <canvas ref={gridRef} className="bead-chart-grid" data-testid="bead-chart-grid" aria-hidden />}
      <span aria-hidden className="bead-chart-cursor" style={{ left: `${100 * x / width}%`, top: `${100 * y / height}%`, width: `${100 / width}%`, height: `${100 / height}%` }} />
    </div>
  );
}

const CROP_HANDLES = [
  { key: 'nw', label: beadCopy.crop_top_left, x: -1, y: -1 },
  { key: 'n', label: beadCopy.crop_top, x: 0, y: -1 },
  { key: 'ne', label: beadCopy.crop_top_right, x: 1, y: -1 },
  { key: 'e', label: beadCopy.crop_right, x: 1, y: 0 },
  { key: 'se', label: beadCopy.crop_bottom_right, x: 1, y: 1 },
  { key: 's', label: beadCopy.crop_bottom, x: 0, y: 1 },
  { key: 'sw', label: beadCopy.crop_bottom_left, x: -1, y: 1 },
  { key: 'w', label: beadCopy.crop_left, x: -1, y: 0 },
] as const;

interface CropDrag {
  pointer: number;
  from: MacroCoord;
  clientX: number;
  clientY: number;
  before: SourceRect | null;
  existing: SourceRect | null;
  edge?: BeadCropEdge;
}

/** Express pointer motion in the original image's pixels, independently of the modal's zoom. */
function sourcePoint(event: PointerEvent<HTMLDivElement>, source: BeadSize): MacroCoord {
  const bounds = visualRect(event.currentTarget);
  const point = clientPoint(event);
  return {
    x: clamp(Math.round((point.x - bounds.left) / bounds.width * source.width), 0, source.width),
    y: clamp(Math.round((point.y - bounds.top) / bounds.height * source.height), 0, source.height),
  };
}

function arrowDelta(event: KeyboardEvent): MacroCoord | null {
  const n = event.shiftKey ? 10 : 1;
  switch (event.key) {
    case 'ArrowLeft': return { x: -n, y: 0 };
    case 'ArrowRight': return { x: n, y: 0 };
    case 'ArrowUp': return { x: 0, y: -n };
    case 'ArrowDown': return { x: 0, y: n };
    default: return null;
  }
}

export function BeadSource({ source, size, fit, crop, onCrop, canvasRef, disabled }: {
  source: SourcePixels; size: BeadSize | null; fit: BeadFit; crop: SourceRect | null; onCrop: (crop: SourceRect | null) => void;
  canvasRef: RefObject<HTMLCanvasElement>;
  disabled: boolean;
}) {
  const press = useRef<CropDrag | null>(null);
  const manual = fit === 'manual';
  const frame = beadImageFrame(source, size, fit, crop);
  const frameStyle = frame ? {
    left: `${100 * frame.x / source.width}%`, top: `${100 * frame.y / source.height}%`,
    width: `${100 * frame.width / source.width}%`, height: `${100 * frame.height / source.height}%`,
  } : undefined;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const data = new Uint8ClampedArray(source.data.buffer as ArrayBuffer, source.data.byteOffset, source.data.byteLength);
    canvas.getContext('2d')?.putImageData(new ImageData(data, source.width, source.height), 0, 0);
  }, [canvasRef, source]);

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const start = press.current;
    if (disabled || !start || event.pointerId !== start.pointer) return;
    if (Math.max(Math.abs(event.clientX - start.clientX), Math.abs(event.clientY - start.clientY)) < 2 && crop === start.before) return;
    const at = sourcePoint(event, source);
    onCrop(start.existing
      ? adjustBeadCrop(source, start.existing, { x: at.x - start.from.x, y: at.y - start.from.y }, start.edge)
      : drawBeadCrop(source, start.from, at));
  };
  return (
    <div className="bead-source" data-testid="bead-source" data-manual={manual && !disabled}
      style={{ cursor: manual && !disabled ? cursors.clickable : undefined, width: `min(100%, ${(manual ? 300 : 200) * source.width / source.height}px)` }}
      onPointerDown={(event) => {
        if (!manual || disabled || press.current || event.button !== 0 || !event.isPrimary) return;
        const target = event.target instanceof Element ? event.target : null;
        const handle = target?.closest<HTMLElement>('[data-bead-crop-edge]')?.dataset.beadCropEdge;
        const edge = CROP_HANDLES.find((entry) => entry.key === handle);
        const existing = edge || target?.closest('.bead-crop-target') ? crop : null;
        press.current = {
          pointer: event.pointerId, from: sourcePoint(event, source), clientX: event.clientX, clientY: event.clientY,
          before: crop, existing, ...(edge ? { edge } : {}),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
      onPointerUp={(event) => { if (press.current?.pointer === event.pointerId) { drag(event); press.current = null; } }}
      onPointerCancel={(event) => {
        if (press.current?.pointer !== event.pointerId) return;
        onCrop(press.current.before);
        press.current = null;
      }}
      onLostPointerCapture={(event) => { if (press.current?.pointer === event.pointerId) press.current = null; }}>
      <canvas ref={canvasRef} aria-label={beadCopy.source} tabIndex={manual && !disabled ? 0 : undefined}
        style={{ imageRendering: Math.max(source.width, source.height) < 128 ? 'pixelated' : 'auto' }}
        onKeyDown={(event) => {
          if (!manual || disabled) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!crop) onCrop({ x: 0, y: 0, width: source.width, height: source.height });
          } else {
            const delta = arrowDelta(event);
            if (!delta || !crop) return;
            event.preventDefault();
            onCrop(adjustBeadCrop(source, crop, delta));
          }
        }} />
      {frame && <div aria-hidden className="bead-crop-shade"><span className="bead-crop" style={frameStyle} /></div>}
      {manual && crop && <div className="bead-crop-target" data-testid="bead-crop-frame" style={frameStyle}>
        {CROP_HANDLES.map((edge) => <ActionButton interaction="curveHandle" key={edge.key} className="bead-crop-handle" data-bead-crop-edge={edge.key}
          disabled={disabled} aria-label={edge.label} title={edge.label} style={{ left: `${50 * (edge.x + 1)}%`, top: `${50 * (edge.y + 1)}%` }}
          onKeyDown={(event) => {
            const delta = arrowDelta(event);
            if (!delta) return;
            event.preventDefault();
            onCrop(adjustBeadCrop(source, crop, delta, edge));
          }} />)}
      </div>}
    </div>
  );
}
