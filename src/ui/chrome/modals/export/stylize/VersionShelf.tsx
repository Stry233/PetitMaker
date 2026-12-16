/*
 * The session's contact sheet: Original, every take in order, then the card for a job in flight (the one
 * place a running job is reported, an on-device take's progress included). Ghost slots keep six slots drawn, so a take fills a slot rather than
 * growing the row; past what the row shows (six, fewer on a narrow row) it scrolls sideways. Reaching
 * for a take (`useReveal`) tries it on the canvas, a press keeps it and so shows it too; the retire
 * square is the card's sibling, since a button cannot nest in a button, and in touch mode it stands on
 * the kept card.
 */
import { ActionButton } from '../../../../primitives/controls/ActionButton';
import { useNameReveal } from '../../../../primitives/callout/use-name-reveal';
import { useSurfaceZoom } from '../../../../design/scale';
import { TouchReach } from '../../../../primitives/controls/TouchReach';
import { useEffect, useReducer, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import { useReveal } from '../../../../primitives/callout/use-reveal';
import { motion, AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { cursors, radii } from '../../../../design/styles';
import { DANGER_INK, DANGER_SURFACE, VEIL, inkTint } from '../../../../design/tokens';
import { pickedRing, skin } from '../../../../design/window-skin';
import { roleFont } from '../../../../design/text-weight';
import { useT } from '../../../../../i18n/context';
import { takeWait, versionSrc, type StylizeVersion } from '../../../../../editor/live/stylize-versions';
import {
  CUSTOM_DIRECTION_ID, PROC_PACK_META, readNeuralWait, type NeuralWait, type StylizeDirection,
} from '../../../../../pipelines/stylize/facts';
import { useScrollRow } from '../../../../primitives/scroll/use-scroll-row';
import { Spinner } from '../../../../primitives/marks/Spinner';
import { ProgressRing } from '../../../../primitives/marks/ProgressRing';
import { entering } from './stylize-parts';
import { DirectionSample, directionRow } from './DirectionBooklet';
import { amplitude, cssMotion, followToward, frameDt, framerMotion, NO_MOTION } from '../../../../design/motion';
import { useInteractionProfiles } from '../../../../design/input-mode';

/** How many slots stand in view; the row scrolls once the session has made more. */
const SLOTS = 6;

export function VersionShelf({ aspect, versions, selectedId, running, originalSrc, onTry, onPick, onRetire, enterIndex = 0 }: {
  /** The pictured map's own ratio, which every slot is drawn at. */
  aspect: number;
  versions: readonly StylizeVersion[];
  selectedId: string | null;
  /** The direction of the take being made, as its job started; null while none is. */
  running: StylizeDirection | null;
  originalSrc: string | null;
  /** Shows a picture on the canvas without keeping it. `null` puts the kept one back. */
  onTry: (key: string | null) => void;
  onPick: (id: string | null) => void;
  onRetire: (id: string) => void;
  /** Where the shelf stands in its page's arrival order. */
  enterIndex?: number;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  // Tries the original on the canvas while its card is reached for, and puts the kept picture back after.
  const tryOriginal = useReveal({ onChange: (shown) => onTry(shown ? 'original' : null) }).bind;
  const painting = running !== null;
  // What the loader's leave should say: a job that minted hands its exact spot to the take (the
  // slot collapses on the same frame, so the take pops where the waiting card stood); a job that
  // ended with nothing folds shut like a retired card, since there is nothing to hand the spot to.
  const jobStartLen = useRef(versions.length);
  const wasRunning = useRef(painting);
  if (painting && !wasRunning.current) jobStartLen.current = versions.length;
  wasRunning.current = painting;
  const minted = versions.length > jobStartLen.current;
  const ghosts = Math.max(0, SLOTS - versions.length - 1 - (painting ? 1 : 0));
  const scrollRef = useRef<HTMLDivElement>(null);
  // A mouse over the shelf has only vertical notches; they drive the row's own travel.
  const row = useScrollRow(scrollRef, { zoom: useSurfaceZoom(), bleed: SHELF_BLEED, pointerEvents: 'auto' });

  // A card the row just gained (a finished take, or the one painting) belongs in view without a
  // hand on the scrollbar. Only growth scrolls: a retire must not yank the row to its end while
  // the eye is on the cards around the gap.
  const occupied = versions.length + (painting ? 1 : 0);
  const prevOccupied = useRef(occupied);
  useEffect(() => {
    const grew = occupied > prevOccupied.current;
    prevOccupied.current = occupied;
    if (!grew) return;
    const el = scrollRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ left: el.scrollWidth, behavior: reduced ? 'auto' : 'smooth' });
  }, [occupied, reduced]);

  return (
    <motion.div
      {...entering(enterIndex)}
      ref={scrollRef}
      data-testid="stylize-shelf-scroll"
      className="pw-noscroll"
      style={{ ...shelfRow, ...row }}
   >
      <div style={{ ...slotBox, position: 'relative' }}>
        <ActionButton
          aria-label={t('stylize.original')}
          onClick={() => onPick(null)}
          {...tryOriginal}
          style={cardStyle(aspect, selectedId === null, originalSrc)}
       >
          <span style={tagStyle}>{t('stylize.original')}</span>
        </ActionButton>
      </div>

      {/* One presence list holds the cards and the painting slot. `custom` carries whether the
          job minted, read by the loader's exit at the moment it leaves. */}
      <AnimatePresence initial={false} custom={minted}>
        {([...versions, ...(running !== null ? [{ painting: running }] : [])]).map((entry) => {
          if ('painting' in entry) {
            return <PaintingCard key="painting" aspect={aspect} direction={entry.painting} reduced={reduced} />;
          }
          return (
            <VersionCard key={entry.id} aspect={aspect} version={entry} picked={selectedId === entry.id} reduced={reduced}
              onTry={onTry} onPick={onPick} onRetire={onRetire} />
          );
        })}
      </AnimatePresence>

      {Array.from({ length: ghosts }, (_, i) => (
        // A ghost the row just regained fades in where the fold left room, instead of popping.
        <motion.div
          key={`ghost-${i}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.55 }}
          transition={framerMotion('stylize.shelf.settle')}
          style={{ ...slotBox, ...slotStyle(aspect) }}
        />
      ))}
    </motion.div>
  );
}

/** One take's slot: its card, and the retire square the slot's reveal shows (in touch mode, the
 *  kept card's too). */
function VersionCard({ aspect, version, picked, reduced, onTry, onPick, onRetire }: {
  aspect: number;
  version: StylizeVersion;
  picked: boolean;
  reduced: boolean;
  onTry: (key: string | null) => void;
  onPick: (id: string | null) => void;
  onRetire: (id: string) => void;
}) {
  const t = useT();
  const profiles = useInteractionProfiles();
  const chrome = useSurfaceZoom();
  const slot = useReveal();
  const retireName = useNameReveal(t('stylize.retire'));
  const tryIt = useReveal({ onChange: (shown) => onTry(shown ? version.id : null) }).bind;
  const retirable = slot.shown || (slot.touch && picked);
  const custom = version.direction === CUSTOM_DIRECTION_ID;
  const label = t('stylize.version_label', { n: version.no });
  return (
    <motion.div
      initial={{ opacity: 0, scale: 1 - amplitude('stylize.card.enter') }}
      animate={{ opacity: 1, scale: 1 }}
      // The slot folds shut while the picture fades: flex reflow carries every survivor
      // continuously (no transform compensation to disagree with the scroller), the row's
      // scrollWidth shrinks smoothly instead of clamping at a scrolled end, and the flex
      // gap collapses because it is the slot's own margin. Reduced motion takes the fade
      // alone and lets the reflow land in one step.
      exit={reduced
        ? { opacity: 0, transition: framerMotion('stylize.shelf.retire') }
        : {
            opacity: 0,
            scale: 1 - amplitude('stylize.card.enter'),
            flexBasis: 0,
            marginRight: 0,
            transition: {
              ...framerMotion('stylize.shelf.retire'),
              flexBasis: framerMotion('stylize.shelf.settle'),
              marginRight: framerMotion('stylize.shelf.settle'),
            },
          }}
      transition={framerMotion('stylize.card.enter')}
      {...slot.bind}
      style={{ ...slotBox, position: 'relative' }}
   >
      <ActionButton
        aria-label={label}
        {...(custom && version.prompt ? { title: version.prompt } : {})}
        onClick={() => onPick(version.id)}
        {...tryIt}
        style={cardStyle(aspect, picked, versionSrc(version))}
     >
        <span style={tagStyle}>
          {label}
          {custom ? <i aria-label={t('stylize.edit_prompt')} style={{ fontStyle: 'normal' }}> ✎</i> : null}
        </span>
      </ActionButton>
      <motion.button
        type="button"
        {...retireName.bind}
        aria-label={t('stylize.retire')}
        onClick={() => onRetire(version.id)}
        // The square is revealed by the card's reach and answers the pointer with its own
        // growth: both are hover feedback, so both run on the house affordance's own spring.
        // While hidden it must not take the pointer either, or the card's corner would
        // delete a take the hand was only reaching to pick.
        animate={{ opacity: retirable ? 1 : 0 }}
        whileHover={profiles.tile.whileHover}
        whileTap={profiles.tile.whileTap}
        transition={profiles.tile.transition}
        style={{ ...retireStyle, pointerEvents: retirable ? 'auto' : 'none' }}
     >
        {/* The cross is drawn, not typed: the Latin face has no U+2715, and a fallback
            font's glyph lands off-center in an 18px circle. */}
        <span aria-hidden style={crossArm(45)} />
        <span aria-hidden style={crossArm(-45)} />
        {/* In the card's corner, so it grows into the card rather than past the shelf's clipped edges. */}
        <TouchReach w={RETIRE} h={RETIRE} zoom={chrome} sides={{ top: false, right: false }} />
        {retireName.bubble}
      </motion.button>
    </motion.div>
  );
}

/**
 * The slot for a job in flight and the running state's one loading indicator: the direction's own
 * sample, faint under the veil, with a spinner over it and no words. It is the direction the job
 * started with, so picking another in the list meanwhile leaves the card as it is. An on-device take's
 * card trades the spinner for a ring while its share is known (`readNeuralWait`); every other take
 * keeps the spinner alone.
 */
function PaintingCard({ aspect, direction, reduced }: { aspect: number; direction: StylizeDirection; reduced: boolean }) {
  const t = useT();
  const onDevice = PROC_PACK_META.some((pack) => pack.id === direction && pack.neural);
  const wait = useSyncExternalStore(takeWait.subscribe, takeWait.get, takeWait.get);
  const { ring, arc } = useWaitReading(onDevice ? wait : null, reduced);
  return (
    <motion.div
      role="progressbar"
      aria-label={t('stylize.painting', { name: t(directionRow(direction).nameKey) })}
      {...(ring === null ? {} : { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(ring * 100) })}
      initial={{ opacity: 0, scale: 1 - amplitude('stylize.painting.enter') }}
      animate={{ opacity: 1, scale: 1 }}
      transition={framerMotion('stylize.painting.enter', reduced)}
      variants={{
        // A minted take stands where this card stood: the slot collapses on the leave's first
        // frame so the take pops in place, never one slot over sliding back.
        exit: (mintedJob: boolean) => mintedJob || reduced
          ? { opacity: 0, flexBasis: 0, marginRight: 0, transition: NO_MOTION }
          : { opacity: 0, flexBasis: 0, marginRight: 0, transition: framerMotion('stylize.shelf.settle') },
      }}
      exit="exit"
      style={{ ...slotBox, ...slotStyle(aspect), position: 'relative', overflow: 'hidden' }}>
      <DirectionSample id={direction} style={sampleFill} />
      {/* The veil carries the slot's hairline, which the sample covers. */}
      <span aria-hidden style={veilStyle}>
        {onDevice ? <WaitIndicator ring={ring !== null} arc={arc} reduced={reduced} /> : <Spinner size={PAINTING_INDICATOR} color={skin.ink} />}
      </span>
    </motion.div>
  );
}

/** The on-device card's indicator: the ring (drawn at `arc`) and the spinner trading places in one spot. */
function WaitIndicator({ ring, arc, reduced }: { ring: boolean; arc: number; reduced: boolean }) {
  const swap = framerMotion('stylize.wait.swap', reduced);
  return (
    <span style={stackStyle}>
      <motion.span style={stackItem} initial={false} animate={{ opacity: ring ? 0 : 1 }} transition={swap}>
        <Spinner size={PAINTING_INDICATOR} color={skin.ink} />
      </motion.span>
      <motion.span style={stackItem} initial={false} animate={{ opacity: ring ? 1 : 0 }} transition={swap}>
        <ProgressRing value={arc} size={PAINTING_INDICATOR} color={skin.ink} />
      </motion.span>
    </span>
  );
}

/** Where the card's ring stands for `wait` now (null where the spinner stands in for it), redrawn each
 *  frame while a wait stands, and where its arc stands: it follows the reading on `stylize.wait.ring`,
 *  lands on it at once under reduced motion or where the ring has just appeared, and holds while the
 *  spinner stands in for the ring. */
function useWaitReading(wait: NeuralWait | null, reduced: boolean): { ring: number | null; arc: number } {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const arc = useRef(0);
  const ringShown = useRef(false);
  useEffect(() => {
    if (!wait) return undefined;
    let frame = 0;
    let last: number | undefined;
    let drawn = '';
    const tick = (at: number) => {
      const ring = readNeuralWait(wait, performance.now(), reduced);
      if (ring !== null) {
        arc.current = reduced || !ringShown.current ? ring : followToward(arc.current, ring, frameDt(last, at), 'stylize.wait.ring');
      }
      ringShown.current = ring !== null;
      last = at;
      const now = ring === null ? 'spinner' : arc.current.toFixed(3);
      if (now !== drawn) { drawn = now; redraw(); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [wait, reduced]);
  if (!wait) return { ring: null, arc: arc.current };
  const ring = readNeuralWait(wait, performance.now(), reduced);
  const fresh = ring !== null && (reduced || !ringShown.current);
  return { ring, arc: fresh ? ring : arc.current };
}

/** Clip room around the row for the cards' hover growth and the chosen ring (drawn 2.5px outside a
 *  card), handed back by the margin so the row keeps its footprint. */
const SHELF_BLEED = 8;

/** The row itself: up to six slots in view, the rest reachable sideways with the edge fades and no bar. */
const shelfRow: CSSProperties = {
  flex: 'none',
  display: 'flex',
};

/** The narrowest a slot stands, in css px: room for a card's tag ("Original") in every locale, so a
 *  narrow row shows fewer slots and scrolls rather than cutting the tag. */
const SLOT_MIN = 96;

/** One slot's footprint in the row: six fit the visible width, gaps included, unless that would be
 *  narrower than `SLOT_MIN`. The gap is
 *  the slot's own right margin (not the row's `gap`) so a retiring slot folds its gap shut with it. */
const slotBox: CSSProperties = {
  flex: `0 0 max(calc((100% - 48px) / 6), ${SLOT_MIN}px)`,
  minWidth: 0,
  marginRight: 8,
};

/** The slot's edge, drawn inside it, which keeps an empty slot drawn. */
const HAIRLINE = `inset 0 0 0 1.5px ${skin.line}`;

/** One slot of the sheet: the map's ratio, and its hairline. */
const slotStyle = (aspect: number): CSSProperties => ({
  width: '100%',
  aspectRatio: String(aspect),
  borderRadius: radii.md,
  boxShadow: HAIRLINE,
});

function cardStyle(aspect: number, picked: boolean, src: string | null): CSSProperties {
  return {
    ...slotStyle(aspect),
    position: 'relative',
    display: 'block',
    padding: 0,
    border: 'none',
    overflow: 'hidden',
    background: skin.plate,
    cursor: cursors.clickable,
    transition: cssMotion('stylize.select.ring', ['box-shadow']),
    ...(src ? { backgroundImage: `url(${src})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
    // The unpicked ring is the picked one at zero width rather than the slot's own hairline alone:
    // a shadow list that changes length cannot be interpolated, so the ring would land in one frame.
    boxShadow: `${HAIRLINE}, ${pickedRing(picked)}`,
  };
}

/** The painting card's indicator diameter, in css px, sized for the narrowest slot. */
const PAINTING_INDICATOR = 30;

const stackStyle: CSSProperties = { display: 'grid', placeItems: 'center' };
const stackItem: CSSProperties = { gridArea: '1 / 1', display: 'block' };

/** A sample at its own ratio filling a slot at the map's, cropped rather than stretched. */
const sampleFill: CSSProperties = {
  position: 'absolute', inset: 0, width: '100%', height: '100%', aspectRatio: 'auto', objectFit: 'cover',
};

const veilStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  borderRadius: radii.md,
  background: VEIL,
  boxShadow: HAIRLINE,
};

/** A tag longer than `SLOT_MIN` allows ends in an ellipsis; the card's name carries the whole label. */
const tagStyle: CSSProperties = {
  position: 'absolute',
  left: 4,
  bottom: 4,
  maxWidth: 'calc(100% - 8px)',
  boxSizing: 'border-box',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  ...roleFont('small'),
  color: skin.plate,
  background: inkTint(0.66),
  borderRadius: radii.sm,
  padding: '2px 6px',
  pointerEvents: 'none',
};

/** The retire square's side, in the window's px. */
const RETIRE = 18;

const retireStyle: CSSProperties = {
  position: 'absolute',
  right: 3,
  top: 3,
  width: RETIRE,
  height: RETIRE,
  border: 'none',
  borderRadius: '50%',
  background: DANGER_SURFACE,
  display: 'grid',
  placeItems: 'center',
  cursor: cursors.clickable,
};

/** One arm of the drawn cross, centred in the square. */
function crossArm(deg: number): CSSProperties {
  return {
    position: 'absolute',
    left: 4.5,
    top: 8.2,
    width: 9,
    height: 1.6,
    borderRadius: radii.hair,
    background: DANGER_INK,
    transform: `rotate(${deg}deg)`,
  };
}
