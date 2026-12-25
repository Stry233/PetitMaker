/** A demo figure's standup: its renderer, world and player made in the standup queue, the host the player draws into, and the teardown. */
import { loadMapRenderer } from '../../chrome/loaders';
import { visualRect, type VisualRect } from '../../design/visual-rect';
import { fadeMask, maskStyleOf, paintMask, SCROLL_FADE } from '../../primitives/scroll/scroll-fade';
import { glQuality } from '../../../platform/device/device-quality';
import { useEditorStore } from '../../../state/store';
import { readerFacts } from '../facts';
import { NEAR } from './use-in-view';
import { queueStandup } from './standup-queue';
import { stripCardElement } from './previews/strips';
import type { MapRenderer } from '../../../view/map2d/scene/map-renderer';
import type { ActiveView, ViewProjection } from '../../../tools/pointer/runtime';
import type { GridState } from '../../../core/model/types';
import type { BlockRef } from '../../../state/selection/selection';
import type { Translate, TextKey } from '../../../i18n/keys';
import { createSignal } from '../../../core/base/signal';
import type { SandboxWorld } from '../../../editor/sandbox/demo-world';
import { prepareSceneWorld, sceneWorld, type HelpScene, type SceneForm } from './scenes';
import { PAN_ROW_ATTR, Player, type ControlPan, type Furniture } from './demo-player';

/** What a demo figure hands its standup: its scene, its box and pointer elements, and where the
 *  furniture and readiness go. */
interface DemoStandup {
  scene: HelpScene;
  W: number;
  H: number;
  outer: HTMLElement;
  canvasHost: HTMLElement;
  cursorEl: HTMLElement;
  fingerEl: HTMLElement;
  pulseEl: HTMLElement;
  form: SceneForm;
  strip: () => HTMLElement | null;
  box: () => HTMLElement | null;
  t: Translate;
  onFurniture: (f: Furniture) => void;
  onReady: (ready: boolean) => void;
  /** The renderer's chunk or the scene's world failed to load; the figure will never draw. */
  onFailed: () => void;
  /** Hands the figure its world and view, so the live map controls (curve handles, maze marks, the
   *  load meter, the checklist) stand on the figure's map; null on teardown. */
  onMap: (map: DemoMap | null) => void;
  /** The bar's height standing over the map's foot; the canvas draws that much more map below. */
  barH: number;
  /** The element the bar pans by. */
  stripPan: () => HTMLElement | null;
}

/** The figure's map as its controls read it: the projection answers in the map box's own px. */
export interface DemoMap {
  state: SandboxWorld['state'];
  curves: SandboxWorld['curve'];
  view: () => Pick<ActiveView, 'overlay' | 'projection'>;
  watch: (tell: () => void) => () => void;
  /** The world's selection, its map and touch multi-select's latch, read live, with whether the
   *  world stands in Blueprint mode and holds the selection card's details open. */
  selection: () => { selection: readonly BlockRef[]; gridState: GridState; latched: boolean; groups: boolean; details: boolean };
  /** Calls `tell` whenever the selection, the latch or the objects change, with an edit's cause;
   *  returns the unsubscribe. */
  onSelection: (tell: (cause?: string) => void) => () => void;
}

