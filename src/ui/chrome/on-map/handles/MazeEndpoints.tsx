/*
 * The maze's ends on the map and the drag that moves a recipe mark. Each end wears the map card's plate
 * (`chrome/on-map/card-plate.tsx`) as a round thumb whose arrow points at the middle of its cell, a
 * terrain cell, as a maze's walls and corridors are: the entrance an arrow into a doorway, the exit a
 * flag. A dragged mark's arrow follows the pointer while a ghost of it stands on the cell it will take
 * (`maze-endpoints.ts:resolveEnd`), and the drop puts it there. Portalled to the body, where the
 * projection's screen coordinates are already right; a Help figure hands in its own map's projection
 * instead (`PicturedMap`) and the marks stand in its box.
 */
import { clientPoint } from '../../../../platform/device/viewport-space';
import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { presence } from '../../../design/motion';
import { useSurfaceZoom } from '../../../design/scale';
import { getActiveView, onProjectionChange } from '../../../../view/active-view';
import type { ViewProjection } from '../../../../tools/pointer/runtime';
import type { MacroCoord } from '../../../../core/model/types';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import type { MazeEnd } from '../../../../tools/generation/maze';
import type { MazeEndId, MazeGhost, MazeMarks } from '../../../../editor/editing/maze-ends';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { cursors, z } from '../../../design/styles';
import { TERRAIN_GRID } from '../../../../core/game/profile';
import { cellUnder } from '../../../../core/grid/pointer';
import { cellKey } from '../../../../core/grid/rect';
import { useWindowDrag } from './use-window-drag';
import { useInteractionProfiles } from '../../../design/input-mode';
import type { I18nKey } from '../../../../i18n/keys';
import type { CalloutAimer } from '../../../primitives/callout/CalloutOutline';
import { EntranceIcon, ExitIcon } from '../../../primitives/marks/line-glyphs';
import { CARD_ARROW, CARD_NAME, CARD_ROW, CARD_THUMB_GLYPH, CardPlate, Thumb, useCardLift } from '../card-plate';
import { cellCentreOnScreen } from '../cell-on-screen';

/** A map the marks stand on other than the live one: a Help figure's, whose projection answers in
 *  the px of the box the marks are mounted in. They take no input there. */
interface PicturedMap {
  projection: () => ViewProjection | null;
  /** Calls `tell` whenever the projection may have moved; returns the unsubscribe. */
  watch: (tell: () => void) => () => void;
}

/** A ghost's and an unplaceable mark's opacity: present, and plainly not the mark itself. */
const GHOST_OPACITY = 0.5;

const GLYPHS: Record<MazeEndId, typeof EntranceIcon> = { entrance: EntranceIcon, exit: ExitIcon };

