import { effectiveCombo } from '../../../state/keymap/resolve';
import { prettyCombo } from '../../../platform/input/combo';
import { useKeybinds } from '../../../state/keymap/store';
/**
 * The shell's speech bubbles, one at a time in the ladder's order (`state/greetings.ts:menuBubble`):
 * the region-load notice, a pointer to Help as the tour ends, on a touch device the invitation into
 * immersive mode, and the first time the object shelf's brush button stands usable, a pointer to it
 * (UI-57). All wait behind the splash, the tour and any open window; only the brush pointer is
 * remembered, once per browser.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { useLayoutShape, useTouchMode } from '../../design/input-mode';
import { useArrivalStanding } from '../../session/arrival-standing';
import { useFullscreen } from '../../primitives/use-fullscreen';
import { entersImmersiveItself } from '../../../platform/device/installed-immersive';
import { tourSettled } from '../../../state/tour-offer';
import { SpeechBubble } from './SpeechBubble';
import { brushHintOwed, bubblesReleased, markBrushHintSeen, menuBubble, subscribeBrushHint } from '../../../state/greetings';
import { useShelfBrushStanding } from '../../session/shelf-brush-standing';
import { useReadingT } from '../../session/use-reading';
import { pressCommand } from '../../../editor/commands/run';

export function MenuBubbles({ splashActive }: { splashActive: boolean }) {
  const t = useT();
  const read = useReadingT();
  const loadDue = useEditorStore((s) => s.loadLimitNotice);
  const dismissLoad = useEditorStore((s) => s.dismissLoadLimitNotice);
  const touch = useTouchMode();
  const overrides = useKeybinds(s => s.overrides);
  const helpCombo = effectiveCombo(overrides, 'app.whats_this');
  const fullscreen = useFullscreen();
  const tourRunning = useEditorStore((s) => s.tourRunning);
  const [helpDue, setHelpDue] = useState(false);
  const [immersiveDone, setImmersiveDone] = useState(false);
  const brushOwed = useSyncExternalStore(subscribeBrushHint, brushHintOwed);
  const brushStanding = useShelfBrushStanding();
  const brushBarOpen = useEditorStore((s) => s.objectBrushBar);
  const openBrushBar = useEditorStore((s) => s.setObjectBrushBar);

  // The Help hint is owed by a tour that has just ended; settled during render so no other bubble
  // mounts in the commit between.
  const [seenRunning, setSeenRunning] = useState(tourRunning);
  if (seenRunning !== tourRunning) {
    setSeenRunning(tourRunning);
    if (seenRunning && !tourRunning) setHelpDue(true);
  }

  // Upright, the arrival notice spans the band a bubble from the menu points into, and in touch mode
  // both draw at a fingertip's size, which leaves no room beside it; they wait for it.
  const upright = useLayoutShape() === 'portrait';
  const arrivalStanding = useArrivalStanding();
  const arrivalCovers = (upright || touch) && arrivalStanding;
  const settledTour = tourSettled();
  const released = useEditorStore((s) => bubblesReleased(s, { splashActive, tourSettled: settledTour }, arrivalCovers));
  // The bubbles look one task after the release, as the arrival notice does: a window that opens
  // in the same commit's effects is up before they do.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!released) { setSettled(false); return undefined; }
    const timer = setTimeout(() => setSettled(true), 0);
    return () => clearTimeout(timer);
  }, [released]);
  // An installed app that enters on its own needs no invitation.
  const invited = !entersImmersiveItself();
  const speaking = released && settled ? menuBubble({
    load: loadDue,
    help: helpDue,
    immersive: !immersiveDone && touch && fullscreen.available && !fullscreen.active && invited,
    brush: brushOwed && brushStanding && !brushBarOpen,
  }) : null;

  const openLoad = useCallback(() => pressCommand('window.open', { window: 'regionLoad' }), []);
  const openHelp = useCallback(() => pressCommand('app.help'), []);
  const closeHelp = useCallback(() => setHelpDue(false), []);
  const closeImmersive = useCallback(() => setImmersiveDone(true), []);
  const enterImmersive = useCallback(() => pressCommand('view.fullscreen'), []);
  const actBrush = useCallback(() => openBrushBar(true), [openBrushBar]);
  const closeBrush = markBrushHintSeen;

  return (
    <AnimatePresence>
      {speaking === 'load' && <SpeechBubble key="load" anchor="load" text={t('load.disabled_bubble')} onAct={openLoad} onClose={dismissLoad} />}
      {speaking === 'help' && <SpeechBubble key="help" anchor="menu" text={helpCombo && !touch ? t('hint.help', { shortcut: prettyCombo(helpCombo) }) : t('hint.help_touch')} onAct={openHelp} onClose={closeHelp} />}
      {speaking === 'immersive' && <SpeechBubble key="immersive" anchor="menu" text={t('immersive.bubble')} onAct={enterImmersive} onClose={closeImmersive} />}
      {speaking === 'brush' && <SpeechBubble key="brush" anchor="shelf-brush" text={read('objects.brush_bubble')} onAct={actBrush} onClose={closeBrush} prefer="above" anchorPresses />}
    </AnimatePresence>
  );
}
