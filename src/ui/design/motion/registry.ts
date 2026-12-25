/*
 * Central registry for shell and assistant motion. Inform motions reinforce visible state and say
 * which; ambient motions are decorative and bound their travel. Under reduced motion both step to
 * state through the adapters. Sample motions preview a motion setting and play under every
 * preference, only through `MotionSample`. Call sites use ids.
 */
import { TAPE, VIGNETTE_DEPTH } from '../tokens';
import { GESTURE_TIMING, STEP_REPEAT_MS } from '../../../platform/input/gesture-timing';
import { animConfig } from '../../../view/shared/motion/anim-config';
import type { CurveId } from './curves';
import { DURATIONS, FOLLOW_S, READING_FOLLOW_S, STAGGERS } from './durations';

/** How far a hover grows a tile, the shared control size; `press.tile` declares it. */
const TILE_HOVER_SCALE = 1.08;

/** Shared button hover growth as a fraction of the button. */
const HOVER_GROWTH = TILE_HOVER_SCALE - 1;

/** A control's answer to the pointer: what a hover and a press do to it, on the stiff spring. */
const PRESS = { tier: 'inform', curve: 'stiff', says: 'this control felt the pointer arrive and the press land' } as const;


/** Construction-tape travel per cycle; matching the stripe period prevents a seam jump. */
const TAPE_STRIPE_PX = TAPE.stripeSize;

/** Shared floating-panel and hosted-character departure time, in seconds. */
const FORM_LEAVE_S = DURATIONS.quick;

/** Hosted-character arrival time, in seconds: the panel wipe's clock (`panel.open`). */
const CHARACTER_POP_S = DURATIONS.long;

/** Shared panel-height and setup-step transition time, in seconds. */
const PANEL_HEIGHT_S = DURATIONS.base;

/** The welcome tips' crossing between cards and the card's height glide, one clock, in seconds. */
const TOUR_CROSS_S = DURATIONS.long;

/** When a re-arrangement's fades run, as shares of its travel (`CHOREOGRAPHY`). */
const FADE_SHARES = { outShare: 0.4, inAt: 0.6 } as const;

/** How a re-arrangement (`primitives/morph`) travels: the band, every travelling piece and every
 *  fade on this one decelerating curve and duration, with no overshoot; what only the old arrangement
 *  has fades out where it stands over the first `outShare` of the travel, and what only the new has
 *  fades in where it stands after `inAt` of it, both read off the travel's own progress. */
const CHOREOGRAPHY = { curve: 'punchy', duration: DURATIONS.base, ...FADE_SHARES } as const;

/** A wide shelf unfolding into its explorer and folding back: a re-arrangement (`CHOREOGRAPHY`) that
 *  moves a whole surface, so on the whole surface's tier, as a layout-shape morph and a panel opening. */
const UNFOLD = { ...CHOREOGRAPHY, duration: DURATIONS.long } as const;

/** The plain in-place crossfade a control's drawing or wording changes on. */
const CONTROL_FADE = { tier: 'inform', curve: 'punchy', duration: DURATIONS.short } as const;

/** A refused field shaking once: one length and travel for every refusal. */
const SHAKE = { curve: 'swing', duration: DURATIONS.long, amplitude: 5, amplitudeUnit: 'px' } as const;

interface Base {
  /** Tween duration or full loop cycle, in seconds; springs carry their own timing. A tier of
   *  `durations.ts:DURATIONS` unless `lengthFrom` says why not. */
  duration?: number;
  /** Why this motion's length is off the duration scale: a loop's cycle, a sampled track, a hold
   *  the gesture sets, a deliberately long wait. */
  lengthFrom?: string;
  /** Repeats a tween for as long as its state remains active. */
  loop?: true;
  /** Maximum travel in CSS pixels, or a fraction for scale and opacity. Required for ambient motion. */
  amplitude?: number;
  amplitudeUnit?: 'px' | 'scale' | 'opacity';
  /** Delay between successive members of a group, in seconds: a `durations.ts:STAGGERS` value, or
   *  for a loop the phase offset of its cycle. */
  stagger?: number;
  /** How long a transient state stands from the moment it is shown before it is withdrawn, in
   *  seconds. A pause, not travel, so reduced motion keeps it. */
  hold?: number;
  /** Fraction of duration used for a flip's departure; undefined uses the full duration. */
  outShare?: number;
  /** For a re-arrangement: the share of its travel after which what only the new arrangement has
   *  fades in where it stands (`primitives/morph`); undefined fades it in as `outShare` ends. */
  inAt?: number;
  /** Optional departure curve when it differs from the landing curve. */
  outCurve?: CurveId;
  /** Fraction of entry time at which a flip reaches its overshoot keyframe. */
  overshootAt?: number;
  landCurve?: CurveId;
  /** A spring that drives `scale` uses the scale rest thresholds (`curves.ts:scaleRest`). */
  settleScale?: true;
  /** For a control's pointer feedback: the state a hover takes it to, and the state a press does. */
  hover?: PressTarget;
  press?: PressTarget;
}

/** A pointer-feedback state, as Framer `whileHover`/`whileTap` values. */
interface PressTarget { scale?: number; scaleX?: number; scaleY?: number; y?: number; opacity?: number }

/** A motion timed by a curve: a tween with its duration, or a spring carrying its own timing. */
interface Curved extends Base {
  curve: CurveId;
  follow?: never;
}

/** A per-frame exponential follow (`design/motion:followToward`): it closes on a target that may move
 *  every frame, so it has a time constant and no curve. */
interface Followed extends Base {
  follow: typeof FOLLOW_S | typeof READING_FOLLOW_S;
  curve?: never;
  duration?: never;
}

type InformMotion = (Curved | Followed) & {
  tier: 'inform';
  /** Static interface fact reinforced by this motion. */
  says: string;
};

type AmbientMotion = (Curved | Followed) & {
  tier: 'ambient';
  amplitude: number;
};

/** One key of a sample's loop: when it falls (a fraction of the loop), how high the moving part
 *  stands (a fraction of `amplitude`), its width and height scale about its base, and the scale of
 *  the mark on the ground beneath it. */
export type SampleKey = readonly [at: number, lift: number, scaleX: number, scaleY: number, ground: number];

/** A preview of what a motion setting does: a map cell dropping `amplitude` px onto its ground mark,
 *  one loop per level of the setting. It plays under every preference so each option of the setting
 *  shows its own level; `MotionSample` is its only player. */
interface SampleMotion extends Curved {
  tier: 'sample';
  amplitude: number;
  /** A segment that rises takes `curve` and one that falls takes this; a level segment eases. */
  fallCurve: CurveId;
  /** Each level's loop, keys in time order from 0 to 1. */
  tracks: { readonly full: readonly SampleKey[]; readonly reduced: readonly SampleKey[] };
  /** The setting this motion previews. */
  previews: string;
}

