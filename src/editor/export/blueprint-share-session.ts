// The blueprint share window's Image as an external store, beside `share-code.ts`'s band: the set its
// preview shows, composed again once the choices stood still, the picture check started as soon as a
// preview stands, and the one press on its way with what ends it (a choice, the blueprints shared or
// the window closing) and what it was held for. The window says what it holds through `watch`,
// reads `snapshot` and presses `press`.
import { createSignal } from '../../core/base/signal';
import type { Locale } from '../../core/model/locale';
import type { BlueprintImageOptions } from '../../io/export/types';
import type { ReviewIssue, ReviewResult, TextPart } from '../review/text-review';
import {
  beginBlueprintPictureCheck, composeBlueprintShare, exportBlueprintImages, pressShare,
  type BlueprintScope, type BlueprintShareSet, type PressProgress,
} from './blueprint-image-export';

/** How long the choices rest before the images are composed again, in ms: a run of switches composes once. */
const COMPOSE_AFTER_MS = 200;

/** What the window holds. */
interface BlueprintShareInput {
  open: boolean;
  /** The window is open and its card has entered: the images compose from then on. */
  ready: boolean;
  which: BlueprintScope;
  options: BlueprintImageOptions;
  /** The language the images are written in. */
  locale: Locale;
  /** The planet the pictures stand on. */
  template: object | null;
  /** The blueprint library's version (`editing/blueprint`), which moves with every blueprint shown. */
  version: number;
  /** The deployment's canonical origin for the maker's band. */
  site: string;
}

interface BlueprintShareState {
  /** The set the preview shows, null before the first and after a failed composition. */
  composed: BlueprintShareSet | null;
  /** A set for what the window holds is on its way. */
  composing: boolean;
  /** What the last press was held for. */
  issue: ReviewIssue | 'blocked' | null;
  exporting: boolean;
}

/** The window's text check and notice, and its close. */
interface BlueprintSharePress {
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
  /** The images left: the window closes. */
  done: () => void;
}

interface BlueprintShareSession {
  /** Says what the window holds now; the first word after `release` or creation takes everything afresh. */
  watch(input: BlueprintShareInput): void;
  snapshot(): BlueprintShareState;
  subscribe(listener: () => void): () => void;
  /** Exports the previewed set, unless a press runs or no set stands. */
  press(hooks: BlueprintSharePress): Promise<void>;
  /** The share of the running press done at `now`, for the button's ring; 0 before its first step. */
  share(now: number): number;
  /** Stops the composition, the check's start and the press on their way, as a window going away does. */
  release(): void;
}

export function createBlueprintShare(): BlueprintShareSession {
  const store = createSignal<BlueprintShareState>({ composed: null, composing: true, issue: null, exporting: false });
  const set = (change: Partial<BlueprintShareState>): void => {
    const now = store.get();
    const keys = Object.keys(change) as (keyof BlueprintShareState)[];
    if (keys.some((key) => now[key] !== change[key])) store.emit({ ...now, ...change });
  };
  let watched: BlueprintShareInput | null = null;
  let stopCompose = (): void => {};
  let stopCheck = (): void => {};
  let run: AbortController | null = null;
  let progress: PressProgress | null = null;

  /** The picture check of the blueprints shared starts once their previews stand, so a press waits less. */
  const startCheck = (): void => {
    stopCheck();
    stopCheck = () => {};
    if (!watched?.ready || store.get().composed === null) return;
    const controller = new AbortController();
    stopCheck = () => controller.abort();
    beginBlueprintPictureCheck(watched.which, controller.signal);
  };

  const landed = (composed: BlueprintShareSet | null): void => {
    const previewed = store.get().composed !== null;
    set({ composed, composing: false });
    if (previewed !== (composed !== null)) startCheck();
  };

  return {
    watch(input) {
      const before = watched;
      watched = input;
      const moved = (...keys: (keyof BlueprintShareInput)[]): boolean => !before || keys.some((key) => before[key] !== input[key]);

      if (moved('ready', 'which', 'options', 'locale', 'template', 'version')) {
        stopCompose();
        stopCompose = () => {};
        if (input.ready) {
          const controller = new AbortController();
          set({ composing: true });
          const timer = setTimeout(() => {
            void composeBlueprintShare({ which: input.which, options: input.options, site: input.site }, controller.signal).then((made) => {
              if (!controller.signal.aborted) landed(made);
            }, (e: unknown) => {
              console.error('[export] blueprint preview failed', e);
              if (!controller.signal.aborted) landed(null);
            });
          }, COMPOSE_AFTER_MS);
          stopCompose = () => { controller.abort(); clearTimeout(timer); };
        }
      }

      if (moved('ready', 'which', 'template', 'version')) startCheck();

      // A press is for the choices and the blueprints it was made on.
      if (!before || moved('options', 'open') || JSON.stringify(before.which) !== JSON.stringify(input.which)) {
        run?.abort();
        run = null;
        set({ issue: null, exporting: false });
      }
    },
    snapshot: () => store.get(),
    subscribe: (listener) => store.subscribe(() => listener()),
    async press(hooks) {
      const { composed } = store.get();
      if (run || !composed || !watched) return;
      const { which, options, site } = watched;
      const controller = new AbortController();
      run = controller;
      progress = null;
      set({ exporting: true, issue: null });
      try {
        const outcome = await exportBlueprintImages({ which, options, site, composed }, {
          signal: controller.signal,
          checkText: hooks.checkText,
          confirmNotice: hooks.confirmNotice,
          progress: (at) => { if (run === controller) progress = at; },
        });
        if (controller.signal.aborted) return;
        if (outcome.status === 'held') set({ issue: outcome.issue });
        if (outcome.status === 'blocked') set({ issue: 'blocked' });
        if (outcome.status === 'done') hooks.done();
      } finally {
        if (run === controller) {
          run = null;
          set({ exporting: false });
        }
      }
    },
    share: (now) => (progress ? pressShare(progress, now) : 0),
    release() {
      stopCompose();
      stopCheck();
      stopCompose = stopCheck = () => {};
      run?.abort();
      watched = null;
    },
  };
}
