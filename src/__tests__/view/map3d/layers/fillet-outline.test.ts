/** The outline of a placement whose Auto Trim fills a notch lies on the fillet's own top, whatever stands beside it. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { rect, TerrainType, world } from '../../../spec/_world';
import { TERRAIN_GRID } from '../../../../core/game/profile';
import { onGrid } from '../../../../core/grid/grids';
import type { GhostBlock, GhostRequest, PlacementPaint, TrimmedCell } from '../../../../tools/pointer/runtime';
import { DECAL_LIFT } from '../../../../view/map3d/geometry/overlay/overlay-decals';
import { surfaceY } from '../../../../view/map3d/geometry/coords';
import type { OverlayHost3D } from '../../../../view/map3d/layers/overlay/host';
import { BoxMaterials } from '../../../../view/map3d/layers/overlay/paint';
import { PlacementGhost3D } from '../../../../view/map3d/layers/overlay/placement-ghost';

describe('the 3D outline of a round fillet', () => {
  it('stands at the fillet\'s height all along, beside a wall one layer higher', () => {
    const w = world();
    const at = w.openGround(6, 6);
    const notch = { x: at.x + 2, y: at.y + 3 }, north = { x: notch.x, y: notch.y - 1 };
    expect(w.stroke(rect({ x: notch.x + 1, y: north.y }, 2, 2), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke([{ x: notch.x + 1, y: notch.y }], TerrainType.Mountain, 2).ok).toBe(true);
    const corners = ['square', 'fan', 'square', 'square'] as const;
    const blocks = [
      { ...north, terrain: { type: TerrainType.Mountain, elevation: 1 } },
      { ...notch, terrain: { type: TerrainType.Mountain, elevation: 1, corners: [...corners], patchOnly: true, patchBase: 0 } },
    ] as GhostBlock[];
    const trim = [{ ...notch, corners: [...corners], patch: true }] as unknown as TrimmedCell[];
    const paint: PlacementPaint = { placement: true, valid: true, blocks };
    const group = new THREE.Group();
    const ghost = new PlacementGhost3D({
      group, mats: new BoxMaterials(), state: () => w.state, liveState: () => w.state, requestRender: () => {}, nowMs: () => 0,
      modelQuality: () => 'full', holdTerrain: () => () => {}, moving: () => false, previewJoins: () => {},
    } as unknown as OverlayHost3D);
    const pending: Exclude<GhostRequest, { kind: 'clear' }> = { kind: 'cells', cells: onGrid(TERRAIN_GRID, [north, notch]), paint, grid: TERRAIN_GRID, trim };
    const before = new Set(group.children);
    ghost.lay(pending, paint, { cells: [north, notch], across: [], trim, footprint: () => ({ positions: [], indices: [] }) as never });
    const ribbons = group.children.filter((m) => !before.has(m) && (m as THREE.Mesh).material instanceof THREE.MeshBasicMaterial) as THREE.Mesh[];
    const heights = new Set(ribbons.flatMap((m) => {
      const p = m.geometry.getAttribute('position');
      return Array.from({ length: p.count }, (_, i) => Math.round(p.getY(i) * 1000) / 1000);
    }));
    expect([...heights]).toEqual([Math.round((surfaceY(1) + DECAL_LIFT * 2) * 1000) / 1000]);
  });
});
