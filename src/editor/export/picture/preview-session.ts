// One share-picture preview as an external store, beside `share-code.ts`'s band: the captures it is
// painted from (the map band, the 3D stills, the maker's lockup), which change of what its surface
// holds takes each again, the wait before a paint, and the picture painted last. The captures are the
// expensive part and run only when the map, the grid, the notes, the illustration or the shots moved;
// a paint is cheap and follows every other change. The surface says what it holds through `watch`
// and reads `snapshot`; how its pictures cross over is the surface's.
import { createSignal } from '../../../core/base/signal';
import type { GridState, MapNotes } from '../../../core/model/types';
import type { Locale } from '../../../core/model/locale';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import type { PictureChoices } from '../../../io/export/types';
import type { HostMark } from '../../../io/export/run/brand';
import type { CameraAngle } from '../../../state/display/view-camera';
import { angleKey } from '../../../view/map3d/capture/stills';
import { shotsOf } from '../../../view/map3d/capture/shot-list';
import type { PictureRange } from './picture-range';
import { captureBaseMap, captureCard3dAngles, loadBrandLockup, paintPreview, type BaseMapSource } from './preview';

/** The side, in px, the map band is captured at: crisp when the preview is zoomed, whatever size the export takes. */
const CAPTURE_PX = 1440;

/** How long the shots stand still before the 3D stills are taken again, in ms: past the shot strip's
 *  own motion, which building the stills' scene on the main thread would stall. */
const STILLS_AFTER_MS = 480;

/** How long the choices stand still before the picture is painted again, in ms. */
const PAINT_AFTER_MS = 50;

/** What a preview's surface holds. */
interface PreviewInput {
  /** A closed preview captures and paints nothing. */
  open: boolean;
  /** The map the picture draws: the range's own map where it shows a range. */
  state: GridState | null;
  /** The range of the map the picture shows (`picture-range.ts`); the whole map when null. */
  range: PictureRange | null;
  options: PictureChoices;
  /** The title and description the picture may show, or null to paint it without its words. */
  words: MapNotes | null;
  /** Read as a paint starts: the summary is a fresh object on every store read. */
  summary: MapProvenanceSummary | null;
  locale: Locale;
  /** The disclosure a model-drawn illustration carries, in the reader's language. */
  aiTag: string;
  /** The chosen illustration's id, or null for the map itself: it changes what the map band is. */
  illustration: string | number | null;
  /** The 3D card's chosen shots (`shots.ts`). */
  shots: CameraAngle[];
  /** The share-code band, or null where the picture carries none. */
  codeImg: HTMLCanvasElement | null;
  /** A band is on its way: the preview keeps its last picture, or its loading state where it has none. */
  codePending: boolean;
  /** The footer's resolved values the text check approved. */
  footerTokens: Record<string, string> | undefined;
  /** The deployment's canonical origin, or the QR its host made. */
  site: string | HostMark;
}

/** A painted preview. */
export interface PreviewPicture {
  /** Rises with each paint. */
  id: number;
  canvas: HTMLCanvasElement;
  /** The preview stood loading as this was painted, so it takes the stage instead of crossing over the one before. */
  overLoading: boolean;
}

interface PreviewState {
  /** No picture of what the surface holds stands yet. */
  loading: boolean;
  /** The map band's capture, which a new view of the picture starts from. */
  baseMap: BaseMapSource | null;
  picture: PreviewPicture | null;
}

interface PreviewSession {
  /** Says what the surface holds now; the first word after `release` or creation takes everything afresh. */
  watch(input: PreviewInput): void;
  snapshot(): PreviewState;
  subscribe(listener: () => void): () => void;
  /** Stops every capture and paint on its way, as a surface going away does, and keeps what stands. */
  release(): void;
}

const shotsKey = (shots: CameraAngle[]): string => shots.map(angleKey).join('|');

