/*
 * Offers the last saved session from the generation shelf. The card restores immediately; the visible
 * countdown (under the card on the wide shelf, round the resume pill upright, where the picture spans
 * the panel) is the editor's clock (`editor/opening/restore-clock.ts`), which this surface holds while it is
 * covered, leaving, hovered or focused through either action. Its answers are commands; a picture of
 * it answers nothing and runs no clock. Upright the offer never
 * scrolls: its picture is the part that yields to the bar's room, down to a generation candidate's
 * height, and what still stands taller covers the column (`useBarSurface`'s `overColumn`).
 */
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { mapEdgeAttr } from '../../../chrome/on-map/map-edge';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { renderThumbnail } from '../../../../view/map2d/capture/thumbnail';
import { MAP_PICTURE_ASPECT, MAP_PICTURE_LONG_SIDE } from '../../../../editor/opening/map-library';
import { useT } from '../../../../i18n/context';
import { pressCommand } from '../../../../editor/commands/run';
import { RESTORE_AFTER_MS } from '../../../../editor/opening/restore-clock';
import { holdRestoreDeadline, restoreDeadline, showRestoreDeadline, stopRestoreDeadline, subscribeRestoreDeadline, restoreOfferHeldElsewhere, restoreOfferKeptPicture, restoreReadNote, startAfterUnleftVisit, subscribeRestoreOffer, subscribeStartAfterUnleftVisit } from '../../../../editor/opening/restore';
import type { OpeningReadNote } from '../../../../io/storage/facts';
import type { I18nKey } from '../../../../i18n/keys';
import { useUiPreview } from '../../../design/preview';
import { timedHint } from '../../../chrome/timed-hint';
import type { GridState } from '../../../../core/model/types';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { TimedButton } from '../../../primitives/controls/TimedButton';
import { TouchReach } from '../../../primitives/controls/TouchReach';
import { useFrameZoom } from '../../use-frame-zoom';
import { ScaleProvider } from '../../../design/scale';
import { btnReset, cursors, radii } from '../../../design/styles';
import { ACTIVE, ON_DARK, PLATE, PLATE_INK, rgbaOf } from '../../../design/tokens';
import { roleSize } from '../../../design/text-weight';
import { EDGE, SHELF_SCALE, SHELF_TABS, UPRIGHT_SPACE } from '../../units';
import { MOTIONS } from '../../../design/motion/registry';
import { useBeat, useTransition, useMotionAllowed } from '../../../design/motion/use-motion';
import { BarText } from '../bar-atoms';
import { CardFace } from '../shelf/CandidateCard';
import { CARD, GAP, PAD, STRIP, cardHeight } from '../shelf/shelf-card';
import { useFrameLayout } from '../../frame-layout';
import { PanelTone, UPRIGHT_FOOT, useBarSurface } from '../upright/bar-panel';
import { useObservedSize } from '../../../primitives/render/use-observed-size';
import { laidOutHeight } from '../../../design/visual-rect';
import { LANDSCAPE_BAR } from '../../frame-plan';

/** The rule over the mode tiles closing the upright offer, on the dark plate. */
const DIVIDER = rgbaOf(ON_DARK, 0.12);

/** Restored-map card scale relative to a generation candidate. */
const CARD_SCALE = 1.5;

/** Aligns the restore card with the generation candidates' foot line, in CSS pixels. */
const CARD_FOOT = PAD.bottom + STRIP.h + STRIP.gap;

/** Gap between the picture and copy, in CSS pixels. */
const COLUMN_GAP = GAP.strip;

/** Restore-action pill dimensions derived from the shelf's text controls. */
const ANSWER = { h: SHELF_TABS.field, padX: SHELF_TABS.padX, gap: GAP.sliderPart } as const;

/** Maximum body-copy measure in ems. */
const BODY_MEASURE = 30;

/** Thumbnail long edge in device pixels, with enough resolution for high-density screens. */
const SHOT_PX = 1024;