/** Full: the cell falls, lands squashed, bounces twice lower, settles, holds, shrinks away and stands
 *  at the top again. */
const CELL_BOUNCE: readonly SampleKey[] = [
  [0, 1, 0.92, 1.08, 0.35],
  [0.24, 0, 1.3, 0.7, 1.25],
  [0.27, 2 / 36, 0.94, 1.06, 1.14],
  [0.39, 17 / 36, 1, 1, 0.7],
  [0.5, 0, 1.16, 0.84, 1.1],
  [0.57, 6 / 36, 1, 1, 0.9],
  [0.63, 0, 1.06, 0.94, 1],
  [0.67, 0, 1, 1, 1],
  [0.84, 0, 1, 1, 1],
  [0.9, 0, 0, 0, 0],
  [0.91, 1, 0, 0, 0],
  [1, 1, 0.92, 1.08, 0.35],
];

/** Reduced: the same fall on the same beat, landing without a squash or a bounce. */
const CELL_LAND: readonly SampleKey[] = [
  [0, 1, 1, 1, 0.35],
  [0.24, 0, 1, 1, 1],
  [0.84, 0, 1, 1, 1],
  [0.9, 0, 0, 0, 0],
  [0.91, 1, 0, 0, 0],
  [1, 1, 1, 1, 0.35],
];

export type Motion = InformMotion | AmbientMotion | SampleMotion;

