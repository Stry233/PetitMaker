/**
 * The mounted shell's own overlay/chrome state: which modals are open, the context menu / 3D-shots
 * editor, and the shell's own furniture state (the assistant's open flag). A
 * shell replaces exactly this slice, so a field only one surface reads still belongs here. The
 * welcome tour's run is its own slice (`tour.ts`).
 *
 * Every setter here reads at most its own fields, except that `setContextMenu` refuses to open
 * while the tour runs (`tourRunning`) and stamps the map and arming it opens over
 * (`editing/intent.ts:surfaceTicket`), and `setInputMode`, which ends the edit slice's touch
 * latches on leaving touch mode and puts the new mode's UI scale in force. No field holds an engine
 * handle and nothing here imports `engine`.
 */
import { LENS_RANGE, type SceneView } from '../display/scene-view';
import { clamp } from '../../core/base/math';
import type { StateCreator } from 'zustand';
import type { BlockRef } from '../selection/selection';
import type { GridState } from '../../core/model/types';
import type { CameraAngle } from '../display/view-camera';
import { KEEPS_SEVERAL_MAPS } from '../../platform/build/edition';
import { readLayoutShape, type LayoutShape } from '../../platform/device/layout-shape';
import type { InputMode } from '../../platform/device/input-mode';
import { readPref, writePref } from '../../platform/storage/prefs';
import { UI_ZOOM_PREFS, type DockSide } from '../../platform/storage/setting-values';
import { scaleProfileOf } from '../display/ui-scale';
import type { EditSlice } from './edit';
import { staleSurfaceFields, surfaceTicket, type SurfaceTicket } from '../editing/intent';
import type { EventBus } from '../../core/commands/event-bus';
import type { EditorEvents } from '../editing/events';
import { ANNOTATION_SESSION_RESET } from './annotations';
import { freshStrip, interfaceHideable, type BlueprintStep, type BlueprintUi } from './blueprint';
import { framePose } from '../session/frame-pose';
import type { PlanetSessionSlice } from './planet-session';
import type { RepairSessionSlice } from './repair-session';
import type { PrefsSlice } from './prefs';
import { MAP_EDITING_RESET, type TourSlice } from './tour';

/** The save-and-share window's sections, in its tabs' order: the save file, the share picture, the build checklist. */
export const SHARE_SECTIONS = ['keep', 'friend', 'stats'] as const;
export type ShareSection = (typeof SHARE_SECTIONS)[number];

/** The documents About opens, each by its id; `legal/site-paths.ts` files a document's slug under it. */
export type DocId = 'privacy' | 'terms' | 'license' | 'third-party' | 'asset-licenses' | 'about' | 'security' | 'contact' | 'changelog';

/** What Save and share exports of the map: the whole map, or with `part` the load regions from the
 *  region labelled `from` to the one labelled `to`, which the labels then must both name. The labels
 *  are kept while the whole map is chosen, so choosing part again finds them as they were. */
export interface ShareRange {
  readonly part: boolean;
  readonly from: string;
  readonly to: string;
}

/** The whole map. */
export const NO_SHARE_RANGE: ShareRange = { part: false, from: '', to: '' };

/** The blueprint share window's sections, in its tabs' order: the file, the images, the checklist. */
export const BLUEPRINT_SHARE_SECTIONS = ['file', 'image', 'list'] as const;
export type BlueprintShareSection = (typeof BLUEPRINT_SHARE_SECTIONS)[number];

/** What the blueprint share window shares: the blueprints the ids name, in the order the explorer
 *  shows them, or a folder's. */
export interface BlueprintShareTarget {
  which: readonly string[] | { folder: string };
}

/** Every overlay the editor can open. Adding a modal is one member here plus its component. */
export const MODAL_IDS = [
  'help', 'keyboard', 'settings', 'about', 'newProject',
  'preview3d', 'import', 'regionLoad',
  // The save-and-share window; `openShare` names the section it opens at.
  'share',
  // Blueprint's share window over what `openBlueprintShare` names.
  'blueprintShare',
  // The dedicated stylize window, reached from the export controls' own entry group.
  'stylize',
  // The release notes a returning browser has not read yet.
  'whatsNew',
  // Import planet's window over Change Planet: from a planet file or from a game video.
  'planetImport',
  // How to move what a just-opened map held under the planet's landmarks.
  'landmarkRepair',
  // The start question: how the map starts, asked once per browser (`editor/greetings/start-choice.ts`).
  'startChoice',
  // The maps this browser keeps: the library's window.
  'maps',
] as const;
export type ModalId = typeof MODAL_IDS[number];