/** Steps per unit of the upright picture's aspect that retake its photograph. */
const ASPECT_STEPS = 10;

/** Motion amplitudes are owned by the shared choreography registry. */
const CARD_RISE = MOTIONS['restore.card.arrive'].amplitude;
const WORDS_RISE = MOTIONS['restore.words.arrive'].amplitude;
const LEAVE_DROP = MOTIONS['restore.offer.leave'].amplitude;

/** The wait before the saved session restores by itself, in seconds, as the hint says it. */
const RESTORE_AFTER_S = RESTORE_AFTER_MS / 1000;

/** The line that tells what the start could not read, in place of the offer's own. */
const READ_NOTES: Record<OpeningReadNote, I18nKey> = {
  newest: 'restore.note_newest_unread', saved: 'restore.note_saved_unread', earlier: 'restore.note_earlier_unread',
};

interface RestoreShelfProps {
  /** The saved map, for its photograph; null where Welcome back stands with the read note alone. */
  state: GridState | null;
  /** Whether the boot splash covers the offer and holds its countdown. */
  splashActive?: boolean;
}

export function RestoreShelf(props: RestoreShelfProps) {
  return (
    <ScaleProvider value={SHELF_SCALE}>
      <RestoreShelfBody {...props} />
    </ScaleProvider>
  );
}