export const MOTIONS = {
  /* Pointer feedback, read for the live input mode through `design/motion/press.ts`. A touch press
     gets the press state and no hover. */
  'press.tile': { ...PRESS, hover: { scale: TILE_HOVER_SCALE }, press: { scale: 0.9 } },
  'press.action': { ...PRESS, hover: { scale: 1.03 }, press: { scale: 0.95 } },
  'press.choice': { ...PRESS, hover: { scale: 1.05 }, press: { scale: 0.95 } },
  'press.toggle': { ...PRESS, hover: { scale: 1.03 }, press: { scale: 0.97 } },
  'press.pill': { ...PRESS, hover: { scale: 1.03 }, press: { scale: 0.96 } },
  'press.row': { ...PRESS, hover: { scale: 1.01 }, press: { scale: 0.985 } },
  /** A wide picture that a press swaps for another while it is held: the swap is its answer to the
   *  press, and the two are compared at one size. */
  'press.compare': { ...PRESS, hover: { scale: 1.01 } },
  'press.tap': { ...PRESS, press: { scale: 0.9 } },
  'press.action-tap': { ...PRESS, press: { scale: 0.95 } },
  'press.pill-tap': { ...PRESS, press: { scale: 0.96 } },
  'press.toggle-tap': { ...PRESS, press: { scale: 0.97 } },
  'press.curve-vertex': { ...PRESS, hover: { scale: 1.12 }, press: { scale: 0.9 } },
  'press.keyboard-key': { ...PRESS, hover: { y: -2 }, press: { scale: 0.93 } },
  'press.thumbnail-add': { ...PRESS, press: { scale: 0.94 } },
  'press.quiet-link': { ...PRESS, hover: { opacity: 1 }, press: { opacity: 0.7 } },
  'press.curve-handle': { ...PRESS, hover: { scale: 1.15 }, press: { scale: 0.9 } },
  /** A small badge that carries its control's action, such as a tag's removal cross. */
  'press.badge': { ...PRESS, hover: { scale: 1.18 }, press: { scale: 0.9 } },
  /** A control whose feedback is drawn by a part of it (a removal badge) rather than by its own scale. */
  'press.still': { ...PRESS },
  /** A scrollbar's thumb, across and down: it thickens while the pointer is over its bar and eases back
   *  part of the way while held, never growing along the track it travels. */
  'press.scroll-thumb-x': { ...PRESS, hover: { scaleY: 1.3 }, press: { scaleY: 1.15 } },
  'press.scroll-thumb-y': { ...PRESS, hover: { scaleX: 1.3 }, press: { scaleX: 1.15 } },
  /** The mark of the page's own cover (`index.html`) breathing on, in the cover the start keeps over the editor. */
  'boot.cover.pulse': { tier: 'inform', curve: 'swing', duration: 1.1, lengthFrom: "one breath of the mark, as the entry page's own cover times it", loop: true, says: 'the editor is starting' },
  'loading.spinner': { tier: 'inform', curve: 'linear', duration: 0.85, lengthFrom: 'one turn of the ring at a calm working pace', loop: true, says: 'work is in progress' },
  'meter.fill': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the map capacity changed' },
  'modal.dim': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, says: 'the window is at work and the page waits' },
  'map.view.crossfade': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, says: 'the map view changed underneath you' },
  /** The ring filling by a still finger over the hold time, after which the map's menu opens or
   *  the held card lifts into the hand, and by a still mouse press on the map, after which its drag
   *  draws the band; every pointer's hold time is the one length, and a mouse's ring, shown once the
   *  press has outlasted a click, fills over what is left of it. */
  'press.hold': {
    tier: 'inform', curve: 'linear', duration: GESTURE_TIMING.touch.holdMs / 1000, lengthFrom: 'the hold time the press has to outlast',
    says: 'keep holding here and what you hold acts: the menu opens, the card lifts or the drag becomes a band',
  },
  /** The magnifier rising over a touch press. */
  'map.loupe.arrive': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'this circle shows the cells under your finger' },
  /** The character's lids close, stay shut for `hold` and open again. */
  'character.blink.lid': {
    tier: 'ambient', curve: 'punchy', duration: 0.07, lengthFrom: 'an eyelid closing, quicker than any change the interface makes',
    hold: 0.13, amplitude: 1, amplitudeUnit: 'scale',
  },
  /** The Settings picture's grid lines glide as the map's own do. */
  'settings.grid.shift': {
    tier: 'inform', curve: 'punchy', duration: animConfig.gridShift.durationMs / 1000,
    lengthFrom: 'the map grid glide it pictures (`view/shared/motion/anim-config.ts:gridShift`)',
    says: 'the grid lines moved onto the cells the chosen grid marks',
  },
  /** The 2D map's one-time reveal on first mount. Opacity only: its box is where the projection says
   *  the world is, so a transform would misplace the pointer. */
  'canvas.reveal': { tier: 'ambient', curve: 'punchy', duration: DURATIONS.slow, amplitude: 1, amplitudeUnit: 'opacity' },
  /** The shortcuts window's rows rise into place in reading order, `amplitude` px below. */
  'keyboard.row.arrive': {
    tier: 'inform', curve: 'stiff', amplitude: 10, amplitudeUnit: 'px', stagger: STAGGERS.row,
    says: 'these are the shortcuts, in the order they are read',
  },
  /** A Settings tile's caption crossfades from the setting's name into the value a press gave it,
   *  its width gliding on the same fade, and back to the name once `hold` has passed. */
  'settings.label.morph': { ...CONTROL_FADE, hold: 1.4, says: 'the setting now holds the value the tile names' },
  /** Each changed digit of the planet level, and of the plots under it, rolls a line: up for +, down for
   *  −, the digits on one strip that travels to the new one from wherever it stands, so a press during a
   *  roll carries on from there. A punchy roll is over in two frames and reads as a cut. */
  'settings.level.roll': {
    tier: 'inform', curve: 'swing', duration: DURATIONS.long,
    says: 'the level went one step up or down, and this is the number now',
  },
  /** The same roll while − or + is held: each repeat's line at an even pace over the repeat's length,
   *  so the steps run on into one another instead of pausing at every digit. */
  'settings.level.roll.held': {
    tier: 'inform', curve: 'linear', duration: STEP_REPEAT_MS / 1000, lengthFrom: 'one repeat of a held − or +',
    says: 'the level is counting up or down while the button is held',
  },
  'control.paint': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the control state changed' },
  'control.fade': { ...CONTROL_FADE, says: 'the control state changed' },
  /** An item's picture fading in over the plain block that held its place while its atlas downloaded. */
  'icon.arrive': { ...CONTROL_FADE, says: 'the picture has arrived' },
  'control.drop': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the drop target is active' },
  'control.detail': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'the selected detail is visible' },
  'control.tint': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the key state changed' },
  'control.hint': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'the shortcut action changed' },
  'section.expand': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the section is open or closed' },
  'scroll.fade': { tier: 'ambient', curve: 'punchy', duration: DURATIONS.short, amplitude: 1, amplitudeUnit: 'opacity' },
  'scroll.fade.settle': { tier: 'ambient', follow: FOLLOW_S, amplitude: 24 },
  'section.opacity': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the section content is available' },
  'modal.resize': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the window fits its content' },
  'selection.fade': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the selection changed' },
  /** The selection card travels to a new place its selection leaves room for; a camera move is tracked instantly instead. */
  'selection.card.move': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is the same card, standing where its selection now has room for it',
  },
  /** The selection card grows from the point nearest the selection it names. */
  'selection.card.arrive': {
    tier: 'inform', curve: 'bouncy', amplitude: 0.15, amplitudeUnit: 'scale',
    says: 'these controls belong to what you just selected',
  },
  /** A card anchored to a control (a confirmation, the planet session's save panel) grows from that control. */
  'anchored.card.arrive': {
    tier: 'inform', curve: 'bouncy', amplitude: 0.15, amplitudeUnit: 'scale',
    says: 'this card answers the control it grows from',
  },
  /** A surface the visitor opened (a window, a menu, a notice, a guard) settles into place fast and stops. */
  'surface.arrive': { tier: 'inform', curve: 'stiff', says: 'this surface answers what you just did' },
  /** A surface being put away eases out flat, without the bounce it may have arrived with. */
  'surface.leave': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the surface is put away' },
  /** A card that answers a press at the place it was pressed (the note editor, a count badge) lands with a small overshoot. */
  'surface.pop': { tier: 'inform', curve: 'bouncy', says: 'this card belongs to what you just touched' },
  /** The ghost of a dragged maze mark comes up on the cell the drop will put the mark on. */
  'maze.end.ghost': { tier: 'inform', curve: 'bouncy', says: 'the mark will land here' },
  /** A control's moving part (a switch knob, a menu row's tint) travels to its new state. */
  'control.settle': { tier: 'inform', curve: 'stiff', says: 'the control now holds this value' },
  /** A segmented choice's plate slides under the segment just chosen and stops on it without overshooting. */
  'control.plate.slide': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'this segment is the one chosen now' },
  /** A notice slides in from its window edge and settles. */
  'notice.arrive': { tier: 'inform', curve: 'stiff', says: 'there is something to read here' },
  /** A Show me's spotlight and dim travel to the next control without overshooting it. */
  'tour.spotlight.move': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'this is the control the tour describes now' },
  /** The tour window's reel and words travel `amplitude` px out the way the run went and the next
   *  card's in from the other side, crossing over; the words follow the reel by `stagger`, and the
   *  leaving card goes over `outShare` of the arrival. */
  'tour.copy.swap': {
    tier: 'inform', curve: 'punchy', duration: TOUR_CROSS_S, amplitude: 24, stagger: STAGGERS.row, outShare: 0.6,
    says: 'the tour moved on to the card that way',
  },
  /** After a part is pressed, a reel's bars follow the clip's time exponentially to it, `duration` the
   *  time constant; steady play and the loop's restart stand at the clip's own time. */
  'tour.reel.seek': { tier: 'inform', follow: FOLLOW_S, says: 'the reel now plays from here' },
  /** A reel's frame, mark, bars and caption travel from their place in the card to the enlarged plate
   *  and back (`primitives/morph:morphScope`), the plate growing with them from round the frame; a
   *  caption that re-flows crosses over in `outShare`, and the dim and the mark's glyphs cross over the
   *  whole motion. */
  'tour.reel.enlarge': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, ...FADE_SHARES, says: 'the demonstration is shown large, or back in its card' },
  /** A tips card's reel and words, dragged by a swipe too short to turn the card, spring back into place. */
  'tour.card.swipe': { tier: 'inform', curve: 'stiff', says: 'the card stays where it was' },
  /** The tour window's height follows its incoming card. */
  'tour.card.resize': { tier: 'inform', curve: 'punchy', duration: TOUR_CROSS_S, says: 'the window fits the card it now shows' },
  /** A Show me's callout pops beside the control it rings; its scale settles continuously so it never snaps at the end. */
  'tour.card.pop': { tier: 'inform', curve: 'bouncy', settleScale: true, says: 'this callout describes the control it rings' },
  /** Stagger: each anchor's grab lands this long after the one before it. */
  'curve.fade': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, stagger: STAGGERS.row, says: 'the curve controls changed' },
  'notice.leave': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the notice is dismissed' },
  'notice.crossfade': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'the arrival detail changed' },
  /** An upright notice under the toasts steps down to stand clear of more toasts than their row holds, and back up as they go. */
  'notice.make_room': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the notice made room for the toasts above it' },
  /** The arrival notice's row eases to the width of its new line. */
  'notice.resize': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the notice fits its new line' },
  /** A 3D shot in the export strip opens or closes its slot. */
  'export.shot.resize': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the shot list changed' },
  /** Save and share switching between the picture and the terrain map (`primitives/morph:morphScope`):
   *  a setting or button both show travels to its new place, the rest (the two previews and the
   *  export buttons among it) fades where it stands (`CHOREOGRAPHY`). */
  'export.output.morph': {
    tier: 'inform', ...CHOREOGRAPHY,
    says: 'these are the same settings, arranged for the output you chose',
  },
  'export.total': { tier: 'inform', curve: 'punchy', duration: DURATIONS.slow, says: 'the export size changed' },
  'export.tint': { tier: 'inform', curve: 'swing', duration: DURATIONS.slow, says: 'the export size increased or decreased' },
  'preview.zoom': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'the preview zoom changed' },
  /** The interface scale follows its setting exponentially; `duration` is the follow's time constant
   *  (a 60 Hz frame closes a fifth of the gap). */
  'ui.zoom.follow': { tier: 'inform', follow: FOLLOW_S, says: 'the interface is resizing to the scale you chose' },
  /** The chrome travels and resizes from its arrangement for the old input mode to the new one's
   *  (`primitives/morph`), a surface only one mode has fading where it stands (out over `outShare`
   *  of the travel, in after `inAt`), and content that leaves or re-flows inside a surface crossing
   *  what replaces it over `outShare`; reduced motion steps to the new size. */
  'shell.mode.resize': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, ...FADE_SHARES, says: 'the interface is sized for the input you are using now' },
  /** The frame's chrome travels from its old arrangement to its new one when the layout shape flips
   *  (`primitives/morph`), a surface only one arrangement has fading where it stands (out over
   *  `outShare` of the travel, in after `inAt`), and content that leaves or re-flows inside a surface
   *  crossing what replaces it over `outShare`; reduced motion re-arranges at once. */
  'shell.shape.morph': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, ...FADE_SHARES, says: 'these are the same controls, standing where the turned screen puts them' },
  /** A folded mode row's stack unfolds into the row and folds back, each tile travelling between the
   *  stack and its place (`shell/controls/modes/ModeRow.tsx:ModeTiles`); reduced motion re-arranges at once. */
  'shell.row.fold': { tier: 'inform', ...CHOREOGRAPHY, says: 'these are the modes, folded into one stack' },
  /** The dock's seam handle fades in once the dock has formed under it. */
  'dock.handle.arrive': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'the dock can be resized from here' },
  /** The tiles behind a folded stack's front fade with the fold on its clock and curve, and the open
   *  mode's caption, its plate and the corner actions the unfolded row passes over, which only one
   *  arrangement shows, fade where they stand: out early, in late (`design/motion:arrangementFades`). */
  'shell.row.fade': { tier: 'inform', ...CHOREOGRAPHY, says: 'these modes are behind the stack, and the stack shows no words' },
  /** The upright bottom bar's surface grows into the open mode's panel and back, as one surface. */
  'shell.bar.expand': { tier: 'inform', curve: CHOREOGRAPHY.curve, duration: CHOREOGRAPHY.duration, says: 'this panel is the bar you pressed, opened' },
  /** A Help figure's spotlight and its name plate travel to the corner being described. */
  'help.figure.spotlight': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, says: 'the figure now describes this part' },
  /** A Help figure's marks fade in and out with its script. */
  'help.figure.fade': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, says: 'the figure shows this mark now' },
  /** A Help figure's pictured pointer glides to its next target. */
  'help.figure.pointer': { tier: 'inform', curve: 'swing', duration: DURATIONS.slow, says: 'the pointer moves to the next control' },
  /** A Help demo's beat that names no length of its own, and the hand's glide across every beat. */
  'help.figure.step': { tier: 'inform', curve: 'swing', duration: DURATIONS.long, says: 'the figure moves on to its next beat' },
  /** The ring a pictured press blooms out of, once or as a standing attention pulse. */
  'help.figure.press': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, says: 'the figure pressed here' },
  /** In a window too narrow for two columns, the page list and the chosen page each fill Help; the
   *  page arrives from the end side and the list from the start side, `amplitude` px away. */
  'help.screen': { tier: 'inform', curve: 'punchy', duration: DURATIONS.base, amplitude: 24, says: 'the window now shows the page list or the chosen page' },
  'help.highlight': { tier: 'inform', curve: 'punchy', duration: DURATIONS.short, hold: 0.9, says: 'this is the requested section' },
  'help.highlight.leave': { tier: 'inform', curve: 'punchy', duration: 1.2, lengthFrom: 'the highlight lingers so the eye finds the section after the scroll', says: 'the requested section has been reached' },
  'loading.dots': { tier: 'inform', curve: 'swing', duration: 0.72, lengthFrom: 'one breath of the three dots, the stagger its phase offset', stagger: 0.14, loop: true, says: 'work is in progress' },
  'settings.cell.drop': {
    tier: 'sample', curve: 'toss', fallCurve: 'gravity', duration: 1.25, lengthFrom: 'one loop of the preview: the fall, the bounce and the hold', loop: true, amplitude: 22.5,
    tracks: { full: CELL_BOUNCE, reduced: CELL_LAND }, previews: 'the motion preference',
  },

  /** One map tile arrives per asset-preload slice. */
  'splash.tile.plop': {
    tier: 'ambient', curve: 'bouncy', amplitude: 26, amplitudeUnit: 'px',
  },
  /** The boot logo travels from the centered loader to the masthead. */
  'splash.logo.travel': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.slow, amplitude: 160, amplitudeUnit: 'px',
  },
  /** The map and the pill fading up once the logo has landed, and a Lite entry page's failure fading up in the pill's place. */
  'splash.content.fade': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.long, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** The stadium button's fill sweeping to the fetched share. */
  'splash.pill.fill': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this share of the download is on the device',
  },
  /** The splash and app slide apart during handoff. */
  'splash.handoff': {
    tier: 'ambient', curve: 'swing', duration: DURATIONS.slow, amplitude: 900, amplitudeUnit: 'px',
  },
  /** Selection plates enter and leave independently instead of traveling between mode blocks. */
  'mode.plate.arrive': {
    tier: 'inform', curve: 'stiff',
    says: 'this is the block you are building in',
  },
  'mode.plate.leave': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'the block you were building in is no longer the one',
  },
  /** The bar for the mode being left. */
  'mode.bar.leave': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'the tools you were using are no longer the ones on the map',
  },
  /** The bar for the mode being entered. */
  'mode.bar.enter': {
    tier: 'inform', curve: 'stiff',
    says: 'these are the tools the map is armed with now',
  },
  /** A screen standing in the bar's place (`shell/controls/modes/ModeBar.tsx`) and the bar it covers hand over on one
   *  clock: the one leaving fades out early, the one arriving in late; a whole bar fading over
   *  `CHOREOGRAPHY`'s first share would blink. */
  'mode.bar.cover': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long, ...FADE_SHARES,
    says: 'the bar is set aside for this step, and comes back as you left it',
  },
  /** The name under the selected block. */
  'mode.caption.swap': {
    tier: 'inform', curve: 'stiff',
    says: 'what you are building is now this',
  },
  /** The fixed frame fades in with the map; transforms would change its descendants' containing block. */
  'frame.arrive': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.slow, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** Frame conceal and reveal use separate timings. */
  'frame.veil': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.long, amplitude: 1, amplitudeUnit: 'opacity',
  },
  'frame.unveil': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.quick, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** The bottom shelf's edge vignette travels its full depth on the shelf's transition timing. */
  'screen.seam.shade': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.base, amplitude: VIGNETTE_DEPTH,
  },
  /** Undo and redo yield their rail space when the layer stack expands. */
  'rail.history.yield': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'the layer stack has this part of the column now',
  },
  /** Rail buttons retain their identity as their group folds into additional columns. */
  'rail.group.reflow': {
    tier: 'inform', curve: 'stiff',
    says: 'these are the same buttons, in the shape this window has room for',
  },
  /** Neighboring control groups yield space when the workspace changes shape. */
  'frame.layout.adapt': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'the controls keep their places relative to each other as space changes',
  },
  /** The layer stack's plate and rows resize together as one persistent control. */
  'layer.mode.resize': {
    tier: 'inform', curve: 'stiff',
    says: 'this is the same stack of floors, at the size you just asked for',
  },
  /** A locked floor's tint arrives fast when it refuses a paint and leaves slowly, so a drag along it reads as one steady tint. */
  'layer.lock.refuse': { tier: 'inform', curve: 'punchy', duration: DURATIONS.quick, says: 'this locked floor refused the paint' },
  'layer.lock.release': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, says: 'the refusal is over' },
  /** Layer selection and hover plates fade through the same fill property. */
  'layer.select.fade': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.quick, amplitude: 1, amplitudeUnit: 'opacity',
  },
  'planet.choice.select': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'this is the selected destination for the planet change',
  },
  /** The Change Planet preview crossfades to the planet just chosen. */
  'planet.preview.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'the preview shows the planet you chose',
  },
  /** The preview's tools come and go with a saved planet, which is the only kind they act on. */
  'planet.tools.offer': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.3, amplitudeUnit: 'scale',
    says: 'this planet is yours to edit, rename, copy, export or delete',
  },
  /** The video import's picture: ground the scan has just read fades in, the picture widens to
   *  what it has read and the camera's view glides after the camera (the time to cover most of
   *  the way), and the planet it read takes the picture's place. */
  'scan.preview.reveal': { tier: 'inform', curve: 'punchy', duration: DURATIONS.long, says: 'the import has read this ground' },
  'scan.preview.follow': { tier: 'inform', curve: 'punchy', duration: DURATIONS.slow, says: 'the import has read further' },
  'scan.preview.finish': { tier: 'inform', curve: 'punchy', duration: DURATIONS.slow, says: 'the planet the import read is ready' },
  /** The planet session's chunk frame flashes once when a ground stroke reaches past the canvas. */
  'planet.frame.flash': {
    tier: 'inform', curve: 'swing', duration: DURATIONS.slow,
    says: 'the planet is at its size limit',
  },
  /** The mark behind the candidate a person chose. */
  'candidate.chosen': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'this is the recipe that will be built',
  },
  /** The ring around the armed item. */
  'item.armed': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'this is the piece the map will place',
  },
  /** An item card rising off the shelf while it is carried to the map, and settling back when it ends. */
  'item.carry.lift': {
    tier: 'inform', curve: 'stiff', amplitude: 0.1, amplitudeUnit: 'scale', settleScale: true,
    says: 'this piece is in your hand, and letting go over the map places it',
  },
  /** A candidate photograph settles over its loading state when asynchronous capture completes. */
  'candidate.shot.arrive': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.05, amplitudeUnit: 'scale',
    says: 'the picture of what this recipe builds is ready',
  },
  /** The custom candidate flips between a recipe field and its equal-sized preview. */
  'candidate.custom.flip': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base, amplitude: 0.06, amplitudeUnit: 'scale',
    says: 'this card is a recipe number you type, and this is the map it makes',
  },
  /** Restore-offer choreography orders the card, copy and actions; its countdown remains informative. */
  'restore.offer.arrive': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.short, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** The answered restore offer leaves before revealing the map. */
  'restore.offer.leave': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.quick, amplitude: 10,
  },
  /** The restore photograph rises first in the offer choreography. */
  'restore.card.arrive': {
    tier: 'ambient', curve: 'stiff', amplitude: 20,
  },
  /** Restore copy and actions arrive on successive beats of one motion. */
  'restore.words.arrive': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.short, amplitude: 10,
  },
  /** A rail button grows and reveals its name without moving neighboring pointer targets. */
  'rail.name.reach': {
    tier: 'inform', curve: 'stiff',
    amplitude: HOVER_GROWTH, amplitudeUnit: 'scale',
    says: 'the button you are pointing at is called this, and it felt you arrive',
  },
  /** The walking views' touch stick: its knob springs back to the middle when the thumb lifts. */
  'scene.stick.settle': {
    tier: 'inform', curve: 'stiff',
    says: 'the stick is at rest and the character stands',
  },
  /** The stick's ring lights toward a push and pales again when the thumb lifts. */
  'scene.stick.hold': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'the stick has the thumb',
  },
  /** The name of the card under the pointer, which the card itself does not carry. */
  'item.name.reach': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'the piece you are pointing at is called this',
  },
  /** Long item names travel through their measured overrun; reduced motion wraps the text instead. */
  'item.name.marquee': {
    tier: 'ambient', curve: 'swing', duration: 8, lengthFrom: 'one pass through a long name at a readable pace', loop: true, amplitude: 12,
  },
  /** A tool plate coordinates its active fill, bounds and optional setting pill: arming a tool turns
   *  its own pill yellow and grows it while the pill armed before turns cream and shrinks, in place. */
  'tool.plate.shape': {
    tier: 'inform', curve: 'stiff',
    says: 'this is the tool the map is armed with, and this is what it carries',
  },
  /** The object shelf's search button grows along its row into the search field, and back; on a wide
   *  shelf short of room the field shrinks into the button, and grows back out of it. */
  'shelf.search.expand': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this field and the search button are one control',
  },
  /** A wide shelf's round button beside the search (the object shelf's brush, the Blueprint strip's New
   *  folder) grows along the names' row into a pill naming what it does while a mouse rests on it, the
   *  search field beside it shrinking by as much, and back (`shell/bars/shelf/use-growing-pill.tsx`). */
  'shelf.brush.expand': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is what a press here does',
  },
  /** The upright object shelf's cards travel between its one sideways row and its grid when its room
   *  crosses two rows (`primitives/morph:morphScope`); a card scrolled out of view fades in over the rest. */
  'shelf.layout.morph': {
    tier: 'inform', ...CHOREOGRAPHY,
    says: 'these are the same cards, laid out for the room the panel has now',
  },
  /** An upright shelf panel's handle let go, tapped or stepped: the panel, its band and what it holds
   *  settle where the finger set them down or at the stop a throw sent them to, on one spring that sets off at the finger's speed
   *  (`shell/bars/upright/use-handle-follow.ts`), a turn of the Blueprint strip into its explorer travelling
   *  on the same clock, with a re-arrangement's fades (`FADE_SHARES`). */
  'shelf.drawer.settle': {
    tier: 'inform', curve: 'fling', duration: DURATIONS.long, ...FADE_SHARES,
    says: 'the panel stands at the height your finger sent it to',
  },
  /** The wide Blueprint strip unfolds into its library explorer by its square and folds back, on the
   *  band's own curve and duration (`UNFOLD`): every piece both show travels box to box inside the shelf
   *  (`primitives/morph:morphScope`) in a lifted layer, a piece of a row rides the piece it stands
   *  beside, the unfold square rides the band's top right corner, and what only one shows fades where
   *  it stands. */
  'blueprint.library.unfold': {
    tier: 'inform', ...UNFOLD,
    says: 'this is the strip, unfolded into the whole library',
  },
  /** The wide object shelf unfolds into its explorer by its square and folds back, as the Blueprint
   *  strip does (`blueprint.library.unfold`, `bars/explorer/UnfoldingShelf.tsx`): the band and every
   *  piece both show travelling on one curve and duration (`UNFOLD`), the category names and
   *  the cards box to box, the square riding the band's top right corner into the fold button, and
   *  what only one shows fading where it stands. */
  'objects.explorer.unfold': {
    tier: 'inform', ...UNFOLD,
    says: 'this is the shelf, unfolded to show more of its objects at once',
  },
  /** The open object explorer switches between its grid and its details list, as the Blueprint
   *  explorer does (`blueprint.library.arrange`): each card's picture travels between its place in
   *  the grid and its row's picture on the library's re-arrangement clock and curve (`CHOREOGRAPHY`),
   *  and what only one shows fades where it stands. */
  'objects.explorer.arrange': {
    tier: 'inform', ...CHOREOGRAPHY,
    says: 'these are the same objects, shown the way you chose',
  },
  /** The open Blueprint explorer switches between its grid and details list, or to another folder or
   *  search, on the library's re-arrangement clock and curve (`CHOREOGRAPHY`): each card both show
   *  travels from where it stood to where it stands, between a grid card and a row by its picture, the
   *  card's plate and name travelling around the picture as they fade, and what only one shows (a
   *  row's words, the cards leaving or arriving) fades where it stands, out early and in late, the
   *  travelling cards standing in a lifted layer over the scrollers; the folders, the head and its
   *  title stand still. */
  'blueprint.library.arrange': {
    tier: 'inform', ...CHOREOGRAPHY,
    says: 'these are the same blueprints, shown the way you chose',
  },
  /** Blueprint cards changing order (`bars/blueprint/use-blueprint-carry.ts:useReorderGlide`): they
   *  stand aside to open the slot a carried card would take and close it again, and travel to the order a
   *  release among them set, what was dropped setting off from its carried copy, a details row's picture
   *  from the copy's picture with the copy travelling round it as it fades; a carry dropping the list's
   *  sort travels the rows to the library's order. On the library's re-arrangement clock and curve
   *  (`CHOREOGRAPHY`). */
  'blueprint.library.reorder': {
    tier: 'inform', ...CHOREOGRAPHY,
    says: 'the library holds these blueprints in this order now',
  },
  /** Several Blueprint cards picked up together: a copy of each travels from its own slot to the
   *  pointer, on the library's re-arrangement clock (`CHOREOGRAPHY`), and only then does the stack form,
   *  its back plates stepping out and its count arriving over a second beat. */
  'blueprint.carry.gather': {
    tier: 'inform', curve: CHOREOGRAPHY.curve, duration: CHOREOGRAPHY.duration,
    says: 'these are the cards you picked, gathered into the one stack you carry',
  },
  /** Shelf contents swap beneath a stationary category row. */
  'shelf.category.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 14,
    says: 'these are the things the category you just chose offers',
  },
  /** Slider name and value appear over the active knob and remain available under reduced motion. */
  'slider.reading': {
    tier: 'inform', curve: 'stiff', amplitude: 4,
    says: 'this is the setting you are holding, and where it stands',
  },
  /** A slider's knob and fill follow its value to each stop a press, a drag or a key moves it to, settling in about a tenth of a second so they never trail the finger. */
  'slider.glide': { tier: 'inform', curve: 'stiff', says: 'the slider now stands at this stop' },
  /** A control both tools offer stays put across a tool switch and glides to its place in the new row;
   *  a control only one tool offers fades where it stands, out over `outShare` of the glide and in
   *  after `inAt` of it (`design/motion:arrangementFades`). */
  'tool.control.morph': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base, ...FADE_SHARES,
    says: 'this is the same control, carried over to the tool you switched to',
  },
  /** The size slider takes the length its row now leaves it, its right end standing still. */
  'tool.size.resize': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is the same slider, at the length its row has room for',
  },
  /** The chosen option's own plate fades in as its name grows while the option chosen before fades
   *  its plate out and shrinks its name, in place, without scaling their contents. */
  'tool.option.select': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this option is now chosen instead of that one',
  },
  /** A custom tag grows into the Notes tag row where it was added. */
  'tag.pill.arrive': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.3, amplitudeUnit: 'scale',
    says: 'this tag has joined the row',
  },
  /** A removed custom tag shrinks out of the row. */
  'tag.pill.leave': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'this tag has left the row',
  },
  /** A map's card grows into the Maps window's grid as its map joins the maps kept (saved in another tab, copied). */
  'maps.card.arrive': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.1, amplitudeUnit: 'scale',
    says: 'this map has joined the maps kept here',
  },
  /** The card of a map no longer kept (deleted) shrinks out of the grid. */
  'maps.card.leave': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'this map is no longer kept here',
  },
  /** Each custom tag wears a removal badge while the row is removing tags. */
  'tag.remove.badge': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.5, amplitudeUnit: 'scale',
    says: 'pressing this tag removes it',
  },
  /** The Done and Discard pair rises into the tool row while a note draft stands. */
  'draft.actions.arrive': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 10,
    says: 'the strokes so far are one unfinished note, and this is how it ends',
  },
  /* Character poses own their WAAPI tracks; this registry covers surrounding UI motion. */
  /** Shelf wheel input closes on its horizontal target exponentially; duration is the time constant. */
  'shelf.row.wheel-glide': {
    tier: 'ambient', follow: FOLLOW_S, amplitude: 40, amplitudeUnit: 'px',
  },
  /* Assistant motions cover panel state, job progress, setup and the hosted character. */
  /** The panel wipe and hosted-character step share one clock and the character's seat origin. */
  'panel.open': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long, amplitude: 1, amplitudeUnit: 'opacity',
    says: 'the panel that just opened is the assistant you pressed',
  },
  /** The panel folds to the character button on the same clock used by the first dock-transition beat. */
  'panel.close': {
    tier: 'inform', curve: 'punchy', duration: FORM_LEAVE_S, amplitude: 1, amplitudeUnit: 'opacity',
    says: 'the assistant you were talking to has gone back to her button',
  },
  /** The panel animates its real height when visible content changes. */
  'panel.height': {
    tier: 'inform', curve: 'punchy', duration: PANEL_HEIGHT_S,
    says: 'the panel now holds a different amount of standing content',
  },
  /** A part of the panel changes in place: the status card's paper, a cell's tint, the send seat, a
   *  picture's width, a fade between two pictures of one place, a turned page of reasoning, a row's
   *  control fading where it stands. */
  'panel.repaint': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'this part of the panel now shows another state',
  },
  /** Turns the status card over for a change of session state; a change in place uses panel.repaint. */
  'panel.status.turn': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base, outShare: 0.54,
    outCurve: 'accel', overshootAt: 0.66, landCurve: 'settle',
    says: 'the assistant has moved to a different session state, not just repainted the one it was in',
  },
  /** A new step or record line rises into a list already in view. */
  'panel.row.enter': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 12, amplitudeUnit: 'px',
    says: 'this step is new since you last looked',
  },
  /** A working helper's tag grows from the point of its arrow, the one nearest its area on the map; it leaves as a surface does. */
  'panel.tag.enter': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.1, amplitudeUnit: 'scale',
    says: 'a helper has begun work at this place',
  },
  /** A helper's mark dims while its helper waits or after it was stopped, and comes back when it works again. */
  'panel.helper.dim': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this helper is not at work now',
  },
  /** The tick, exclamation or square of a helper that ended lands in a bite out of its mark. */
  'panel.helper.badge': {
    tier: 'inform', curve: 'snap', duration: DURATIONS.base,
    says: 'this helper has ended, and this is how',
  },
  /** The marked-region outline pulses when an out-of-region write rolls the call back. */
  'panel.region.pulse': {
    tier: 'inform', curve: 'swing', duration: DURATIONS.slow, amplitude: 0.45, amplitudeUnit: 'opacity',
    says: 'your region held, and this is its edge',
  },
  /** A request cell grows in place above the field, whatever it asks. */
  'panel.request.enter': {
    tier: 'inform', curve: 'stiff', amplitude: 0.03, amplitudeUnit: 'scale',
    says: 'something is asked of you here',
  },
  /** The parked character's status chip indicates that work continues while the panel is closed. */
  'panel.chip.folded': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.3, amplitudeUnit: 'scale',
    says: 'the assistant is still working on the map while the panel is shut',
  },
  /** The hosted character scales between floating and docked forms with a weighted landing. */
  'panel.character.pop': {
    tier: 'inform', curve: 'punchy', duration: CHARACTER_POP_S,
    overshootAt: 0.62, landCurve: 'settle',
    outShare: FORM_LEAVE_S / CHARACTER_POP_S, outCurve: 'accel',
    amplitude: 0.34, amplitudeUnit: 'scale',
    says: 'the assistant is sitting in this panel now',
  },
  /** Character hover uses the same growth and spring as neighboring controls. */
  'panel.character.hover': {
    tier: 'ambient', curve: 'stiff', amplitude: HOVER_GROWTH, amplitudeUnit: 'scale',
  },
  /** The interface sheet and ground share one clock while making room for a docked panel. */
  'panel.pin.slide': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'the interface and the panel are sharing the window',
  },
  /** Side switching accelerates through the fully covered midpoint and settles at the destination. */
  'panel.pin.cross': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base, outShare: 1, outCurve: 'accel',
    says: 'the panel is going to the other end of the window, and this is one crossing',
  },
  /** Setup groups move with the panel-height transition when the active step changes. */
  'panel.setup.step': {
    tier: 'inform', curve: 'punchy', duration: PANEL_HEIGHT_S,
    says: 'these are the same controls, standing somewhere else now',
  },
  /** A refused setup key shakes once; static error styling carries the state under reduced motion. */
  'panel.setup.refuse': {
    tier: 'ambient', ...SHAKE,
  },
  /** The field stays one element while it changes between its compact and paragraph sizes. */
  'panel.field.unfold': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is the same field you were typing in, at the size a paragraph needs',
  },
  /** Folded model words open to their full height, and the fade over their last line leaves. */
  'panel.thoughts.open': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is the thinking behind the row you pressed',
  },
  /** The fastest the model's words are written while a backlog waits: `stagger` a grapheme. */
  'panel.thoughts.stream': {
    tier: 'inform', curve: 'linear', duration: DURATIONS.short, stagger: STAGGERS.glyph,
    says: 'new thoughts are arriving',
  },
  /** A step's token, a helper or a picture given with an order joins a group already in view by growing from a point
   *  into its seat, and leaves it the way it came; what one step did in several calls lands one call's kind after
   *  another, `stagger` apart. */
  'panel.step.pop': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.6, amplitudeUnit: 'scale', stagger: STAGGERS.row,
    says: 'this step or helper has just joined the job',
  },
  /** The model's words are written along their line at `stagger` a grapheme; a backlog writes
   *  faster, up to the stream's own pace. */
  'panel.thought.write': {
    tier: 'inform', curve: 'linear', duration: DURATIONS.short, stagger: STAGGERS.written,
    says: 'the assistant is writing these words now',
  },
  /** The window on the model's words follows the line being written. */
  'panel.thought.follow': { tier: 'inform', follow: READING_FOLLOW_S, says: 'the line being written stays in view' },
  /** A picture in the assistant's panel travels from its thumbnail in the field or a job's record to the
   *  window's middle as it grows, over a dim that fades in with it, and back the way it came. */
  'panel.picture.enlarge': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this picture is shown large, or back in its place',
  },
  /** Shared unfold timing for operation details, full prose and management verdicts, and for a cell that joins or leaves a body in view. */
  'panel.detail.unfold': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'here is the rest of what this element holds',
  },
  /** The body's view and the foot's request change: the old view leaves in `outShare` of the time the new one takes to arrive. */
  'panel.zone.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 8, amplitudeUnit: 'px', outShare: 0.5,
    says: 'the panel switched to the screen your press asked for',
  },
  /** Active construction tape moves exactly one stripe period per seamless linear cycle. */
  'panel.tape.crawl': {
    tier: 'ambient', curve: 'linear', duration: 1.6, lengthFrom: 'one stripe period at a slow crawl', loop: true,
    amplitude: TAPE_STRIPE_PX, amplitudeUnit: 'px',
  },
  /** The sleeper's zzz light in sequence, `stagger` apart, and go out together. */
  'character.zzz.plume': {
    tier: 'ambient', curve: 'linear', duration: 2.1, lengthFrom: 'one breath of the sleeper', loop: true,
    stagger: 0.35, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** Confetti over the tour's last card: each piece falls for its own share of `duration` as paper does,
   *  held by drag to a steady speed, swaying up to `amplitude` px either side. */
  'tour.confetti.fall': {
    tier: 'ambient', curve: 'drift', duration: 3.2,
    lengthFrom: 'the middle of the pieces\' falls, each drawn within a quarter of it so no two land together',
    amplitude: 40, amplitudeUnit: 'px',
  },
  /** A painted caret's discrete opacity blink; duration covers one full cycle. */
  'panel.says.caret': {
    tier: 'ambient', curve: 'linear', duration: 1, lengthFrom: 'one blink of the caret', loop: true, amplitude: 1, amplitudeUnit: 'opacity',
  },
  /** A replacement badge uses a baked three-keyframe overshoot after the swap gap. */
  'panel.badge.pop': {
    tier: 'inform', curve: 'linear', duration: DURATIONS.base,
    says: 'this is the badge the assistant is wearing now',
  },
  /** Construction-tape width advances to the completed fraction of the plan. */
  'panel.tape.fill': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this much of the plan is behind you',
  },
  /** A finished job's figures count once from zero and decelerate into their final values. */
  'panel.stat.count': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.slow,
    says: 'this is what the job actually built',
  },
  /* Stylize motions cover the connection form and studio contents inside the shared modal shell. */
  /** Stylize pages leave before the next page enters from the side. */
  'stylize.page.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long, outShare: 0.5, outCurve: 'accel',
    amplitude: 16, amplitudeUnit: 'px',
    says: 'this is the window\'s other page, not a change to the one you were on',
  },
  /** Page parts arrive in reading order with a shared stagger. */
  'stylize.row.stagger': {
    tier: 'ambient', curve: 'punchy', duration: DURATIONS.short, stagger: STAGGERS.row, amplitude: 8, amplitudeUnit: 'px',
  },
  /** Custom-provider setup opens its endpoint-address row between key and model. */
  'stylize.address.unfold': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this connection is one you name yourself, so it needs an address',
  },
  /** The model row's border flashing as a list lands in it. */
  'stylize.model.arrive': {
    tier: 'inform', curve: 'swing', duration: DURATIONS.slow,
    says: 'the endpoint answered, and these are the models it will run',
  },
  /** The primary verb growing once the last ingredient it was waiting on stands. */
  'stylize.button.arm': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long, amplitude: 0.07, amplitudeUnit: 'scale',
    says: 'the connection is complete and this can be pressed now',
  },
  /** New content enters within the permanent status slot. */
  'stylize.status.pop': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'the status line has something it did not say a moment ago',
  },
  'export.preview.status': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'the preview has moved to its next preparation task',
  },
  /** Save and share's picture fades in over the one before, which leaves once it has landed. */
  'export.preview.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'the picture now shows the settings and words you chose',
  },
  /** The blueprint share window's plate turns between every image and the one pressed. */
  'blueprint.share.enlarge': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short,
    says: 'the plate shows the one image pressed, or every image again',
  },
  /** A progress ring (a busy button's, a waiting picture's) follows how far its wait stands: the
   *  steps done, and the step running against the time it was measured to take. */
  'progress.ring': {
    tier: 'inform', follow: FOLLOW_S,
    says: 'the run is this far along',
  },
  /** A refused field shakes horizontally while static error styling preserves the evidence. */
  'stylize.fail.shake': {
    tier: 'inform', ...SHAKE,
    says: 'this is the field the refusal is about',
  },
  /** Three sample cards breathe on the connection page. */
  'stylize.deck.breathe': {
    tier: 'ambient', curve: 'swing', duration: 5.5, lengthFrom: 'one slow breath, the stagger its phase offset', loop: true, stagger: 1.8, amplitude: 6, amplitudeUnit: 'px',
  },
  /** The canvas crossfades between visual treatments of the same map. */
  'stylize.canvas.crossfade': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long,
    says: 'this is the same map drawn another way, not another map',
  },
  /** The two pictures changing places when the corner one is pressed. */
  'stylize.pip.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base, amplitude: 0.04, amplitudeUnit: 'scale',
    says: 'the picture you were looking at and the one in the corner have changed places',
  },
  /** A finished picture arriving on the shelf, where the card for it being made stood. */
  'stylize.card.enter': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.long, amplitude: 0.14, amplitudeUnit: 'scale',
    says: 'this take has just been drawn',
  },
  /** The card for a take being made arriving in its shelf slot, a little short of its size. */
  'stylize.painting.enter': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.short, amplitude: 0.06, amplitudeUnit: 'scale',
    says: 'a take in this style is being made',
  },
  /** The ring on the card for an on-device take follows its reading: the bytes fetched, or the time
   *  drawn against the time measured. */
  'stylize.wait.ring': {
    tier: 'inform', follow: FOLLOW_S,
    says: 'the take is this far along',
  },
  /** The card's ring and spinner trade places, crossfading where they stand. */
  'stylize.wait.swap': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'how far along the take is can be told now, or no longer can',
  },
  /** A retired picture leaves the shelf. */
  'stylize.shelf.retire': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.quick,
    says: 'that picture is off the shelf for good',
  },
  /** A retired slot closes its width and gap so surviving cards reflow continuously. */
  'stylize.shelf.settle': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'the shelf has closed the gap the retired picture left',
  },
  /** The fixed-size pane turns to the selected direction. */
  'stylize.pane.turn': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'the pane is showing the direction you just picked',
  },
  /** The selection ring travels between booklet rows or shelf pictures. */
  'stylize.select.ring': {
    tier: 'inform', curve: 'punchy', duration: DURATIONS.base,
    says: 'this is the one that is chosen now',
  },
  /** The entry button's outer style cards fan five pixels on hover. */
  'stylize.entry.fan': {
    tier: 'ambient', curve: 'stiff', amplitude: 5, amplitudeUnit: 'px',
  },
  /** The hero deck follows the pointer with decreasing travel through its card stack. */
  'stylize.deck.follow': {
    tier: 'ambient', curve: 'stiff', amplitude: 7, amplitudeUnit: 'px',
  },
  /** A press tosses the front sample card and advances the deck. */
  'stylize.deck.shuffle': {
    tier: 'inform', curve: 'stiff',
    says: 'that press turned the deck to another style sample',
  },
} as const satisfies Record<string, Motion>;

export type MotionId = keyof typeof MOTIONS;

/** Ids of the motions that preview a setting. */
export type SampleMotionId = { [K in MotionId]: (typeof MOTIONS)[K]['tier'] extends 'sample' ? K : never }[MotionId];

export { CURVES } from './curves';
