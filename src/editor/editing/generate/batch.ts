/**
 * The generate shelf's batch against the live map, or the map a Help figure hands in.
 * `createGenerateBatch` is the session's external store: it reads the recipe, the painted region and
 * the maze's ends itself, deals a picture kind's hand, holds the pictures and flags the shelf shows,
 * lands one card at a time and writes the landed card to the store after the run lands. The live
 * shelf's batch is on show while it is open (`landCard`, `clearLastRun`); this module never renders.
 */
import type { EditContext } from '../../../core/commands/edit-context';
import type { GridState, MacroCoord, Rotation } from '../../../core/model/types';
import { CANDIDATES, KIND_ENGINE, batchSeeds, type GenerateKind, type KindSettings, type StencilKind } from '../../../tools/generation/kinds';
import type { ResolvedMazeGates } from '../../../tools/generation/recipe';
import { PLANET_MAX_CELLS } from '../../../core/model/planet/planet';
import { scopeRequestFor } from '../../../tools/generation/facts';
import type { PlanInputs, StencilBox, StencilFillKind, StencilSource } from '../../../tools/generation/stencil';
import { clearGenerated, hasRunToClear, type Candidate, type Outcome } from '../../operations';
import { host } from '../../host/host';
import { currentEditor } from '../../live/context';
import { hasCustomCard } from '../custom-card';
import { recipeElevation, type GenerateRecipeController } from '../generate-recipe';
import { regionOf } from '../../../state/editing/region';
import { useEditorStore } from '../../../state/store';
import { createSignal } from '../../../core/base/signal';
import {
  CUSTOM, cardRecipe, landCandidate, runBatch, runOwn, shotFrameFor, stencilInputs,
  type BatchSettings, type Landing, type Shot, type ShotFrame, type ShotSize, type Sink, type Slots,
} from './cards';
import { dealHand, samplePool, type StencilSample } from './samples';
import type { MazeEndId, MazeEndsController } from '../maze-ends';

interface BatchKeyParts {
  kind: GenerateKind; richness: number; maxElevation: number; corridorWidth: number;
  entranceCount: number;
  /** The maze's chosen ends, for a kind with gates. */
  gates: ResolvedMazeGates | null;
  /** A picture kind's material and knobs and the box it fills; null for the other kinds. */
  stencil: { fill: StencilFillKind; item: string | null; contrast: number; facing: Rotation; box: StencilBox | null } | null;
}

/** The batch's identity: every setting its cards are a function of, the seeds aside. */
function batchKey(p: BatchKeyParts): string {
  return JSON.stringify([
    p.kind, p.richness, p.maxElevation, p.corridorWidth, KIND_ENGINE[p.kind].gates ? [p.entranceCount, p.gates] : null,
    p.stencil ? [p.stencil.fill, p.stencil.item, p.stencil.contrast, p.stencil.box, p.stencil.facing] : null,
  ]);
}

/** What the shelf shows of its batch. */
interface BatchView {
  shots: readonly Shot[];
  customShot: Shot;
  customPending: boolean;
  previewing: boolean;
  /** The card whose run is on its way to the map; one lands at a time. */
  landingIndex: number | null;
  /** The card whose run threw and rolled itself back, said for `failedMs`. */
  failedIndex: number | null;
}

/** What only the page can tell the batch: whether the faces its letters draw in have arrived, and
 *  whether the own card's typed text passed its check. */
interface PageInputs { fontsReady: boolean; ownFontsReady: boolean; ownAllowed: boolean }

/** The maze's ends as the batch reads and tells them. */
type EndsSession = Pick<MazeEndsController, 'gates' | 'landing' | 'landed' | 'standingSeed' | 'forgetLanded' | 'cancelDrag' | 'dropEnd'>;