function RestoreShelfBody({ state, splashActive = false }: RestoreShelfProps) {
  const t = useT();
  const present = useIsPresent();
  const alone = state === null;
  // A picture of the offer answers nothing and leaves the page's clock alone.
  const live = !useUiPreview();
  const [shot, setShot] = useState<string | null | undefined>(undefined);
  /** The picture is the one the browser keeps of the map, in that picture's own shape. */
  const [kept, setKept] = useState(false);
  /** The map's notes alone, in the kept picture's frame, which carries none. */
  const [notes, setNotes] = useState<string | null>(null);
  /** Holds the countdown while an answer or the picture is hovered, or an answer is focused. */
  const [overAnswer, setOverAnswer] = useState(false);
  const deadline = useSyncExternalStore(subscribeRestoreDeadline, restoreDeadline);
  const resting = !present || overAnswer || splashActive;
  const restingNow = useRef(resting);
  restingNow.current = resting;
  // Each showing starts the clock whole, held from its first frame by whatever holds it then.
  useEffect(() => (live && !alone ? showRestoreDeadline(restingNow.current) : undefined), [live, alone]);
  useEffect(() => { if (live && !alone) holdRestoreDeadline(resting); }, [live, alone, resting]);
  const onRestore = () => { if (live) pressCommand('session.restore'); };
  const onDismiss = () => { if (live) pressCommand('session.decline_restore'); };
  // Keyboard focus on the control that carries the clock declines its self-press.
  const stopClock = () => { if (live) stopRestoreDeadline(); };
  const arriving = useMotionAllowed('restore.offer.arrive');
  const plinth = useBeat('restore.offer', 'plinth');
  const cardBeat = useBeat('restore.offer', 'card');
  const wordsBeat = useBeat('restore.offer', 'words');
  const answersBeat = useBeat('restore.offer', 'answers');
  const leaving = useTransition('restore.offer.leave');
  const layout = useFrameLayout();
  const zoom = useFrameZoom();
  const edgeLeft = layout?.edgeLeft ?? EDGE;
  const edgeRight = layout?.edgeRight ?? EDGE;
  /** A generation candidate's height, the least the upright picture yields to. */
  const candidateH = cardHeight((layout?.bar ?? LANDSCAPE_BAR).tabsTop);
  const column = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  /** Upright, the offer's height besides its picture, padding included, in frame px; null until measured. */
  const [rest, setRest] = useState<number | null>(null);
  // Upright, the offer is the dark panel the bar raises: it draws no band and stacks its parts on the
  // bar's spacing scale, the divider over the mode tiles closing its foot. It claims all it holds with
  // the picture at its least, and covers the column rather than scrolling where that passes the room.
  const { upright, bar, root, reveal, band, content } = useBarSurface('dark', {
    top: UPRIGHT_SPACE.pad, foot: UPRIGHT_FOOT, overColumn: true,
    ...(rest === null ? {} : { least: rest + (alone ? 0 : candidateH) }),
  });
  useObservedSize(
    () => (upright ? column.current : null),
    // Read unrounded: the picture sizes from `rest`, and rounded reads can disagree by a px as it resizes.
    ([box]) => {
      const pictured = picture.current ? laidOutHeight(picture.current) : 0;
      if (box && (alone || picture.current)) setRest(UPRIGHT_SPACE.pad + UPRIGHT_FOOT + laidOutHeight(box) - pictured);
    },
    [upright],
  );
  const fullH = candidateH * CARD_SCALE;
  // Upright, the picture takes what the room leaves the rest of the offer, up to its full height.
  const cardH = upright && rest !== null && bar.room !== undefined
    ? Math.max(candidateH, Math.min(fullH, bar.room - rest))
    : fullH;
  const bare = upright && layout !== null;
  // Upright, the picture alone spans the panel's width at the shelf card's height.
  const cardW = bare ? layout.width - edgeLeft - edgeRight : (cardH * CARD.w) / CARD.h;
  // Rounded so a resize only retakes the photograph once its shape visibly changes.
  const aspect = bare ? Math.round((cardW / cardH) * ASPECT_STEPS) / ASPECT_STEPS : CARD.pic.w / CARD.pic.h;

  // A picture built for this card has the shape `aspect` and covers the frame, which upright is the
  // card's own box and seldom of exactly that shape: the kept picture stands in the box that one
  // fills, so its map is as large and stands where the built picture's would.
  const frameAspect = bare ? cardW / cardH : aspect;
  const keptIn = { w: Math.max(1, aspect / frameAspect), h: Math.max(1, frameAspect / aspect) };

  // A start after a visit that ended without a leave says so in place of the offer's own line. The
  // card keeps that standing once it has it: the start's ends as the offer is answered, while the
  // card is still leaving, and a card that then read it would build the map's picture after all.
  const standsUnleft = useSyncExternalStore(subscribeStartAfterUnleftVisit, startAfterUnleftVisit) === 'offer';
  const [stoodUnleft, setStoodUnleft] = useState(standsUnleft);
  if (standsUnleft && !stoodUnleft) setStoodUnleft(true);
  const unleft = standsUnleft || stoodUnleft;

  useEffect(() => {
    // The picture the browser keeps of the offered save stands for the one this card would draw.
    // After such an end the whole map is not built again for a picture: the card shows what is
    // kept, or none.
    if (state === null) return undefined;
    const stored = restoreOfferKeptPicture();
    setKept(stored !== null);
    if (stored === null && unleft) { setNotes(null); setShot(null); return undefined; }
    let dropped = false;
    void (async () => {
      // A kept picture carries no notes: the map's are drawn alone in that picture's frame and laid
      // over it, the two arriving as one picture, and notes that cannot be drawn leave the kept
      // picture alone. Any other picture is rendered at the card's own aspect, so it fills its box
      // without letterboxing.
      const drawn = stored !== null
        ? await renderThumbnail(state, MAP_PICTURE_LONG_SIDE, { aspect: MAP_PICTURE_ASPECT, only: 'notes' }).catch(() => null)
        : await renderThumbnail(state, SHOT_PX, { aspect });
      if (dropped) return;
      setNotes(stored !== null ? drawn : null);
      setShot(stored ?? drawn);
    })();
    return () => { dropped = true; };
  }, [state, aspect, unleft]);

  // The accessible name includes the offer because aria-label replaces descendant text.
  // What the start could not read stands in the offer's own line, kept while the card leaves.
  const readNote = useSyncExternalStore(subscribeRestoreOffer, restoreReadNote);
  const [stoodNote, setStoodNote] = useState(readNote);
  if (readNote !== null && readNote !== stoodNote) setStoodNote(readNote);
  const note = readNote ?? stoodNote;
  // A map another tab has open says so, and that Resume moves its editing here.
  const elsewhere = useSyncExternalStore(subscribeRestoreOffer, restoreOfferHeldElsewhere);
  const bodyKey: I18nKey = note ? READ_NOTES[note] : elsewhere ? 'restore.held_note' : unleft ? 'restore.unleft_note' : 'restore.body';
  const body = t(bodyKey);
  // The line crossfades in place once its wording has changed on screen, never as the offer arrives.
  const [shownKey, setShownKey] = useState(bodyKey);
  const [reworded, setReworded] = useState(false);
  if (bodyKey !== shownKey) {
    setShownKey(bodyKey);
    setReworded(true);
  }
  const lineFade = useTransition('control.fade');
  const offerName = t('restore.aria', { title: t('restore.title'), body, resume: t('restore.resume') });
  /** The countdown that resumes on its own: the card's stadium on the wide shelf, the resume pill's
   *  ring upright, where the picture stands alone. */
  const clock = {
    after: RESTORE_AFTER_S,
    hint: timedHint(t, RESTORE_AFTER_S),
    // The glide runs only while the clock does; held, the ring stands at what is spent.
    external: live
      ? { fraction: deadline.spentMs / RESTORE_AFTER_MS, stopped: deadline.stopped, ...(deadline.running ? { spanMs: RESTORE_AFTER_MS } : {}) }
      : { fraction: 0 },
    onPress: onRestore,
    onStop: stopClock,
    ring: ACTIVE,
    'aria-label': offerName,
  };
  const cardStyle: CSSProperties = { ...btnReset, position: 'relative', width: cardW, height: cardH, pointerEvents: 'auto', cursor: cursors.clickable, padding: 0 };
  // Upright, the two answers share the row's width.
  const answerFill = upright ? { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' } : {};
  const resumeStyle: CSSProperties = {
    ...btnReset, position: 'relative', cursor: cursors.clickable, borderRadius: radii.pill,
    height: ANSWER.h, padding: `0 ${ANSWER.padX}px`, background: ACTIVE,
  };
  const cardPart = (
    <motion.div
      ref={picture}
      initial={arriving ? { opacity: 0, y: CARD_RISE } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={cardBeat}
      // Flex layout avoids inline descender space below the card.
      style={{ display: 'flex', flex: '0 0 auto' }}
      // On the wide shelf the card carries the clock, which a pointer resting on it holds.
      {...(bare ? {} : { onPointerEnter: () => setOverAnswer(true), onPointerLeave: () => setOverAnswer(false) })}
    >
      {bare ? (
        // The picture duplicates the fully labelled resume pill and is removed from keyboard and a11y order.
        <ActionButton
          interaction="action" aria-hidden tabIndex={-1} data-testid="restore-card" onClick={onRestore} style={cardStyle}
          onPointerEnter={() => setOverAnswer(true)} onPointerLeave={() => setOverAnswer(false)}
        >
          <CardFace shot={shot} waited bare whole={kept} wholeIn={keptIn} over={notes} />
        </ActionButton>
      ) : (
        <TimedButton {...clock} clock="stadium" data-testid="restore-card" style={cardStyle}>
          <CardFace shot={shot} waited whole={kept} over={notes} />
        </TimedButton>
      )}
    </motion.div>
  );
  const wordsPart = (
    <motion.div
      initial={arriving ? { opacity: 0, y: WORDS_RISE } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={wordsBeat}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start',
        gap: SHELF_TABS.underlineGap,
      }}
    >
      <BarText role="title" onMap align="left" weight={900}>
        {t('restore.title')}
      </BarText>
      {/* Sentence copy opts out of BarText's single-line control-label default. */}
      <div data-testid={unleft ? 'restore-unleft-note' : 'restore-body'} style={{ display: 'contents' }}>
        <BarText
          role="note"
          onMap
          align="left"
          style={{ whiteSpace: 'normal', maxWidth: upright ? undefined : roleSize('note') * BODY_MEASURE }}
        >
          <motion.span key={bodyKey} initial={reworded ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={lineFade}>
            {body}
          </motion.span>
        </BarText>
      </div>
    </motion.div>
  );
  const answersPart = (
    <motion.div
      initial={arriving ? { opacity: 0, y: WORDS_RISE } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={answersBeat}
      onPointerEnter={() => setOverAnswer(true)}
      onPointerLeave={() => setOverAnswer(false)}
      // React's bubbling focus events let either keyboard-focused action pause the countdown.
      onFocus={() => setOverAnswer(true)}
      onBlur={() => setOverAnswer(false)}
      style={{ display: 'flex', gap: ANSWER.gap, pointerEvents: 'auto', ...(upright ? { alignSelf: 'stretch' } : {}) }}
    >
      {alone ? null : bare ? (
        <TimedButton {...clock} clock="ring" data-testid="restore-resume" style={{ ...resumeStyle, ...answerFill }}>
          <BarText role="action" color={PLATE_INK} weight={900}>{t('restore.resume')}</BarText>
          <TouchReach zoom={zoom} />
        </TimedButton>
      ) : (
        // The visible resume pill duplicates the fully labelled card and is removed from keyboard and a11y order.
        <ActionButton interaction="action" aria-hidden tabIndex={-1} data-testid="restore-resume" onClick={onRestore} style={{ ...resumeStyle, ...answerFill }}>
          <BarText role="action" color={PLATE_INK} weight={900}>{t('restore.resume')}</BarText>
          <TouchReach zoom={zoom} />
        </ActionButton>
      )}
      <ActionButton
        interaction="action"
        data-testid="restore-fresh"
        onClick={onDismiss}
        style={{
          ...btnReset, position: 'relative', cursor: cursors.clickable, borderRadius: radii.pill,
          height: ANSWER.h, padding: `0 ${ANSWER.padX}px`, background: PLATE, ...answerFill,
        }}
      >
        <BarText role="action" color={PLATE_INK} weight={900}>{t('restore.fresh')}</BarText>
        <TouchReach zoom={zoom} />
      </ActionButton>
    </motion.div>
  );

  if (upright && layout) {
    return (
      <motion.div
        {...helpTargetAttr('save')}
        {...mapEdgeAttr('bottom')}
        {...root}
        // It rises with the band alone (the column's reveal), and fades as the band lets it go.
        exit={{ opacity: 0, transition: leaving }}
      >
        <PanelTone tone="dark">
          <motion.div ref={column} {...reveal} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: UPRIGHT_SPACE.row }}>
            {alone ? null : cardPart}
            {wordsPart}
            {answersPart}
            <div aria-hidden style={{ alignSelf: 'stretch', height: 1, background: DIVIDER }} />
          </motion.div>
        </PanelTone>
      </motion.div>
    );
  }

  return (
    <motion.div
      {...helpTargetAttr('save')}
      {...mapEdgeAttr('bottom')}
      initial={arriving ? { opacity: 0 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={arriving ? { opacity: 0, y: LEAVE_DROP, transition: leaving } : { opacity: 0, transition: leaving }}
      transition={plinth}
      {...root}
    >
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
        {band}

        {/* Flow layout lets the offer establish the band's height from the shared card foot line. */}
        <div
          {...content.start}
          style={{
            position: 'relative', width: '100%', boxSizing: 'border-box',
            paddingLeft: PAD.side, paddingRight: PAD.right, paddingBottom: CARD_FOOT,
            display: 'flex', alignItems: 'flex-end', gap: COLUMN_GAP,
          }}
        >
          {alone ? null : cardPart}

          {/* Copy and actions share one reading-order column beside the picture; with none, they keep
              the picture's height and stand where they stand beside it, clear of the band below. */}
          <div
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start',
              gap: GAP.row, minHeight: cardH,
            }}
          >
            {wordsPart}
            {answersPart}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
