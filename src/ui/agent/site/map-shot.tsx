/*
 * Pictures of the live map for the parts that refer to a place, taken with the editor's own renderer.
 * A question about a call with no footprint shows no picture; a caller with no single rect (`whole`)
 * shows the whole map.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { focusFrame, renderThumbnail, seaFrame } from '../../../view/map2d/capture/thumbnail';
import { cellsCaptureFrame, type CellFrame } from '../../../core/grid/capture-frame';
import { mapRevisionOf } from '../../../core/model/grid-model';
import { WATER_COLOR } from '../../../core/game/palette';
import { useEditorStore } from '../../../state/store';
import { ACTIVE, INK, rgbaOf } from '../../design/tokens';
import { edge } from '../panel-skin';
import type { CellBox } from '../../../agent/panel';
import type { GridState } from '../../../core/model/types';
import { radii } from '../../design/styles';
import { useSettledValue } from '../../primitives/motion/use-settled-value';

interface ShotOptions {
  /** Width over height of the picture, the map centred in sea; absent, the map's own shape. */
  aspect?: number;
  /** The cells the picture is framed on; absent or null, the whole map. */
  frame?: CellFrame | null;
  /** The caller's map version (the `GridState` version pair), which re-takes the shot per value;
   *  absent, the shot is taken once per grid. */
  version?: string | number;
  /** The last picture stands while the next is taken; otherwise there is none until it lands. */
  hold?: boolean;
  /** Leaves the plan notes out, as the pictures the model judges its work from do. */
  plain?: boolean;
}

/** A picture with the cells it was framed on (null, the whole map), which under `hold` may be an
 *  earlier frame's than the one now asked for. */
interface Shot { png: string; frame: CellFrame | null }

function useShot(grid: GridState | null | undefined, px: number, { aspect, frame = null, version, hold = false, plain = false }: ShotOptions): Shot | null {
  const [shot, setShot] = useState<Shot | null>(null);
  const framed = useSettledValue(frame, (f) => (f ? [f.x, f.y, f.width, f.height].join(',') : ''));
  useEffect(() => {
    let live = true;
    if (!hold) setShot(null);
    if (!grid) return () => { live = false; };
    const opts = {
      frame: framed, ...(aspect !== undefined ? { aspect } : {}), ...(version !== undefined ? { version } : {}), ...(plain ? { notes: null } : {}),
    };
    void renderThumbnail(grid, px, opts).then((png) => {
      if (live && (png !== null || !hold)) setShot(png === null ? null : { png, frame: framed });
    });
    return () => { live = false; };
  }, [grid, px, aspect, framed, version, hold, plain]);
  return shot;
}

/**
 * `grid` as a PNG `px` on its longer side, drawn by the editor's own renderer, or null while it is
 * taken and where there is no grid or no renderer. The grid mutates in place, so the shot is keyed on
 * its identity, the frame's cells and `version`.
 */
export function useMapShot(grid: GridState | null | undefined, px: number, options: ShotOptions = {}): string | null {
  return useShot(grid, px, options)?.png ?? null;
}

/** `useMapShot` of `frame`'s cells, each picture with the cells it shows (the frame and the terrain
 *  bleed a capture adds to it): under `hold` the last frame's picture stands, on its own cells, while
 *  the next frame's is taken. */
export function useCellShot(grid: GridState | null | undefined, px: number, frame: CellFrame | null, options: Omit<ShotOptions, 'frame' | 'aspect'> = {}): { src: string; cells: CellFrame } | null {
  const shot = useShot(frame ? grid : null, px, { ...options, frame });
  return useMemo(() => (shot?.frame ? { src: shot.png, cells: cellsCaptureFrame(shot.frame) } : null), [shot]);
}

/** One plain picture of `frame`'s cells of `grid` as it stands at the call, with the cells it shows;
 *  null where no renderer draws it. */
export async function takeCellShot(grid: GridState, px: number, frame: CellFrame): Promise<{ src: string; cells: CellFrame } | null> {
  const src = await renderThumbnail(grid, px, { frame, notes: null, version: mapRevisionOf(grid) });
  return src === null ? null : { src, cells: cellsCaptureFrame(frame) };
}