/** Stands a demo up in the standup queue (renderer, world, player) and returns its teardown. */
export function standUpDemo(opts: DemoStandup): () => void {
  const { scene, W, H, outer, canvasHost, cursorEl, pulseEl } = opts;
  /** Screen px per figure px: rect deltas are screen px and the cursor stands in the column's layout px,
   *  which any ancestor zoom (the chrome scale the help window rides, the user's UI zoom) scales apart. */
  const zoomOf = (outerRect: VisualRect) => outerRect.width / (outer.offsetWidth || outerRect.width);
  // No 2D canvas context means no renderer either (a DOM test environment): the guard must run
  // Before the dynamic import, or loading Pixi is itself the crash.
  const probe = document.createElement('canvas');
  if (typeof probe.getContext !== 'function' || !probe.getContext('2d')) return () => {};
  let disposed = false;
  const moved = createSignal();
  let player: Player | null = null;
  let renderer: MapRenderer | null = null;
  let visibility: IntersectionObserver | null = null;
  // Strip card centers, measured against the figure box (the pointer's own space).
  const stripCard = (i: number): { x: number; y: number } | null => {
    const strip = opts.strip();
    if (!strip) return null;
    const card = stripCardElement(strip, scene.strip?.kind ?? 'shelf', i);
    if (!card) return null;
    const cardRect = visualRect(card);
    const outerRect = visualRect(outer);
    // Rect deltas are screen px; the cursor is positioned in the column's layout px. Any
    // ancestor zoom (the chrome scale the help window rides, the user's UI zoom) scales the
    // two apart, so divide it back out the way `measureBox` does.
    const zoom = zoomOf(outerRect);
    return {
      x: (cardRect.left + cardRect.width / 2 - outerRect.left) / zoom,
      y: (cardRect.top + cardRect.height / 2 - outerRect.top) / zoom,
    };
  };
  /** The bar's pan that stands card `i` in the crop with room either side, clamped to the bar's
   *  ends; null where the whole bar fits. Figure px, against an unpanned bar. */
  const stripPanFor = (i: number): number | null => {
    const strip = opts.strip();
    const pan = opts.stripPan();
    if (!strip || !pan) return null;
    const outerRect = visualRect(outer);
    const zoom = zoomOf(outerRect);
    const crop = strip.clientWidth;
    const full = visualRect(pan).width / zoom;
    if (full <= crop + 0.5) return null;
    const card = stripCardElement(strip, scene.strip?.kind ?? 'shelf', i);
    if (!card) return null;
    const panRect = visualRect(pan);
    const cardRect = visualRect(card);
    const centre = (cardRect.left + cardRect.width / 2 - panRect.left) / zoom;
    return Math.max(0, Math.min(full - crop, centre - crop / 2));
  };
  const controlAt = (testId: string): { x: number; y: number } | null => {
    const el = opts.box()?.querySelector(`[data-testid="${testId}"]`);
    if (!el) return null;
    const r = visualRect(el);
    const outerRect = visualRect(outer);
    const zoom = zoomOf(outerRect);
    return { x: (r.left + r.width / 2 - outerRect.left) / zoom, y: (r.top + r.height / 2 - outerRect.top) / zoom };
  };
  /** Clear air kept between a panned control and the box's sides, in figure px. */
  const PAN_MARGIN = 8;
  const controlPan = (testId: string): ControlPan | null => {
    const boxEl = opts.box();
    const el = boxEl?.querySelector(`[data-testid="${testId}"]`);
    const row = el?.closest<HTMLElement>(`[${PAN_ROW_ATTR}]`);
    if (!boxEl || !el || !row) return null;
    const outerRect = visualRect(outer);
    const zoom = zoomOf(outerRect);
    const from = Number(row.getAttribute(PAN_ROW_ATTR)) || 0;
    const boxLeft = visualRect(boxEl).left;
    const width = boxEl.clientWidth;
    const r = visualRect(el);
    const rowRect = visualRect(row);
    // Unpanned places, in the box's px.
    const left = (r.left - boxLeft) / zoom + from, right = (r.right - boxLeft) / zoom + from;
    const full = rowRect.width / zoom;
    const reach = Math.max(0, full - width);
    const to = Math.max(0, Math.min(reach, Math.min(left - PAN_MARGIN, Math.max(from, right + PAN_MARGIN - width))));
    if (Math.abs(to - from) < 0.5) return null;
    const clip = row.parentElement;
    const set = (px: number) => {
      row.setAttribute(PAN_ROW_ATTR, String(px));
      row.style.transform = px ? `translateX(${-px}px)` : '';
      if (!clip) return;
      paintMask(clip, maskStyleOf(fadeMask('x', { start: px > 0.5 ? SCROLL_FADE : 0, end: px < reach - 0.5 ? SCROLL_FADE : 0 })));
    };
    return { from, to, set };
  };
  const panStrip = (px: number) => {
    const pan = opts.stripPan();
    const strip = opts.strip();
    if (!pan || !strip) return;
    pan.style.transform = px ? `translateX(${-px}px)` : '';
    const outerRect = visualRect(outer);
    const zoom = zoomOf(outerRect);
    const full = visualRect(pan).width / zoom;
    paintMask(strip, maskStyleOf(fadeMask('x', { start: px > 0.5 ? SCROLL_FADE : 0, end: px + strip.clientWidth < full - 0.5 ? SCROLL_FADE : 0 })));
  };
  // The box's place in the figure column, the cursor's own coordinate space, in layout px. It is read
  // as the column resizes and as the player aims the pointer, never per frame: an `offsetLeft` read
  // right after the cursor's style write forces a reflow.
  let boxAt = { x: 0, y: 0 };
  const measureBoxAt = () => { boxAt = { x: opts.box()?.offsetLeft ?? 0, y: opts.box()?.offsetTop ?? 0 }; return boxAt; };
  measureBoxAt();
  // The captions' room is laid out above the map only once the player has named its lines, which
  // moves the box under a pointer already placed: the player carries the pointer with it.
  const boxWatch = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { if (player) player.boxMoved(); else measureBoxAt(); })
    : null;
  boxWatch?.observe(outer);
  const boxPos = () => boxAt;
  queueStandup(async () => {
    if (disposed) return;
    let Renderer: typeof MapRenderer;
    try {
      [{ MapRenderer: Renderer }] = await Promise.all([loadMapRenderer(), prepareSceneWorld(scene)]);
    } catch {
      if (!disposed) opts.onFailed();
      return;
    }
    if (disposed) return;
    const world = sceneWorld(scene);
    // The pictured bar's chip shows the visitor's own auto-trim setting, so the pictured
    // strokes obey the same setting.
    world.autoTrim = useEditorStore.getState().autoEdgeCut;
    // A figure-sized canvas on a software rasterizer skips WebGL outright: pixi's Canvas2D
    // starts at once where a software GL context costs most of a second per figure.
    renderer = new Renderer(world.bus, canvasHost, W, H + opts.barH, { preferCanvas: glQuality() === 'lite' });
    // Tools a scene arms draw their previews on this figure's overlay, as the live tools draw on the map's.
    world.drawToolsOn(renderer.asEditorView().overlay);
    const facts = readerFacts(useEditorStore.getState().locale);
    const view = renderer.asEditorView();
    // The projection answers in the column's px (the pointer's); the map's controls stand in the box.
    const live = view.projection;
    const projection: ViewProjection = {
      screenToPoint: (sx, sy) => live.screenToPoint(sx + boxAt.x, sy + boxAt.y),
      cellToScreen: (x, y) => { const p = live.cellToScreen(x, y); return { ...p, x: p.x - boxAt.x, y: p.y - boxAt.y }; },
    };
    const boxView = { overlay: view.overlay, projection };
    opts.onMap({
      state: world.state, curves: world.curve, view: () => boxView, watch: (tell) => moved.subscribe(tell),
      selection: () => ({
        selection: world.selection, gridState: world.state, latched: world.multiSelectLatched, groups: world.blueprintMode, details: world.cardDetails,
      }),
      onSelection: (tell) => world.watchSelection(tell),
    });
    player = new Player(
      renderer, world, scene,
      (key, params) => opts.t(key as TextKey, params ? { ...facts, ...params } : facts),
      {
        W, H, cursorEl, fingerEl: opts.fingerEl, pulseEl, form: opts.form, stripCard, controlAt, controlPan, stripPanFor, panStrip, boxPos,
        measureBox: measureBoxAt,
        setFurniture: opts.onFurniture, onCamera: () => moved.emit(),
      },
    );
    player.setPointer('select');
    // The Player's constructor has drawn the first frame by here.
    opts.onReady(true);
    // Playback follows visibility at the standup margin: a figure scrolled past holds its
    // timeline and takes it up where it stood when the reader comes back.
    if (typeof IntersectionObserver !== 'undefined') {
      visibility = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) player?.resume();
        else player?.pause();
      }, { rootMargin: NEAR });
      visibility.observe(outer);
    }
  });
  return () => {
    disposed = true;
    opts.onReady(false);
    opts.onMap(null);
    visibility?.disconnect();
    boxWatch?.disconnect();
    player?.dispose();
    renderer?.destroy();
    if (canvasHost) canvasHost.replaceChildren();
  };
}
