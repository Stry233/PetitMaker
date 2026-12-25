// One share-picture window's export run as an external store, beside `share-code.ts`'s band and the
// review sessions: the one run on its way, what stops it (the window closing, the map or its checked
// pictures changing, the choices changing under a picture readied for a tap), what the run says while
// it works, what it was held for, and the delivery of its picture, a tap-armed one included. The
// window says what it holds through `watch`, reads `snapshot` and presses `start`.
import { createSignal } from '../../../core/base/signal';
import { afterPaint } from '../../../platform/async/after-paint';
import type { PictureChoices, ResolutionKey } from '../../../io/export/types';
import type { HostMark } from '../../../io/export/run/brand';
import type { MapReview } from '../../review/map-review';
import type { ReviewIssue, ReviewResult, TextPart } from '../../review/text-review';
import type { DesignNotes } from '../../../core/model/design-notes';
import { exportImage, shareMapLink, type MapLinkShare } from './image-export';
import type { ShareCodeAsset } from './share-code';
import type { I18nKey } from '../../../i18n/keys';

/** Sends a readied picture from the player's next tap on `button`, inside that tap's own listener. */
type DeliveryTap = (button: HTMLElement, signal: AbortSignal) => Promise<void>;

/** Somewhere a picture goes other than a download. */
interface PictureDelivery {
  id: string;
  /** What the app says once the picture left this way, where that is not an export to a file. */
  doneKey?: I18nKey;
  /** What it hands over can still be lost (a clipboard), so the map is not marked exported. */
  volatile?: boolean;
  /** Sends the picture, or readies it and hands back the tap that sends it, where its container
   *  takes a picture only from inside a tap's own listener. */
  send: (image: Blob) => Promise<DeliveryTap | void>;
}

/** What a window holds that ends a run when it moves. */
interface ImageRunInput {
  open: boolean;
  /** The choices with the map's words: a change clears what the last run was held for, and lets a
   *  picture readied for a tap go, since it is the one the choices before made. */
  options: object;
  map: object | null;
  /** The key of the pictures the map check holds (`review/map-session.ts`). */
  revision: string;
}

interface ImageRunState<D> {
  exporting: boolean;
  /** The text check runs on the export's words. */
  reviewing: boolean;
  /** How far a tiled export has come, or null while the export is not tiled. */
  progress: number | null;
  /** What the words were held for, by the last run, a link share or whoever said so (`hold`). */
  issue: ReviewIssue | null;
  /** Where the run that `issue` held was sending its picture; null for a download and for words
   *  held any other way. An export without the words leaves the same way. */
  heldDelivery: D | null;
  /** A picture its delivery refused as too large, with the size expected to fit. */
  tooLarge: { fits: ResolutionKey | null; delivery: D } | null;
  /** A readied picture waiting for the tap that sends it, under the delivery it waits for: a new
   *  object for each readied picture. */
  tap: { id: string } | null;
  /** A link to the map is being shared. */
  sharingLink: boolean;
}

/** One press of an export control. */
interface ImageRunPress<D> {
  options: PictureChoices;
  /** Export without the title, description and footer text. */
  withoutText?: boolean;
  /** The band the preview built (`image-export.ts:exportImage`). */
  previewCode: ShareCodeAsset | null;
  /** The window offers a range of the map, so the picture is of the range named there (`picture-range.ts`). */
  ranged?: boolean;
  /** The deployment's canonical origin for the maker's band. */
  site: string;
  mark?: (resolution: ResolutionKey) => Promise<HostMark | null>;
  /** Where the picture goes in place of a download. */
  delivery?: D;
  /** The sharer's own design notes the picture's code carries (`image-export.ts:exportImage`). */
  designNotes?: DesignNotes | null;
}

/** The window's checks and notice, which the run shares with its preview. */
interface ImageRunHooks {
  checkMap: () => Promise<MapReview>;
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  /** Stops the text check running or waiting to start. */
  cancelText: () => void;
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
  /** The picture left: the window closes. */
  done: () => void;
}

interface ImageRun<D> {
  /** Says what the window holds now; the first word after `release` or creation compares with nothing. */
  watch(input: ImageRunInput): void;
  snapshot(): ImageRunState<D>;
  subscribe(listener: () => void): () => void;
  /** Runs one export, unless one runs or the window is closed. */
  start(press: ImageRunPress<D>, hooks: ImageRunHooks): Promise<void>;
  /** Stops the run on its way; a picture readied for a tap is let go. */
  cancel(): void;
  /** Arms the readied picture's send on `button`, the control standing for it now: the send runs in
   *  that button's next tap. A button armed before is let go. */
  armTap(button: HTMLElement): void;
  /** Shares a link to the map through `link` once its words, `designNotes` among them, passed `checkText`; called in the press that asked. */
  shareLink(
    options: Parameters<typeof shareMapLink>[0], link: MapLinkShare, checkText: ImageRunHooks['checkText'],
    standing?: Parameters<typeof shareMapLink>[3], designNotes?: DesignNotes | null,
  ): void;
  /** Says what the words are held for, or with null that nothing holds them. */
  hold(issue: ReviewIssue | null): void;
  /** Stops the run, as a window going away does, and leaves what it said. */
  release(): void;
}

