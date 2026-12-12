/** The 3D view draws a working helper's area as a plan zone that belongs to no map: the map's notes
 *  and its saved file stay as they were while the zone stands, and it leaves when it is taken down. */
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { serialize } from '../../../../io/save/json-codec';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { makeState, setTerrain } from '../../../_support/map-state';

/** A zone too small to hold its name, so no caption is rasterised. */
const ZONE = { id: 'west', rect: { x: 4, y: 4, w: 3, h: 2 }, color: '#e0564f', label: 'West terrace of the long quay' };

/** The map's saved file without the time it was written at. */
function savedFile(state: GridState): unknown {
  const { metadata: _written, ...file } = JSON.parse(serialize(state)) as { metadata: unknown };
  return file;
}

/** How many meshes the overlay draws. */
function drawn(overlay: OverlayLayer3D): number {
  let meshes = 0;
  overlay.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) meshes += 1; });
  return meshes;
}

/** The height of the highest point the overlay draws. */
function top(overlay: OverlayLayer3D): number {
  let y = -Infinity;
  overlay.group.traverse((o) => {
    const position = (o as THREE.Mesh).geometry?.getAttribute('position');
    for (let i = 0; position && i < position.count; i++) y = Math.max(y, position.getY(i));
  });
  return y;
}

describe('a helper\'s area in the 3D view', () => {
  it('[ASST-63] is drawn by the overlay, enters neither the map\'s notes nor its save, and leaves when taken down', () => {
    const state = makeState();
    const saved = savedFile(state);
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    overlay.flush();
    const bare = drawn(overlay);

    overlay.showWorkZones([ZONE]);
    overlay.flush();
    expect(drawn(overlay)).toBeGreaterThan(bare);
    expect(state.annotations).toBeUndefined();
    expect(savedFile(state)).toEqual(saved);

    overlay.showWorkZones([]);
    overlay.flush();
    expect(drawn(overlay)).toBe(bare);
    overlay.dispose();
  });

  it('[ASST-63] stays on ground that is raised under it', () => {
    const state = makeState();
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    overlay.showWorkZones([ZONE]);
    overlay.flush();
    const low = top(overlay);
    for (let y = 3; y <= 7; y++) for (let x = 3; x <= 8; x++) setTerrain(state, x, y, TerrainType.Mountain, 2);
    overlay.groundMoved(['0,0']);
    overlay.flush();
    expect(top(overlay)).toBeGreaterThan(low + 0.5);
    overlay.dispose();
  });
});