/** The window the planet entry opens, for the menu's row, its key and every other caller: the stored
 *  maps, whose first card leads to the planet choice, where the build keeps several maps, else the
 *  planet choice itself. */
export const PLANET_ENTRY: ModalId = KEEPS_SEVERAL_MAPS ? 'maps' : 'newProject';

/** Whether any window other than `except` is open, Save and share folded away for its range counting
 *  as closed. The one reading of "a modal is up"; the keyboard gate's lock in
 *  `platform/channels/overlay-state.ts` also counts the tour and the what's-this layer, which are not windows. */
export function anyModalOpen(s: { modals: Record<ModalId, boolean>; shareFolded?: boolean }, except?: ModalId): boolean {
  return MODAL_IDS.some((id) => id !== except && s.modals[id] && !(id === 'share' && s.shareFolded));
}

/** What an imported file is: a map (a share image, a map save or a terrain sheet), a planet file, a
 *  blueprint file, a recorded game video, a zip of share pictures, or none of these. Every import
 *  surface routes by it, and `io/import/kind.ts` is the one reading that decides it. */
export type ImportKind = 'map' | 'planet' | 'blueprint' | 'video' | 'archive' | 'unknown';

/** A file one import surface hands to the window that reads its kind. */
export interface HandedImport { kind: Exclude<ImportKind, 'unknown' | 'blueprint' | 'archive'>; file: File }

/** The windows each handed kind opens over the map, all others among them closed: a map goes to
 *  Import map, a planet file to Change Planet (which reads it as From a planet file does), a video
 *  to Import planet's window over Change Planet. */
const HAND_DESTINATION: Record<HandedImport['kind'], Partial<Record<ModalId, boolean>>> = {
  map: { import: true, newProject: false, planetImport: false },
  planet: { import: false, newProject: true, planetImport: false },
  video: { import: false, newProject: true, planetImport: true },
};

/**
 * Every transient that belongs to the open map, as a map just opened holds it: `tour.ts:MAP_EDITING_RESET`
 * with a strip whose id no earlier step had, so a late write made for a step on the map before
 * lands on none, the map's menu, the notes session and Generate's applied
 * card. Whatever installs a map spreads it (`slices/engine.ts:loadMap`, `restoreParkedEditor`), so
 * no door clears a subset of its own; the notes' epoch is bumped beside it.
 */
export const mapSessionReset = () => ({
  ...MAP_EDITING_RESET,
  blueprintStep: freshStrip(),
  contextMenu: null,
  sceneView: 'free',
  sceneLens: 1,
  ...ANNOTATION_SESSION_RESET,
  generateApplied: null,
} as const);

/** The map's menu: where it opened, on what, the input mode of the press that opened it, and what
 *  it stands over (`editing/intent.ts:SurfaceTicket`), which its setter reads as it opens. */
interface ContextMenuEntry { x: number; y: number; target: BlockRef; mode: InputMode; opened?: SurfaceTicket }