export function createPreviewSession(): PreviewSession {
  const store = createSignal<PreviewState>({ loading: true, baseMap: null, picture: null });
  let loading = true;
  let baseMap: BaseMapSource | null = null;
  let picture: PreviewPicture | null = null;
  let card3d: HTMLImageElement[] = [];
  let lockup: HTMLImageElement | null = null;
  let painted = 0;
  /** A paint was made, whether or not the browser gave it a canvas. */
  let everPainted = false;
  let watched: PreviewInput | null = null;
  let stopCapture = (): void => {};
  let stopStills = (): void => {};
  let stopLockup = (): void => {};
  let paintTimer: ReturnType<typeof setTimeout> | null = null;

  const publish = (): void => {
    const now = store.get();
    if (now.loading !== loading || now.baseMap !== baseMap || now.picture !== picture) store.emit({ loading, baseMap, picture });
  };

  /** Paints once what the picture is made of has stood still, in place of a paint still waiting. */
  const repaint = (): void => {
    if (paintTimer !== null) clearTimeout(paintTimer);
    paintTimer = null;
    if (!watched?.open || !baseMap || !watched.state) return;
    // No placeholder band: while a code builds the last complete picture stands.
    if (watched.codePending) { if (!everPainted) loading = true; return; }
    paintTimer = setTimeout(() => {
      paintTimer = null;
      const held = watched;
      if (!held?.state || !baseMap) return;
      const canvas = paintPreview({
        options: held.options, words: held.words, summary: held.summary, state: held.state, locale: held.locale, baseMap,
        card3dAngles: card3d, codeImg: held.codeImg, brandLockup: lockup, footerTokens: held.footerTokens, site: held.site,
        range: held.range?.cells ?? null,
      });
      // A canvas the browser refuses a context leaves the picture before it standing.
      if (canvas) picture = { id: painted++, canvas, overLoading: loading };
      everPainted = true;
      loading = false;
      publish();
    }, PAINT_AFTER_MS);
  };

  return {
    watch(input) {
      const before = watched;
      watched = input;
      const moved = (...keys: (keyof PreviewInput)[]): boolean => !before || keys.some((key) => before[key] !== input[key]);

      if (!before || moved('open', 'state', 'range', 'locale', 'aiTag', 'illustration') || before.options.grid !== input.options.grid
        || before.options.annotations !== input.options.annotations) {
        stopCapture();
        stopCapture = () => {};
        if (input.open && input.state) {
          let alive = true;
          stopCapture = () => { alive = false; };
          loading = true;
          captureBaseMap(CAPTURE_PX, input.options.grid, input.options.annotations, input.aiTag, input.range).then((img) => {
            if (!alive || img === baseMap) return;
            baseMap = img;
            repaint();
            publish();
          }).catch(() => {
            if (!alive) return;
            loading = false;
            publish();
          });
        }
      }

      let stillsMoved = false;
      if (!before || moved('open', 'state') || before.options.card3d !== input.options.card3d || shotsKey(before.shots) !== shotsKey(input.shots)) {
        stopStills();
        stopStills = () => {};
        const { state } = input;
        if (!input.open || !state || !input.options.card3d) {
          card3d = [];
          stillsMoved = true;
        } else {
          let alive = true;
          const timer = setTimeout(() => {
            captureCard3dAngles(state, shotsOf(input.shots, state)).then((imgs) => {
              if (!alive) return;
              card3d = imgs;
              repaint();
              publish();
            }).catch(() => undefined);
          }, STILLS_AFTER_MS);
          stopStills = () => { alive = false; clearTimeout(timer); };
        }
      }

      if (stillsMoved || moved('open', 'options', 'words', 'state', 'range', 'locale', 'codeImg', 'codePending', 'footerTokens', 'site')) repaint();

      if (moved('open', 'locale')) {
        stopLockup();
        stopLockup = () => {};
        if (input.open) {
          let alive = true;
          stopLockup = () => { alive = false; };
          void loadBrandLockup(input.locale).then((img) => {
            if (!alive || img === lockup) return;
            lockup = img;
            repaint();
            publish();
          });
        }
      }
      publish();
    },
    snapshot: () => store.get(),
    subscribe: (listener) => store.subscribe(() => listener()),
    release() {
      stopCapture();
      stopStills();
      stopLockup();
      stopCapture = stopStills = stopLockup = () => {};
      if (paintTimer !== null) clearTimeout(paintTimer);
      paintTimer = null;
      watched = null;
    },
  };
}
