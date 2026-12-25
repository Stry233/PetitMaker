import { effectiveCombo } from '../../../state/keymap/resolve';
import { prettyCombo } from '../../../platform/input/combo';
import { useKeybinds } from '../../../state/keymap/store';
/**
 * The shell's speech bubbles, one at a time in the ladder's order (`state/onboarding/greetings.ts:menuBubble`):
 * the region-load notice, a pointer to Help as the tour ends, on a touch device the invitation into
 * immersive mode, how a walking view of the 3D map is driven as it opens, and the first time the
 * object shelf's brush button stands usable, a pointer to it (UI-57). All wait behind the splash, the tour and any open window; only the brush pointer is
 * remembered, once per browser.
 */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { useLayoutShape, useTouchMode } from '../../design/input-mode';
import { useGreetings } from '../../session/readings/use-greetings';
import { useFullscreen } from '../../primitives/media/use-fullscreen';
import { entersImmersiveItself } from '../../../platform/device/install/installed-immersive';
import { SpeechBubble } from './SpeechBubble';
import { brushHintOwed, markBrushHintSeen, menuBubble, subscribeBrushHint } from '../../../state/onboarding/greetings';
import { useShelfBrushStanding } from '../../session/standings/shelf-brush-standing';
import { useReadingT } from '../../session/readings/use-reading';
import { useSceneHint } from '../../session/readings/use-scene-hint';
import { MAP_HOST_ATTR } from '../../../view/interaction/map-wheel';
import { pressCommand } from '../../../editor/commands/run';

export function MenuBubbles() {
  const t = useT();
  const read = useReadingT();
  const loadDue = useEditorStore((s) => s.loadLimitNotice);
  const dismissLoad = useEditorStore((s) => s.dismissLoadLimitNotice);
  const farmPast = useEditorStore((s) => s.farmLimitNotice);
  const dismissFarm = useEditorStore((s) => s.dismissFarmLimitNotice);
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
  const scene = useSceneHint();

  // The Help hint is owed by a tour that has just ended; settled during render so no other bubble
  // mounts in the commit between.
  const [seenRunning, setSeenRunning] = useState(tourRunning);
  if (seenRunning !== tourRunning) {
    setSeenRunning(tourRunning);
    if (seenRunning && !tourRunning) setHelpDue(true);
  }

  // Whether the bubbles may speak is the greetings' order (`editor/greetings/sequence.ts`). Upright,
  // the arrival notice spans the band a bubble from the menu points into, and in touch mode both draw
  // at a fingertip's size, which leaves no room beside it; they wait for it.
  const upright = useLayoutShape() === 'portrait';
  const greetings = useGreetings();
  const released = greetings.bubbles && !((upright || touch) && greetings.arrival !== null);
  // An installed app that enters on its own needs no invitation.
  const invited = !entersImmersiveItself();
  const speaking = released ? menuBubble({
    load: loadDue,
    farm: farmPast !== null,
    help: helpDue,
    immersive: !immersiveDone && touch && fullscreen.available && !fullscreen.active && invited,
    scene: scene.hint !== null,
    brush: brushOwed && brushStanding && !brushBarOpen,
  }) : null;

  const openLoad = useCallback(() => pressCommand('window.open', { window: 'regionLoad' }), []);
  const openSettings = useCallback(() => pressCommand('window.open', { window: 'settings' }), []);
  const openHelp = useCallback(() => pressCommand('app.help'), []);
  const closeHelp = useCallback(() => setHelpDue(false), []);
  const closeImmersive = useCallback(() => setImmersiveDone(true), []);
  const enterImmersive = useCallback(() => pressCommand('view.fullscreen'), []);
  const actBrush = useCallback(() => pressCommand('objects.brush_bar', { on: true }), []);
  const closeBrush = markBrushHintSeen;

  return (
    <AnimatePresence>
      {speaking === 'load' && <SpeechBubble key="load" anchor="load" text={t('load.disabled_bubble')} onAct={openLoad} onClose={dismissLoad} />}
      {speaking === 'farm' && farmPast !== null && <SpeechBubble key="farm" anchor="menu" text={t('farm.limit_bubble', { level: farmPast })} onAct={openSettings} onClose={dismissFarm} />}
      {speaking === 'help' && <SpeechBubble key="help" anchor="menu" text={helpCombo && !touch ? t('hint.help', { shortcut: prettyCombo(helpCombo) }) : t('hint.help_touch')} onAct={openHelp} onClose={closeHelp} />}
      {speaking === 'immersive' && <SpeechBubble key="immersive" anchor="menu" text={t('immersive.bubble')} onAct={enterImmersive} onClose={closeImmersive} />}
      {speaking === 'scene' && scene.hint && (
        // Below the button with a mouse, where it covers the cell under it and never the 2D/3D switch; above it in touch
        // mode, clear of the stick it tells of. It tells of a press on the map, which therefore reaches the map.
        <SpeechBubble key={`scene:${scene.hint.key}`} anchor="scene-view" text={scene.hint.text} keys={scene.hint.keys} onAct={scene.close} onClose={scene.close}
          prefer={touch ? 'above' : 'below'} anchorPresses passOn={MAP_HOST_ATTR} />
      )}
      {speaking === 'brush' && <SpeechBubble key="brush" anchor="shelf-brush" text={read('objects.brush_bubble')} onAct={actBrush} onClose={closeBrush} prefer="above" anchorPresses />}
    </AnimatePresence>
  );
}