export interface ShellSlice {
  /** Which overlays are open; a keyboard command, an agent tool and a button open one with the same
   *  call. Several can be open at once: About opens over Settings and closing it returns there. */
  modals: Record<ModalId, boolean>;
  setModal: (id: ModalId, open: boolean) => void;
  /** The section the save-and-share window opens at next, consumed as it opens; null opens the first. */
  shareTarget: ShareSection | null;
  setShareTarget: (section: ShareSection | null) => void;
  /** Opens the save-and-share window at `section`. */
  openShare: (section: ShareSection) => void;
  /** The range of load regions the save-and-share window exports, by its first and last region's
   *  labels; both empty is the whole map. It lasts while the window is open, folded included. */
  shareRange: ShareRange;
  setShareRange: (range: ShareRange) => void;
  /** Whether the open save-and-share window is folded away, mounted with its choices, while the
   *  range is framed on the map. */
  shareFolded: boolean;
  setShareFolded: (folded: boolean) => void;
  /** What the blueprint share window shares; it stays as the window closes, so its exit keeps it. */
  blueprintShare: BlueprintShareTarget | null;
  /** Opens the blueprint share window on `target`. */
  openBlueprintShare: (target: BlueprintShareTarget) => void;
  /** The document About drills into on its next open, consumed as it opens. */
  aboutTarget: DocId | null;
  setAboutTarget: (id: DocId | null) => void;
  /** Opens About at the document `target`. */
  openAbout: (target: DocId) => void;
  /** The document About opens at, cleared as it is read. */
  takeAboutTarget: () => DocId | null;
  /** Where the Help Center opens next: a page (and optionally a section anchor). Written by every
   *  deep link (`openHelp`), consumed and cleared by the modal itself, so a plain menu open (null
   *  target) lands on the page the reader last had. */
  helpTarget: { page: string; anchor?: string } | null;
  setHelpTarget: (target: { page: string; anchor?: string } | null) => void;
  /** Opens the Help Center at `target`, ending the what's-this pick. */
  openHelpAt: (target: { page: string; anchor?: string }) => void;
  /** Whether the "what's this?" pick mode covers the app: a question cursor, and the next click on
   *  a marked part of the interface opens its help page instead of acting. One flag here so the
   *  help modal's button, the overlay and Escape all speak about the same state. */
  whatsThis: boolean;
  setWhatsThis: (on: boolean) => void;
  /** The interface the visitor hid, with whether the frame stood in a session's pose then
   *  (`session/frame-pose.ts`): it shows again in the other pose, so a planet session or a hand repair keeps
   *  it up (`interfaceHidden`). Null while shown; never saved. */
  interfaceHiding: { readonly session: boolean } | null;
  /** Hides the interface, refused while it may not be hidden (`blueprint.ts:interfaceHideable`), or shows it again. */
  setInterfaceHidden: (on: boolean) => void;
  /** Turns the what's-this pick on, closing the Help Center under it, or off. */
  toggleWhatsThis: () => void;
  /** Touch or PC, as `platform/device/input-mode.ts` decides it, seeded from the device here;
   *  `editor/session/device-wiring.ts` is the one live writer and its detector starts from this seed.
   *  Not persisted: every session starts from the device. */
  inputMode: InputMode;
  setInputMode: (mode: InputMode) => void;
  /** Portrait or landscape arrangement, as `platform/device/layout-shape.ts` decides it, seeded
   *  from the device here; `editor/session/device-wiring.ts` is the one live writer and its detector
   *  starts from this seed. */
  layoutShape: LayoutShape;
  setLayoutShape: (shape: LayoutShape) => void;
  /** Which view of the 3D map is on (`state/display/scene-view.ts`). Never saved: a visit, a map and the
   *  2D view all start from the free view, and a session that holds the map has no other. */
  sceneView: SceneView;
  setSceneView: (view: SceneView) => void;
  /** The walking views' lens, from half to double. */
  sceneLens: number;
  setSceneLens: (lens: number) => void;
  /** Whether a folded mode row (a top row too narrow for it beside the corner actions) stands unfolded. */
  modeRowOpen: boolean;
  setModeRowOpen: (open: boolean) => void;
  /** Whether the assistant's panel is open. Its block in the mode row is the one toggle. */
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean) => void;
  /**
   * Whether the panel is docked to a side edge of the window, with the rest of the interface standing
   * in what is left of the window (`ui/shell/dock/panel-frame.ts`'s docked half).
   *
   * It is an intent, and the layout is derived from it rather than equal to it: the dock needs a
   * window wide enough for the interface beside it (`hasPinRoom`), so a narrow window stands the
   * panel free without forgetting that it was asked to dock. Persisted, unlike `assistantOpen`.
   */
  assistantPinned: boolean;
  setAssistantPinned: (pinned: boolean) => void;
  /** Which end of the window it docks at, which is part of the same intent and remembered with it:
   *  the dock's own switch control writes this, and the next session opens at the side it was left
   *  at. Read while the panel is free too, since that is the side the next dock takes. */
  assistantDockSide: DockSide;
  setAssistantDockSide: (side: DockSide) => void;
  /** Export "3D shots" menu: the session's chosen camera angles (1..5); none stands for the map's
   *  seeded set (`view/map3d/capture/shot-list.ts:shotsOf`). */
  export3dShots: CameraAngle[];
  setExport3dShots: (next: CameraAngle[]) => void;
  /** When set, Preview3D opens in edit mode to set shot `index`, seeded at `angle`; closing the
   *  preview ends it. */
  preview3DEdit: { index: number; angle: CameraAngle } | null;
  setPreview3DEdit: (v: { index: number; angle: CameraAngle } | null) => void;
  /** The map's menu: where it opened, on what, and the input mode of the press that opened it,
   *  which its rows keep while it stands. */
  contextMenu: ContextMenuEntry | null;
  setContextMenu: (menu: Omit<ContextMenuEntry, 'opened'> | null) => void;
  /** Runs `body`, an edit the open menu makes itself (the finger's quarter turn), with the menu left
   *  standing over the map it leaves. */
  keepSurfacesThrough: (body: () => void) => void;
  /**
   * The planet Change Planet shows chosen after a planet session: the saved or edited entry, or null
   * for a new planet left unsaved. Held while the window it reopened stands; closing the window drops it.
   */
  planetReturn: { chosen: string | null } | null;
  /** Ends a planet session's way back: reopens Change Planet with `chosen` selected. */
  returnToPlanets: (chosen: string | null) => void;
  /** A planet switch is under way (`editor/opening/planet-switch.ts:changePlanet`). Change Planet
   *  stays open through it for every closer, since there is nothing to cancel once the replay runs. */
  planetSwitching: boolean;
  setPlanetSwitching: (on: boolean) => void;
  /** The tab's stored map is being read as the page starts (`editor/opening/tab-start.ts:openTabMap`):
   *  the editor holds the start's empty map, which the page's cover stands over and nothing edits meanwhile. */
  mapArriving: boolean;
  setMapArriving: (on: boolean) => void;
  /** A file waiting for the window that reads its kind; that window takes it as it opens. */
  handedImport: HandedImport | null;
  /** Opens the window that reads `hand.kind` and leaves the file there for it. */
  handImport: (hand: HandedImport) => void;
  /** The handed file if it is of `kind`, cleared as it is taken; null otherwise. */
  takeHandedImport: (kind: HandedImport['kind']) => File | null;
}

