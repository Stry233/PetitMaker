// @vitest-environment jsdom
/**
 * What a pointer move or an edit asks of the 2D view draws in the next frame the renderer paints:
 * a drag's footprint ghost beside the moved object, the note ghost, and the layer numbers of the
 * changed terrain, each in the same frame as the rest of the scene, never a frame later.
 */
import '../../../_support/pixi-env';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import * as PIXI from 'pixi.js-legacy';
import { MapRenderer } from '../../../../view/map2d/scene/map-renderer';
import { rendererLayers } from '../../../_support/renderer-layers';
import { overlayPart } from '../../../_support/overlay-parts';
import { EventBus } from '../../../../core/commands/event-bus';
import type { EditorEvents } from '../../../../state/editing/events';
import { makeState, setTerrain } from '../../../_support/map-state';
import { cellSet } from '../../../../core/grid/grids';
import { TERRAIN_GRID, PLACEMENT_GRID } from '../../../../core/game/profile';
import { getKnownItems } from '../../../../state/catalog';
import { TerrainType, type GridState, type PlacedObject } from '../../../../core/model/types';
import type { ChipNote } from '../../../../core/model/annotations';
import { allIconUrls } from '../../../../assets/icon-urls';

const renderers: MapRenderer[] = [];

/** Every picture has decoded, so a moved object's sprite shows. */
beforeAll(() => {
  for (const url of allIconUrls()) PIXI.Texture.from(url).baseTexture.setRealSize(300, 200);
});

afterEach(() => {
  for (const r of renderers.splice(0)) r.destroy();
  vi.restoreAllMocks();
});

/** A renderer drawing a small map, and `frame`, which runs one tick of its ticker as the browser's next frame would. */
function rendererWithMap(bus = new EventBus<EditorEvents>()): { r: MapRenderer; state: GridState; frame: () => void } {
  const r = new MapRenderer(bus, document.createElement('div'), 200, 200);
  renderers.push(r);
  const state = makeState(32, 32) as GridState;
  r.initMap(state, null);
  let now = performance.now();
  return { r, state, frame: () => r.app.ticker.update((now += 16)) };
}

/** What each paint drew, read as the renderer hands the scene over. */
function onPaint<T>(r: MapRenderer, read: () => T): T[] {
  const seen: T[] = [];
  vi.spyOn(r.app.renderer, 'render').mockImplementation(() => { seen.push(read()); });
  return seen;
}

it('a drag draws its footprint ghost in the frame that moves the object', () => {
  const { r, frame } = rendererWithMap();
  frame();
  const overlay = rendererLayers(r).overlayLayer;
  const ghost = overlayPart<PIXI.Graphics>(overlay, 'ghostGraphics');
  const moved = overlayPart<PIXI.Container>(overlay, 'placementSlot');
  const seen = onPaint(r, () => ({ object: moved.children.some((c) => c.visible), footprint: ghost.geometry.graphicsData.length > 0 }));
  const item = getKnownItems().find((i) => i.icon)!;
  const at: PlacedObject = { id: 'o', catalogId: item.id, position: { x: 6, y: 6 }, rotation: 0, elevation: 0 };
  const view = r.asEditorView();
  view.overlay.showGhost(cellSet(PLACEMENT_GRID, [{ x: 6, y: 6 }]), { placement: true, valid: true });
  view.overlay.showObjectMove([at], true);
  frame();
  expect(seen).toEqual([{ object: true, footprint: true }]);
});

it('a note ghost draws in the next frame', () => {
  const { r, frame } = rendererWithMap();
  frame();
  const slot = overlayPart<PIXI.Container>(rendererLayers(r).overlayLayer, 'noteSlot');
  const seen = onPaint(r, () => slot.visible);
  const chip: ChipNote = { kind: 'chip', id: 'g', x: 5.3, y: 6.7, tag: 'plaza', size: 'm', color: '#FFB347' };
  r.asEditorView().overlay.showNoteGhost(chip, 'Plaza');
  frame();
  expect(seen[0]).toBe(true);
});

it('the layer numbers show a terrain edit in the frame that draws it', () => {
  const bus = new EventBus<EditorEvents>();
  const { r, state, frame } = rendererWithMap(bus);
  r.setPassiveOverlays({ grid: null, numbers: true, chunks: false });
  frame();
  const terrain = (r as unknown as { terrainLayer: { drawNumbers: (s: GridState) => boolean } }).terrainLayer;
  const order: string[] = [];
  vi.spyOn(terrain, 'drawNumbers').mockImplementation(() => { order.push('numbers'); return false; });
  onPaint(r, () => order.push('paint'));
  setTerrain(state, 8, 8, TerrainType.Mountain, 1);
  bus.emit('cells-changed', { cells: [cellSet(TERRAIN_GRID, [{ x: 8, y: 8 }])] });
  frame();
  expect(order.slice(0, 2)).toEqual(['numbers', 'paint']);
});