export function createImageRun<D extends PictureDelivery = PictureDelivery>(): ImageRun<D> {
  const store = createSignal<ImageRunState<D>>({
    exporting: false, reviewing: false, progress: null, issue: null, heldDelivery: null, tooLarge: null, tap: null, sharingLink: false,
  });
  const set = (change: Partial<ImageRunState<D>>): void => {
    const now = store.get();
    const keys = Object.keys(change) as (keyof ImageRunState<D>)[];
    if (keys.some((key) => now[key] !== change[key])) store.emit({ ...now, ...change });
  };
  let watched: ImageRunInput | null = null;
  let run: AbortController | null = null;
  let arm: ((button: HTMLElement) => void) | null = null;

  const cancel = (): void => {
    run?.abort();
    run = null;
    set({ exporting: false, reviewing: false });
  };

  /** Sends `image` through `delivery`; one it readies for a tap waits for the player's tap on the
   *  delivery's button, armed again on whichever button stands there. */
  async function deliver(delivery: D, image: Blob, signal: AbortSignal): Promise<void> {
    const send = await delivery.send(image);
    if (!send || signal.aborted) return;
    try {
      await new Promise<void>((resolve, reject) => {
        let armed: AbortController | null = null;
        signal.addEventListener('abort', () => { armed?.abort(); reject(signal.reason); }, { once: true });
        arm = (button) => {
          armed?.abort();
          const own = new AbortController();
          armed = own;
          send(button, own.signal).then(resolve, (error: unknown) => { if (!own.signal.aborted) reject(error); });
        };
        set({ tap: { id: delivery.id } });
      });
    } finally {
      arm = null;
      set({ tap: null });
    }
  }

  return {
    watch(input) {
      const before = watched;
      watched = input;
      if (!before || before.open !== input.open) { if (!input.open) cancel(); }
      if (!before || before.options !== input.options) {
        set({ issue: null, heldDelivery: null, tooLarge: null });
        if (store.get().tap) cancel();
      }
      if (!before || before.map !== input.map || before.revision !== input.revision) cancel();
    },
    snapshot: () => store.get(),
    subscribe: (listener) => store.subscribe(() => listener()),
    async start(press, hooks) {
      if (run || !watched?.open) return;
      const controller = new AbortController();
      run = controller;
      const { signal } = controller;
      const { delivery, withoutText = false } = press;
      let begun = false;
      try {
        const outcome = await exportImage(
          {
            options: press.options, withoutText, previewCode: press.previewCode, site: press.site,
            ...(press.ranged !== undefined ? { ranged: press.ranged } : {}), ...(press.mark ? { mark: press.mark } : {}),
            ...(press.designNotes ? { designNotes: press.designNotes } : {}),
          },
          {
            signal,
            checkMap: hooks.checkMap,
            checkText: hooks.checkText,
            begin: () => {
              begun = true;
              set({ issue: null, heldDelivery: null, tooLarge: null });
              if (withoutText) hooks.cancelText();
              signal.addEventListener('abort', hooks.cancelText, { once: true });
              set({ exporting: true });
              return afterPaint(); // the window's busy state paints before the heavy synchronous work begins
            },
            reviewing: (checking) => set({ reviewing: checking }),
            progress: (fraction) => set({ progress: fraction }),
            confirmNotice: hooks.confirmNotice,
            ...(delivery ? { deliver: (image: Blob) => deliver(delivery, image, signal) } : {}),
            ...(delivery?.doneKey ? { deliveredKey: delivery.doneKey } : {}),
            ...(delivery?.volatile ? { volatile: true } : {}),
          },
        );
        if (outcome.status === 'held' && !signal.aborted) set({ issue: outcome.issue, heldDelivery: delivery ?? null });
        if (outcome.status === 'too-large' && delivery && !signal.aborted) set({ tooLarge: { fits: outcome.fits, delivery } });
        if (outcome.status === 'done') hooks.done();
      } finally {
        if (begun) signal.removeEventListener('abort', hooks.cancelText);
        if (run === controller) {
          run = null;
          if (begun) set({ exporting: false, reviewing: false, progress: null });
        }
      }
    },
    cancel,
    armTap(button) { arm?.(button); },
    shareLink(options, link, checkText, standing, designNotes) {
      set({ sharingLink: true, issue: null, heldDelivery: null });
      void shareMapLink(options, link, checkText, standing, designNotes).then((outcome) => {
        set({ sharingLink: false, ...(outcome.status === 'held' ? { issue: outcome.issue } : {}) });
      }, (error: unknown) => {
        // A refused share changed nothing, so it is only logged.
        console.error('[export] link share failed', error);
        set({ sharingLink: false });
      });
    },
    hold(issue) { set({ issue, heldDelivery: null }); },
    release() {
      run?.abort();
      run = null;
      watched = null;
    },
  };
}