/** What the batch is built from now: the recipe, the map and its painted region, read together. */
interface BatchRead {
  kind: GenerateKind;
  /** What a picture kind reads ahead of the run; null for a kind built from its recipe alone. */
  input: StencilKind | null;
  /** The painted region, or null for the whole map: what a run takes. */
  scope: MacroCoord[] | null;
  /** Whether a picture may be taken now: a map stands and no region is being painted. */
  ready: boolean;
  settings: BatchSettings;
  base: number;
  seeds: readonly number[];
  customSeed: number | null;
  /** A picture kind's dealt samples. */
  hand: readonly StencilSample[];
  /** The own card's input, before its check. */
  ownSample: StencilSource | null;
  box: StencilBox | null;
  fits: boolean;
  planInputs: PlanInputs | null;
  wordFits: (sample: StencilSource | null) => boolean;
  shotFrame: ShotFrame;
  /** The batch's identity: every setting its cards are a function of, the seeds aside. */
  key: string;
}

/** What became of a dropped maze end. The end took `cell`: `relaid` where the maze run standing on the
 *  map is laid again with the new pair, at once or once the run now landing is down, `moved` where no
 *  run stands to lay again. Or it stayed: `nowhere` where nothing at the drop can take an end, `unset`
 *  while the ends are not being chosen, `closed` with no shelf open. */
export type EndDrop = { drop: 'relaid' | 'moved'; cell: MacroCoord } | { drop: 'nowhere' | 'unset' | 'closed' };

/** The terrain cells a dropped end may name on either axis: a custom planet's widest side and as far
 *  again past each edge, since a drop off the map takes the nearest door on the maze's edge. */
export const MAZE_END_CELLS = { min: -PLANET_MAX_CELLS, max: 2 * PLANET_MAX_CELLS - 1 } as const;

/** What became of a card's press: `unavailable` for a card that cannot land now, `busy` while
 *  another lands, `closed` with no shelf open; `cancelled` covers a run its report refused. */
export type CardLanding = 'landed' | 'cancelled' | 'failed' | 'busy' | 'unavailable' | 'closed';

interface BatchOptions {
  /** How a card is photographed. */
  shotSize: ShotSize;
  /** How long a card says its run did not build, in ms. */
  failedMs: number;
  /** The recipe the cards are dealt from. */
  recipe: Pick<GenerateRecipeController, 'get'>;
  /** The maze's ends, where the surface lets the visitor choose them. */
  ends?: EndsSession;
  /** The map the cards build against where it is not the live editor's (a Help figure's sandbox);
   *  such a batch reads no painted region, lands nothing and leaves the store alone. */
  kit?: EditContext;
}

interface GenerateBatch {
  get(): BatchView;
  subscribe(listener: () => void): () => void;
  /** What the batch is built from now. */
  read(): BatchRead;
  /** The page says what only it knows; the next pass and the next landing read it. */
  publish(inputs: PageInputs): void;
  /** Starts a pass over the dealt cards; returns its disposer. */
  previewBatch(): (() => void) | undefined;
  /** Starts a pass over the visitor's own card; returns its disposer. */
  previewOwn(): (() => void) | undefined;
  candidateAt(index: number): Candidate | null;
  /** Lands card `index`'s run, unless one is on its way: its run stands as the landed card once it lands. */
  landCard(index: number): Promise<CardLanding>;
  /** The own card's recipe changed: it is let go if it is the card standing on the map. */
  ownChanged(): void;
  /** Puts a live batch on show, so a card's command lands on it; returns the take-down. */
  show(): () => void;
  /** The shelf closed: the landing on its way is cancelled and the landed card let go. */
  dispose(): void;
}

/** What a batch on show answers for. */
interface ShownBatch {
  landCard(index: number): Promise<CardLanding>;
  /** A maze end was dropped on `cell`: the ends take it, and where a run stands it lands again at
   *  its own recipe number with the new pair, one drop making one generation and one undo step. */
  dropEnd(which: MazeEndId, cell: MacroCoord): EndDrop;
  /** The last run left the map (Clear): the landed card and the maze's landed ends go with it. */
  runCleared(): void;
  /** The kind the shelf's recipe holds. */
  kind(): GenerateKind;
}

