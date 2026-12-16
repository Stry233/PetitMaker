/*
 * The head: the character's seat and the status card. The card turns over when the state changes
 * hands; within one hand its paper, word and fact repaint in place.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import type { PanelView } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { flipProfile, outMotion, turnSeconds } from '../../design/motion';
import { useTransient } from '../../primitives/motion/use-transient';
import { Character } from '../character/Character';
import { useCharacterChannel } from '../character/intent';
import { characterPose, type PoseName } from '../character/poses';
import { HEAD_SEAT } from '../character/seat';
import { useCelebrateEdge } from '../character/use-celebrate-edge';
import { statusOf, statusPose, stopStands, type StatusContext } from '../derive/status';
import { StatusCard } from './StatusCard';

/** Gap between the character's seat and the status card. */
const HEAD_GAP = 10;

/** The turn's perspective in px and its landing overshoot in degrees. */
const PERSPECTIVE = 520;
const FLIP_OVERSHOOT = 7;

/** A whole turn of the card, from the motion registry, in ms. */
const TURN_MS = turnSeconds('panel.status.turn') * 1000;

export function Head({ view, context, now = Date.now(), liveAt = 0, onStop, onManage, characterSlot }: {
  view: PanelView;
  /** What the shell knows beside the session: the connection, the map and which surface owns the body. */
  context: StatusContext;
  /** Clock source for the time worked and the retry countdown. */
  now?: number;
  /** When the in-flight turn's parts last moved, which ends a stall as a log event does. */
  liveAt?: number;
  /** Holds the running job at once. */
  onStop?(): void;
  /** Opens the settings, or key entry where no provider is connected; closes either while it stands. */
  onManage?(): void;
  /** The live character's measured seat; a pictured head draws its own character. */
  characterSlot?: ReactNode;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const connected = context.connected !== false;
  const status = statusOf(view, context, now, liveAt, t);

  // The surface's own pose reaches the live character, which stands outside this tree.
  const surfacePose = statusPose(view, context);
  const character = useCharacterChannel();
  useEffect(() => {
    character.setPose(surfacePose);
    return () => character.setPose(null);
  }, [character, surfacePose]);

  // The card takes no input for the length of a turn, so a resting pointer cannot press the incoming face.
  const { value: turning, show: turn } = useTransient<true>(TURN_MS);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!reduced) turn(true);
  }, [status.hand, reduced, turn]);

  const card = (
    <StatusCard
      status={status}
      stop={stopStands(view, context)}
      managing={context.managing === true || context.setup != null}
      reduced={reduced}
      {...(onStop ? { onStop } : {})}
      {...(onManage ? { onManage } : {})}
    />
  );

  return (
    // Perspective belongs to the card's untransformed parent.
    <div data-testid="head" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: HEAD_GAP, flex: '0 0 auto', perspective: `${PERSPECTIVE}px` }}>
      <div data-testid="head-character" style={{ width: HEAD_SEAT.w, height: HEAD_SEAT.h, flex: '0 0 auto', position: 'relative', display: 'grid', placeItems: 'center' }}>
        {characterSlot ?? <HeadCharacter view={view} surface={surfacePose} connected={connected} />}
      </div>
      {reduced ? card : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={status.hand}
            style={{
              display: 'flex', flex: 1, minWidth: 0, backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden',
              ...(turning ? { pointerEvents: 'none' as const } : {}),
            }}
            initial={{ rotateX: 90 }}
            animate={{ rotateX: [90, -FLIP_OVERSHOOT, 0] }}
            exit={{ rotateX: -90, transition: outMotion('panel.status.turn') }}
            transition={flipProfile('panel.status.turn')}
          >
            {card}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}

/** The character in the head's own seat, where no host stands the live one over it (Help figures). */
function HeadCharacter({ view, surface, connected }: { view: PanelView; surface: PoseName | null; connected: boolean }) {
  const celebrate = useCelebrateEdge(view);
  return <Character pose={characterPose({ celebrate, surface, phase: view.phase, connected })} size={HEAD_SEAT.w} />;
}
