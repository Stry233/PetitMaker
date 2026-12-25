/**
 * The order of a visit's greetings, as one external store: What's new speaks first, then the arrival
 * notice, then the menu's speech bubbles, each when its rule in `state/onboarding/greetings.ts` lets
 * it. The page that presents them attends (`attendGreetings`) and says whether its boot splash
 * stands; the surfaces read `greetings()` and show what stands, so none of them decides when to look.
 *
 * The facts are read once the turn that changed one has ended: a window that closes as another
 * opens, or the start question asked as the tips close, is read as its outcome and never halfway.
 */
import { createSignal } from '../../core/base/signal';
import type { MapTemplate } from '../../core/model/types';
import { bubblesReleased, greetingGate, shellEngagedIn, whatsNewStep } from '../../state/onboarding/greetings';
import { tourSettled, tourVisitStanding, type TourStanding } from '../../state/onboarding/tour-offer';
import { useEditorStore, type EditorStore } from '../../state/store';
import { subscribeArrival, type Arrival } from '../opening/arrival';
import { chosenSurfacesOpen, subscribeChosenSurfaces, watchVisitorEngaged } from '../opening/visitor-engaged';
import { greetWhatsNew } from './whats-new';

/** An arrival notice on screen. */
export interface StandingArrival {
  arrival: Arrival;
  /** The planet arrived on, as the map held it when the notice went up, so a notice already up
   *  keeps describing the arrival it was said for. */
  template: MapTemplate;
  /** Counts the notices this page has said. It keys the notice's clock, so an arrival that replaces
   *  one already up (the saved session resumed under a standing notice) starts the clock whole. */
  seq: number;
}

/** What stands of a visit's greetings. What's new stands as the store's window. */
export interface Greetings {
  /** The arrival notice on screen, or null. */
  arrival: StandingArrival | null;
  /** Whether the menu's bubbles may speak (`bubblesReleased`) as far as the page's state says; whether
   *  a standing arrival notice covers the band they point into is the layout's, so their surface adds it. */
  bubbles: boolean;
}

/** What the presenting page gives that this layer cannot reach. */
interface GreetingsPage {
  /** The bundled notes in a reader's language, which `legal` holds above this layer. */
  changelog: (locale: string) => string;
}

let page: GreetingsPage | null = null;
/** Ends the attending page's watches. */
let leave = (): void => {};
/** The boot splash covers the app; taken to stand until the page says. */
let splashActive = true;
/** Where this browser stood with the tour as the page found it, read as the page attends. */
let standing: TourStanding = 'offered';
let whatsNewDecided = false;
/** An arrival announced and not yet said. */
let pending: Arrival | null = null;
let seq = 0;
let stopEngagedWatch = (): void => {};
let current: Greetings = { arrival: null, bubbles: false };
const moved = createSignal();
let queued = false;

/** The store's fields the rules read, by identity: a change to none of them asks for no reading. */
type Read = readonly [
  EditorStore['tourRunning'], EditorStore['modals'], EditorStore['repairSession'], EditorStore['gridState'],
  EditorStore['planetSession'], EditorStore['assistantOpen'],
];
function readOf(s: EditorStore): Read {
  return [s.tourRunning, s.modals, s.repairSession, s.gridState, s.planetSession, s.assistantOpen];
}
let lastRead: Read | null = null;

/** Asks for one reading at the end of this turn. */
function look(): void {
  if (queued || !page) return;
  queued = true;
  queueMicrotask(settle);
}

/** Stands `next` as the arrival notice, with the watch that takes it down once the visitor sets to
 *  work; a notice replacing one keeps the watch the first began. */
function stand(next: StandingArrival | null, bubbles: boolean = current.bubbles): void {
  const was = current.arrival;
  if (next === was && bubbles === current.bubbles) return;
  if (was && !next) { stopEngagedWatch(); stopEngagedWatch = () => {}; }
  current = { arrival: next, bubbles };
  if (next && !was) stopEngagedWatch = watchVisitorEngaged(takeArrivalDown);
  moved.emit();
}

/** One reading, in the greetings' order. */
function settle(): void {
  queued = false;
  const attended = page;
  if (!attended) return;
  const outside = { splashActive, tourSettled: tourSettled() };
  // What's new speaks first, so its window is open before the others look.
  if (!whatsNewDecided) {
    const s = useEditorStore.getState();
    const step = whatsNewStep(standing, s, outside);
    if (step !== 'wait') {
      whatsNewDecided = true;
      greetWhatsNew(step, () => attended.changelog(s.locale));
    }
  }
  const s = useEditorStore.getState();
  lastRead = readOf(s);
  let arrival = current.arrival;
  // A landmark repair asked over the notice: it waits as an arrival announced then would.
  if (arrival && s.repairSession !== null) {
    pending ??= arrival.arrival;
    arrival = null;
  }
  // A greeting standing is withdrawn as soon as the visitor sets to work, so none goes up then. The
  // windows and the assistant are read off the store, which ui's publication trails by a render.
  const template = s.gridState?.template;
  if (pending && template && greetingGate(s, outside) && !chosenSurfacesOpen() && !shellEngagedIn(s, false)) {
    seq += 1;
    arrival = { arrival: pending, template, seq };
    pending = null;
  }
  stand(arrival, bubblesReleased(s, outside, false));
}

/** The page that presents the greetings attends, once the session has made the visit's offer of the
 *  tips (`session/greetings.ts:offerTourAtStart`): from here the arrivals announced are this
 *  store's to say, and What's new is decided once. Returns what the page's leaving calls, which ends
 *  the watches and keeps what stands and what waits, so a page that attends again (a strict-mode
 *  remount) finds the arrival it was handed. */
export function attendGreetings(by: GreetingsPage): () => void {
  page = by;
  standing = tourVisitStanding();
  const stops = [
    subscribeArrival((arrival) => { pending = arrival; look(); }),
    subscribeChosenSurfaces(look),
    useEditorStore.subscribe((s) => {
      const read = readOf(s);
      if (lastRead && read.every((field, i) => field === lastRead![i])) return;
      lastRead = read;
      look();
    }),
  ];
  leave = () => { for (const stop of stops) stop(); };
  look();
  return () => {
    if (page !== by) return;
    page = null;
    leave();
    leave = () => {};
    lastRead = null;
  };
}

/** The page says whether its boot splash still covers the app. */
export function setGreetingsSplash(active: boolean): void {
  if (splashActive === active) return;
  splashActive = active;
  look();
}

/** What stands, the same object until it changes. */
export function greetings(): Greetings {
  return current;
}

export function subscribeGreetings(listener: () => void): () => void {
  return moved.subscribe(listener);
}

/** Takes the standing arrival notice down, as its answers, its clock and the visitor setting to work do. */
export function takeArrivalDown(): void {
  stand(null);
}

/** Tests only: a page that has greeted nothing, attended by no one. */
export function __resetGreetings(): void {
  leave();
  leave = () => {};
  page = null;
  splashActive = true;
  standing = 'offered';
  whatsNewDecided = false;
  pending = null;
  seq = 0;
  stopEngagedWatch();
  stopEngagedWatch = () => {};
  current = { arrival: null, bubbles: false };
  lastRead = null;
  queued = false;
}