/** Whether the interface stands hidden: hidden by the visitor in the frame pose it stands in now. */
export function interfaceHidden(s: Pick<ShellSlice, 'interfaceHiding'> & Parameters<typeof framePose>[0]): boolean {
  return s.interfaceHiding !== null && s.interfaceHiding.session === (framePose(s) !== 'map');
}

/** The editor's event bus, which outlives every map; the map surfaces hear history changes on it. */
type BusHeld = { eventBus: Pick<EventBus<EditorEvents>, 'on' | 'off'> };

/** The fields of the other slices this one reads: the arming and the map a surface's ticket names,
 *  the sessions the frame pose reads, the UI scale and whether the tour runs. */
type ShellDeps = ShellSlice & EditSlice & { blueprint: BlueprintUi; blueprintStep: BlueprintStep; gridState: GridState | null }
  & BusHeld & Pick<PlanetSessionSlice, 'planetSession'> & Pick<RepairSessionSlice, 'repairSession'>
  & Pick<PrefsSlice, 'uiZoom' | 'viewMode'> & Pick<TourSlice, 'tourRunning'>;

/** `startMode` is the input mode the store starts in (`state/store.ts` reads the device once). */
export const createShellSlice = (startMode: InputMode): StateCreator<ShellDeps, [], [], ShellSlice> => (set, get, api) => {
  /** While the menu stands, the one watch that closes it once what it stands over
   *  moves (`editing/intent.ts:staleSurfaceFields`): any store update and any history change, since
   *  an edit changes the map in place, and any move or zoom of the view, which carries the map out
   *  from under the place on screen it stands at. `keeping` holds it through a surface's own edit;
   *  the view re-anchoring after an edit under a still camera is judged by the ticket, which that
   *  kept edit renewed, so the surface's own edit keeps it and any other has closed it already. */
  let unwatch: (() => void) | null = null;
  let keeping = 0;
  const closeStale = (): void => {
    if (keeping > 0) return;
    const fields = staleSurfaceFields(get());
    if (fields.contextMenu === null) set(fields);
    if (!get().contextMenu) unwatch?.();
  };
  const closeMoved = (view: { content?: true }): void => {
    if (view.content) { closeStale(); return; }
    set({ contextMenu: null });
    unwatch?.();
  };
  const watchSurfaces = (): void => {
    if (unwatch) return;
    const bus = get().eventBus;
    const off = api.subscribe(closeStale);
    bus.on('history-changed', closeStale);
    bus.on('viewport-changed', closeMoved);
    unwatch = () => { off(); bus.off('history-changed', closeStale); bus.off('viewport-changed', closeMoved); unwatch = null; };
  };
  return {
    modals: Object.fromEntries(MODAL_IDS.map((id) => [id, false])) as Record<ModalId, boolean>,
    shareTarget: null,
    setShareTarget: (section) => set({ shareTarget: section }),
    openShare: (section) => set((st) => ({ shareTarget: section, modals: { ...st.modals, share: true } })),
    shareRange: NO_SHARE_RANGE,
    setShareRange: (range) => set({ shareRange: range }),
    shareFolded: false,
    setShareFolded: (folded) => set({ shareFolded: folded }),
    blueprintShare: null,
    openBlueprintShare: (target) => set((st) => ({ blueprintShare: target, modals: { ...st.modals, blueprintShare: true } })),
    setModal: (id, open) => set((st) => {
      if (st.modals[id] === open) return st;
      // Change Planet closing takes its import window and its place to return to with it.
      const closesPlanets = id === 'newProject' && !open;
      if (closesPlanets && st.planetSwitching) return st;
      return {
        modals: { ...st.modals, [id]: open, ...(closesPlanets ? { planetImport: false } : null) },
        ...(closesPlanets ? { planetReturn: null } : null),
        ...(id === 'preview3d' && !open ? { preview3DEdit: null } : null),
        ...(id === 'share' && !open ? { shareRange: NO_SHARE_RANGE, shareFolded: false } : null),
      };
    }),
    planetSwitching: false,
    setPlanetSwitching: (on) => set((st) => (st.planetSwitching === on ? st : { planetSwitching: on })),
    mapArriving: false,
    setMapArriving: (on) => set((st) => (st.mapArriving === on ? st : { mapArriving: on })),
    planetReturn: null,
    returnToPlanets: (chosen) => set((st) => ({ planetReturn: { chosen }, modals: { ...st.modals, newProject: true } })),
    aboutTarget: null,
    setAboutTarget: (id) => set({ aboutTarget: id }),
    openAbout: (target) => set((st) => ({ aboutTarget: target, modals: st.modals.about ? st.modals : { ...st.modals, about: true } })),
    takeAboutTarget: () => {
      const target = get().aboutTarget;
      if (target) set({ aboutTarget: null });
      return target;
    },
    helpTarget: null,
    setHelpTarget: (target) => set({ helpTarget: target }),
    openHelpAt: (target) => set((st) => ({ helpTarget: target, whatsThis: false, modals: st.modals.help ? st.modals : { ...st.modals, help: true } })),
    whatsThis: false,
    setWhatsThis: (on) => set((st) => (st.whatsThis === on ? st : { whatsThis: on })),
    interfaceHiding: null,
    setInterfaceHidden: (on) => set((st) => {
      if (on === interfaceHidden(st) || (on && !interfaceHideable(st))) return st;
      return { interfaceHiding: on ? { session: framePose(st) !== 'map' } : null };
    }),
    toggleWhatsThis: () => set((st) => (st.whatsThis ? { whatsThis: false } : {
      whatsThis: true,
      ...(st.modals.help ? { modals: { ...st.modals, help: false } } : null),
    })),
    inputMode: startMode,
    setInputMode: (mode) => {
      // Each mode keeps its own UI scale, so the scale in force follows the mode.
      set((st) => (st.inputMode === mode ? st : { inputMode: mode, uiZoom: readPref(UI_ZOOM_PREFS[scaleProfileOf(mode, st.layoutShape)]) }));
      // A mouse or key has no touch latch: PC presses read the modifier key alone.
      if (mode === 'pc') get().endTouchLatches();
    },
    layoutShape: readLayoutShape('landscape'),
    // Touch mode keeps a scale for each arrangement, so turning the screen brings the other one.
    setLayoutShape: (shape) => set((st) => (st.layoutShape === shape ? st
      : { layoutShape: shape, uiZoom: readPref(UI_ZOOM_PREFS[scaleProfileOf(st.inputMode, shape)]) })),
    sceneView: 'free',
    // Only the 3D view of the open map has the other views (a session's map arrives in the free
    // view, as every map does); a walking view takes every press on the map, so the map's menu and
    // whatever a press was building end with the change.
    setSceneView: (view) => set((st) => (
      st.sceneView === view || (view !== 'free' && (st.viewMode !== '3d' || framePose(st) !== 'map')) ? st : { sceneView: view, contextMenu: null }
    )),
    sceneLens: 1,
    setSceneLens: (lens) => set((st) => {
      const next = clamp(lens, LENS_RANGE.least, LENS_RANGE.most);
      return st.sceneLens === next ? st : { sceneLens: next };
    }),
    modeRowOpen: false,
    setModeRowOpen: (open) => set((st) => (st.modeRowOpen === open ? st : { modeRowOpen: open })),
    // Every session boots with the panel closed, docked or not: the open state is never persisted.
    // The pin remembers the shape the panel opens in (`useAssistantDocked`: asked for, open and room),
    // and the conversation comes back on its own (`agent/session/persist.ts`).
    assistantOpen: false,
    setAssistantOpen: (open) => set((st) => (st.assistantOpen === open ? st : { assistantOpen: open })),
    assistantPinned: readPref('assistantPinned'),
    setAssistantPinned: (pinned) => set((st) => {
      if (st.assistantPinned === pinned) return st;
      writePref('assistantPinned', pinned);
      return { assistantPinned: pinned };
    }),
    assistantDockSide: readPref('assistantDockSide'),
    setAssistantDockSide: (side) => set((st) => {
      if (st.assistantDockSide === side) return st;
      writePref('assistantDockSide', side);
      return { assistantDockSide: side };
    }),
    export3dShots: [],
    setExport3dShots: (next) => set({ export3dShots: next }),
    preview3DEdit: null,
    setPreview3DEdit: (v) => set({ preview3DEdit: v }),
    // The map's menu never opens while the tour runs: the tour's dim takes no pointer events, and the
    // menu sits at z.contextMenu, above z.tour, so it would paint over the walkthrough. Closing is
    // always allowed. The pointer machine, its one opener, passes through this setter.
    contextMenu: null,
    // A refusal returns `s` itself, not `{}`: zustand notifies every subscriber of a new state
    // object either way, but `Object.is(s, s)` lets `set` skip that notification entirely.
    setContextMenu: (menu) => {
      set((s) => (menu && s.tourRunning ? s : { contextMenu: menu && { ...menu, opened: surfaceTicket(s) } }));
      if (get().contextMenu) watchSurfaces();
    },
    keepSurfacesThrough: (body) => {
      keeping++;
      try { body(); } finally { keeping--; }
      const s = get();
      if (!s.contextMenu) return;
      set({ contextMenu: { ...s.contextMenu, opened: surfaceTicket(s) } });
      closeStale();
    },
    handedImport: null,
    handImport: (hand) => set((st) => ({ handedImport: hand, modals: { ...st.modals, ...HAND_DESTINATION[hand.kind] } })),
    takeHandedImport: (kind) => {
      const hand = get().handedImport;
      if (hand?.kind !== kind) return null;
      set({ handedImport: null });
      return hand.file;
    },
  };
};