/** The live shelves' batches while they are open, the newest last: a Help page stands the shelf
 *  itself over the frame's. */
const onShow: ShownBatch[] = [];

const NO_REGION: MacroCoord[] = [];

/** Everything a picture kind's inputs are a function of. */
type StencilKey = readonly [GridState | null, MacroCoord[], GenerateKind, StencilFillKind, string | null, number, Rotation];

/** `make`'s answer for the key it was last asked with, its members compared by identity. */
function latest<K extends readonly unknown[], V>(make: (key: K) => V): (key: K) => V {
  let last: { key: K; value: V } | null = null;
  return (key) => {
    if (!last || last.key.some((v, i) => !Object.is(v, key[i]))) last = { key, value: make(key) };
    return last.value;
  };
}

export function createGenerateBatch(options: BatchOptions): GenerateBatch {
  const { shotSize, failedMs, recipe, ends, kit } = options;
  let view: BatchView = {
    shots: Array(CANDIDATES).fill(undefined), customShot: null, customPending: false, previewing: false,
    landingIndex: null, failedIndex: null,
  };
  const published = createSignal();
  const set = (next: Partial<BatchView>): void => {
    view = { ...view, ...next };
    published.emit();
  };
  const slots: Slots = {
    plans: { current: Array(CANDIDATES + 1).fill(null) },
    candidates: { current: Array(CANDIDATES).fill(null) },
    own: { current: null },
  };
  let page: PageInputs = { fontsReady: true, ownFontsReady: true, ownAllowed: true };
  let failedTimer: ReturnType<typeof setTimeout> | null = null;
  let landing: Landing | null = null;

  const stencilOf = latest(([grid, region, kind, fill, item, contrast, facing]: StencilKey) =>
    stencilInputs(grid, region, { kind, fill, item, contrast, facing }));
  /** Dealt by the same base seed the terrain kinds draw from. */
  const handOf = latest(([input, base]: readonly [StencilKind | null, number]): readonly StencilSample[] => (input ? dealHand(samplePool(input), base) : []));
  const frameOf = latest(([region, grid]: readonly [MacroCoord[], GridState | null]) => shotFrameFor(region, grid, shotSize.aspect));

  const read = (): BatchRead => {
    const store = useEditorStore.getState();
    const grid = kit ? kit.state : store.gridState;
    const region = kit ? NO_REGION : regionOf(store, 'generator');
    const state = recipe.get();
    const { kind, richness, corridorWidth, entranceCount, fillItem, contrast, facing } = state;
    const { base, customSeed, fillKind } = state.byKind[kind];
    const { input, gates: gated } = KIND_ENGINE[kind];
    const fill = input ? fillKind : 'mountain';
    const scope = region.length > 0 ? region : null;
    const maxElevation = recipeElevation(state);
    const gates = ends?.gates({ maze: gated, gridState: grid, scope, corridorWidth }) ?? null;
    const { box, fits, planInputs, wordFits } = stencilOf([grid, region, kind, fill, fillItem, contrast, facing]);
    const ownSample = input === 'text'
      ? (state.ownText ? { text: state.ownText } : null)
      : input === 'image' ? (state.ownImage ? { src: state.ownImage.src } : null) : null;
    return {
      kind, input, scope, ready: !!grid && (!!kit || !store.selectingRegion),
      settings: { kind, richness, maxElevation, corridorWidth, entranceCount, gates },
      base, seeds: batchSeeds(base), customSeed, hand: handOf([input, base]), ownSample, box, fits, planInputs, wordFits,
      shotFrame: frameOf([region, grid]),
      key: batchKey({
        kind, richness, maxElevation, corridorWidth, entranceCount, gates,
        stencil: input ? { fill, item: fillItem, contrast, facing, box } : null,
      }),
    };
  };
  /** What both passes read alike. */
  const passInputs = (now: BatchRead) => ({
    stencil: now.input !== null, fits: now.fits, ready: now.ready, base: now.base, settings: now.settings,
    scope: now.scope, planInputs: now.planInputs, wordFits: now.wordFits, shotFrame: now.shotFrame,
  });

  const clearFailed = (): void => {
    if (failedTimer) clearTimeout(failedTimer);
    failedTimer = null;
    if (view.failedIndex !== null) set({ failedIndex: null });
  };
  const letGoStored = (): void => {
    const store = useEditorStore.getState();
    if (!kit && store.generateApplied) store.setGenerateApplied(null);
  };
  /** Lets go of the landed card and leaves its run standing: the click was the answer, and undo is
   *  the way back. A maze end's drag goes with it. */
  const forgetApplied = (): void => {
    ends?.cancelDrag();
    letGoStored();
  };
  const sink: Sink = {
    setShots: (next) => set({ shots: typeof next === 'function' ? next([...view.shots]) : next }),
    setPreviewing: (previewing) => set({ previewing }),
    setCustomShot: (customShot) => set({ customShot }),
    setCustomPending: (customPending) => set({ customPending }),
    forgetApplied, clearFailed,
    editor: () => kit ?? currentEditor(),
  };
  const candidateAt = (i: number): Candidate | null => (i === CUSTOM ? slots.own.current : slots.candidates.current[i] ?? null);

  /** The pair a drop asked for while a run was landing, laid once that run is down. */
  let dropped: ResolvedMazeGates | null = null;
  const settle = async (index: number, run: Landing, seed: number | null): Promise<CardLanding> => {
    let outcome: Outcome | null = null;
    try {
      outcome = await run.done;
      if (!outcome) return 'cancelled';
      if (index >= 0) useEditorStore.getState().setGenerateApplied(index);
      return 'landed';
    } catch {
      set({ failedIndex: index });
      failedTimer = setTimeout(() => { failedTimer = null; set({ failedIndex: null }); }, failedMs);
      return 'failed';
    } finally {
      if (landing === run) landing = null;
      set({ landingIndex: null });
      ends?.landed(outcome, { seed });
      const next = dropped;
      dropped = null;
      if (next) relandStanding(next);
    }
  };

  /** `over` holds settings moved out from under a standing run, which needs no picture of the card. */
  const landCard = (index: number, over?: Partial<KindSettings>): Promise<CardLanding> => {
    const now = read();
    const stencil = now.input !== null;
    // The own card lands only where the build offers it, and a picture kind's only what the visitor
    // gave it: its plan slot may still hold the other picture kind's.
    const ownMissing = index === CUSTOM && (!hasCustomCard(now.kind) || (stencil && !now.ownSample));
    if (kit || ownMissing) return Promise.resolve('unavailable');
    const card = cardRecipe({
      index, stencil, base: now.base, customSeed: now.customSeed, seeds: now.seeds,
      plan: stencil ? slots.plans.current[index] ?? null : null, fits: now.fits,
      pending: !over && (index === CUSTOM ? view.customPending : view.previewing && view.shots[index] === undefined),
      ownAllowed: page.ownAllowed,
    });
    if (!card) return Promise.resolve('unavailable');
    const { seed } = card;
    ends?.cancelDrag();
    if (view.landingIndex !== null) return Promise.resolve('busy');
    const run = landCandidate({
      settings: now.settings, seed, plan: card.plan, ...(over ? { over } : {}), candidate: candidateAt(index),
      region: now.scope, stencil: now.input,
    });
    if (!run) return Promise.resolve('unavailable');
    letGoStored();
    clearFailed();
    ends?.landing();
    landing = run;
    set({ landingIndex: index });
    return settle(index, run, seed);
  };
  /** A dropped end lays the standing maze again at its own recipe number with `gates`; a drop while a
   *  run lands waits for it, the last drop's pair standing. False where no run stands to lay again. */
  function relandStanding(gates: ResolvedMazeGates): boolean {
    const seed = kit ? null : ends?.standingSeed() ?? null;
    if (seed === null) return false;
    if (view.landingIndex !== null) { dropped = gates; return true; }
    const now = read();
    const run = landCandidate({ settings: now.settings, seed, plan: null, over: { gates }, candidate: null, region: now.scope, stencil: now.input });
    if (!run) return false;
    // The card dealt that recipe number, where one still shows it; -1 where none does.
    const index = now.seeds.indexOf(seed);
    letGoStored();
    clearFailed();
    ends?.landing();
    landing = run;
    set({ landingIndex: index });
    void settle(index, run, seed);
    return true;
  }
  const shown: ShownBatch = {
    landCard: (index) => landCard(index),
    dropEnd(which, cell) {
      const moved = ends?.dropEnd(which, cell) ?? 'unset';
      if (typeof moved === 'string') return { drop: moved };
      return { drop: relandStanding(moved) ? 'relaid' : 'moved', cell: moved[which]! };
    },
    runCleared() {
      forgetApplied();
      ends?.forgetLanded();
    },
    kind: () => recipe.get().kind,
  };

  return {
    get: () => view,
    subscribe: (listener) => published.subscribe(listener),
    read,
    publish(inputs) { page = inputs; },
    previewBatch() {
      const now = read();
      return runBatch({ ...passInputs(now), fontsReady: page.fontsReady, hand: now.hand, seeds: now.seeds }, slots, sink, shotSize);
    },
    previewOwn() {
      const now = read();
      return runOwn({
        ...passInputs(now), ownFontsReady: page.ownFontsReady, ownSample: page.ownAllowed ? now.ownSample : null, customSeed: now.customSeed,
      }, slots, sink, shotSize);
    },
    candidateAt,
    landCard: shown.landCard,
    ownChanged() {
      if (!kit && useEditorStore.getState().generateApplied?.card === CUSTOM) forgetApplied();
    },
    show() {
      if (kit) return () => {};
      onShow.push(shown);
      return () => {
        const at = onShow.indexOf(shown);
        if (at >= 0) onShow.splice(at, 1);
      };
    },
    dispose() {
      clearFailed();
      landing?.abort();
      letGoStored();
    },
  };
}