/** The live map as a PNG at `width`x`height`, framed on `box`; the grid mutates in place, so the shot is keyed on its identity plus the frame. */
function MapShot({ box, width, height, whole = false, version }: {
  box: CellBox | undefined;
  width: number;
  height: number;
  /** The caller's map version (the `GridState` version pair), which re-takes the shot per value; absent, the shot is taken once. */
  version?: string | number;
  /** With no box, the picture is of the whole map and not absent. */
  whole?: boolean;
}) {
  const grid = useEditorStore((s) => s.gridState);
  const aspect = width / height;
  // `focusFrame` answers null for the whole map, which is also what a missing box means here.
  const frame = box && grid ? focusFrame(box, grid.template, aspect) : null;
  const png = useMapShot(box || whole ? grid : null, Math.max(width, height), { aspect, frame, ...(version !== undefined ? { version } : {}) });

  if (!box && !whole) return null;
  return (
    <span
      data-testid="map-shot"
      data-shot={png === null ? 'pending' : 'ready'}
      style={{ display: 'block', width: '100%', height: '100%' }}
    >
      {png !== null ? <img src={png} alt="" style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} /> : null}
    </span>
  );
}

/* ── the marked shot: one map, one rect on it ────────────────────────────── */

/** The marked box over the ground: the `ACTIVE` yellow of the map's own scope overlay, washed inside and solid at the edge. */
const MARK_FILL = rgbaOf(ACTIVE, 0.44);
const MARK_LINE = ACTIVE;
/** The line's dark backing, so a mark over pale sand reads as strongly as one over dark water. */
const MARK_HALO = rgbaOf(INK, 0.5);

/**
 * The whole map with a rect marked on it, so each picture says where; a crop of the rect alone shows
 * only its ground. The mark is placed by the capture's own sea framing (`seaFrame`).
 */
export function MarkedShot({ box, width, height, testId = 'marked-shot', version, zoom = false }: {
  box: CellBox;
  width: number;
  height: number;
  /** Frame the picture on the footprint and its surroundings (`focusFrame`) rather than the whole
   *  map; a footprint too large to zoom on still shows the whole map. */
  zoom?: boolean;
  /** The outer box's test id; the mark's is `<testId>-mark`. */
  testId?: string;
  version?: string | number;
}) {
  const template = useEditorStore((s) => s.gridState?.template);
  const frame = zoom && template ? focusFrame(box, template, width / height) : null;
  // The cells the picture shows: the zoomed frame, else the whole map, centred in sea at the picture's shape.
  const shown = frame ?? (template ? { x: 0, y: 0, width: template.width, height: template.height } : null);
  const sea = shown ? seaFrame(shown.width, shown.height, width / height) : null;
  const mark: CSSProperties | null = sea && shown && {
    position: 'absolute',
    left: `${((sea.dx + box.origin.x - shown.x) / sea.width) * 100}%`,
    top: `${((sea.dy + box.origin.y - shown.y) / sea.height) * 100}%`,
    width: `${(box.width / sea.width) * 100}%`,
    height: `${(box.height / sea.height) * 100}%`,
    background: MARK_FILL,
    // Two rings that take no layout room: the outer is the dark backing; a border would inset the mark off its cells.
    boxShadow: `0 0 0 1px ${MARK_LINE}, 0 0 0 2px ${MARK_HALO}`,
  };
  return (
    <span
      data-testid={testId}
      style={{
        position: 'relative',
        display: 'inline-flex',
        overflow: 'hidden',
        border: edge,
        borderRadius: radii.chip,
        flex: '0 0 auto',
        background: WATER_COLOR,
        width,
        height,
      }}
    >
      <MapShot box={frame ? box : undefined} width={width} height={height} whole {...(version !== undefined ? { version } : {})} />
      {mark && <span data-testid={`${testId}-mark`} style={mark} />}
    </span>
  );
}