function Marker({ which, end, text, testId, onMove, pictured, ghost = false, unplaceable = false, numbered = false }: {
  which: MazeEndId;
  end: MazeEnd;
  text: string;
  testId: string;
  pictured?: PicturedMap;
  /** A cell the pointer is over: `false` while the drag is still running, `true` on the drop. */
  onMove?: (cell: MacroCoord, dropped: boolean) => void;
  /** The ghost of a dragged mark, standing on the cell it will take; it takes no input. */
  ghost?: boolean;
  /** Dragged where nothing can take it: drawn faint, and the drop puts it back. */
  unplaceable?: boolean;
  /** The same plate carries visible text when there is more than one way in. */
  numbered?: boolean;
}) {
  // The anchor is a point at the arrow's tip; the card hangs above it at the card's own zoom.
  const ref = useRef<HTMLDivElement>(null);
  const aimer: CalloutAimer = useRef(null);
  // While its own drag runs the mark's tip keeps where the hand took it, not its cell.
  const following = useRef(false);
  /** The tip's offset from the pointer when the card was taken, in css px. */
  const grab = useRef({ x: 0, y: 0 });
  const eventBus = useEditorStore((s) => s.eventBus);
  const profile = useInteractionProfiles().pill;
  const lift = useCardLift();
  // A pictured mark stands under the Help window's zoom, so it divides that back out, as the selection card does.
  const surface = useSurfaceZoom();
  const zoom = pictured ? lift.zoom / surface : lift.zoom;

  const { x, y } = end.cell;
  const place = useCallback(() => {
    const el = ref.current;
    if (following.current) return;
    const projection = pictured ? pictured.projection() : getActiveView()?.projection;
    if (!el) return;
    if (!projection) { el.style.display = 'none'; return; }
    const centre = cellCentreOnScreen(projection, TERRAIN_GRID, { x, y });
    if (centre.behind) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.style.left = `${centre.x}px`;
    el.style.top = `${centre.y}px`;
  }, [x, y, pictured]);

  useEffect(() => {
    place();
    return pictured ? pictured.watch(place) : onProjectionChange(eventBus, place, { cells: false });
  }, [eventBus, place, pictured]);

  const tipOf = (e: PointerEvent): { x: number; y: number } => {
    const p = clientPoint(e);
    return { x: p.x + grab.current.x, y: p.y + grab.current.y };
  };
  // The cell under the tip; a cancelled drag drops where it last stood, as a release does.
  const cellAt = (e: PointerEvent): MacroCoord | null => {
    const view = getActiveView();
    const tip = tipOf(e);
    return view ? cellUnder(view.projection, tip.x, tip.y, TERRAIN_GRID) : null;
  };
  const follow = (e: PointerEvent): void => {
    const el = ref.current;
    if (!el) return;
    following.current = true;
    const tip = tipOf(e);
    el.style.left = `${tip.x}px`;
    el.style.top = `${tip.y}px`;
  };
  const drag = useWindowDrag<null>({
    move: (e) => { follow(e); const cell = cellAt(e); if (cell) onMove?.(cell, false); },
    end: (e) => {
      following.current = false;
      const cell = cellAt(e);
      if (cell) onMove?.(cell, true);
      place();
    },
  });
  const take = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = ref.current;
    const p = clientPoint(e);
    grab.current = el ? { x: parseFloat(el.style.left) - p.x, y: parseFloat(el.style.top) - p.y } : { x: 0, y: 0 };
    drag.start(e, null);
  };
  const inert = pictured || ghost;
  const draggable = !inert && !!onMove;
  const Glyph = GLYPHS[which];

  return (
    <div
      ref={ref}
      data-testid={testId}
      data-cell={cellKey(end.cell.x, end.cell.y)}
      {...(inert ? { inert: '' } : draggable ? helpTargetAttr('maze') : {})}
      {...(ghost ? { 'aria-hidden': true } : { role: draggable ? 'button' : 'img', 'aria-label': text })}
      tabIndex={-1}
      onPointerDown={draggable ? take : undefined}
      style={{
        position: pictured ? 'absolute' : 'fixed', left: 0, top: 0, width: 0, height: 0, display: 'none',
        zIndex: pictured ? undefined : z.canvasControls, touchAction: 'none', pointerEvents: draggable ? undefined : 'none',
      }}
    >
      {/* The translate centres the card on the tip at any zoom; Framer's scale owns the card's own transform. */}
      <div style={{ position: 'absolute', left: 0, bottom: 0, paddingBottom: CARD_ARROW.depth, transform: 'translateX(-50%)', zoom, ...lift.weights }}>
        <motion.div
          {...(ghost ? presence('maze.end.ghost', { scale: 0.85 }, { hold: { opacity: GHOST_OPACITY } }) : draggable ? profile : {})}
          style={{
            position: 'relative', isolation: 'isolate', width: numbered ? 'max-content' : CARD_ROW, minWidth: CARD_ROW, height: CARD_ROW,
            transformOrigin: `50% calc(100% + ${CARD_ARROW.depth}px)`, opacity: unplaceable ? GHOST_OPACITY : undefined,
            cursor: draggable ? cursors.clickable : undefined,
          }}
        >
          <CardPlate aimer={aimer} />
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
            {numbered ? (
              <span aria-hidden style={{ ...CARD_NAME, paddingInline: 10, whiteSpace: 'nowrap' }}>{text}</span>
            ) : <Thumb glyph={<Glyph size={CARD_THUMB_GLYPH} />} />}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export function MazeEndpoints({ ends, ghost = null, onMove, pictured }: {
  ends: MazeMarks | null;
  ghost?: MazeGhost | null;
  onMove?: (which: MazeEndId, cell: MacroCoord, dropped: boolean) => void;
  pictured?: PicturedMap;
}) {
  const t = useT();
  if (!ends || typeof document === 'undefined') return null;
  const words: Record<MazeEndId, I18nKey> = { entrance: 'generate.gate_in', exit: 'generate.gate_out' };
  const extras = ends.extraEntrances ?? [];
  const firstNumber = ends.entrance ? 1 : 0;
  const numbered = firstNumber + extras.length > 1;
  const textFor = (which: MazeEndId, number = 1): string => `${t(words[which])}${which === 'entrance' && numbered ? number : ''}`;
  const mark = (which: MazeEndId) => {
    const end = ends[which];
    return end ? (
      <Marker
        which={which}
        end={end}
        text={textFor(which)}
        testId={`shell-gate-${which}`}
        onMove={onMove ? (cell, dropped) => onMove(which, cell, dropped) : undefined}
        pictured={pictured}
        numbered={which === 'entrance' && numbered}
        unplaceable={ghost?.which === which && !ghost.end}
      />
    ) : null;
  };
  const marks = (
    <>
      {mark('entrance')}
      {extras.map((cell, index) => {
        const number = firstNumber + index + 1;
        return <Marker key={cellKey(cell.x, cell.y)} which="entrance" end={{ cell, kind: 'hole' }}
          text={textFor('entrance', number)} testId={`shell-gate-entrance-${number}`} numbered={numbered} pictured={pictured} />;
      })}
      {mark('exit')}
      {/* No exit: the dropped mark lands on the ghost's cell in the same render, so a leaving ghost would stand over it. */}
      {ghost?.end && !pictured ? (
        <Marker key="ghost" which={ghost.which} end={ghost.end} text={textFor(ghost.which)} testId="shell-gate-ghost"
          numbered={ghost.which === 'entrance' && numbered} ghost />
      ) : null}
    </>
  );
  return pictured ? marks : createPortal(marks, document.body);
}