/** Lands card `index` of the batch on show, the visitor's own card standing after the dealt ones. */
export function landCard(index: number): Promise<CardLanding> {
  const batch = onShow[onShow.length - 1];
  return batch ? batch.landCard(index) : Promise.resolve('closed');
}

/** Drops a maze end of the batch on show on the terrain cell `cell`, as dropping its mark there does. */
export function dropMazeEnd(which: MazeEndId, cell: MacroCoord): EndDrop {
  const batch = onShow[onShow.length - 1];
  return batch ? batch.dropEnd(which, cell) : { drop: 'closed' };
}

/** How a Clear ended: the last run was taken back, no run stands on the map to take back, or no map is open. */
export type RunClearing = 'cleared' | 'no-run' | 'no-map';

/** Clears the last run, bounded by its region and sparing placements made by hand there, and tells
 *  the batches on show. A map not generated on since it was opened is left as it is. */
export function clearLastRun(): RunClearing {
  const kit = currentEditor();
  if (!kit) return 'no-map';
  if (!hasRunToClear(kit.state)) return 'no-run';
  clearGenerated(kit, { region: null });
  host.resync();
  for (const batch of [...onShow]) batch.runCleared();
  return 'cleared';
}

/** Starts painting Generate's region as the shelf's scope chip does, with the brush the kind on show
 *  asks for (`scopeRequestFor`); false with no shelf open. */
export function paintGenerateScope(): boolean {
  const batch = onShow[onShow.length - 1];
  if (!batch) return false;
  useEditorStore.getState().setSelectingRegion(true, 'generator', scopeRequestFor(batch.kind()));
  return true;
}
