/** The sides of a mountain in the 3D view: one band a layer, on the faces of a cut corner as on a straight side. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { buildTerrainMeshes } from '../../_support/terrain-meshes';
import { world, type SpecWorld } from '../_world';
import { brush, plateau } from '../editing/_editing';
import type { MacroCoord } from '../../../core/model/types';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { cellCornerWorld, layerToY } from '../../../view/map3d/geometry/coords';
import { terrainColor } from '../../../view/map3d/draw/palette';
import type { AutoEdgeCut } from '../../../state/editing/vocabulary';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });

/** Every upright triangle of the solid ground that stands within terrain cell `c`: the layer its height spans, its
 *  colour, and whether it runs along neither axis, as the face of a cut does. */
function wallsIn(w: SpecWorld, c: MacroCoord): { layer: number; colour: string; cut: boolean }[] {
  const { width, height } = w.state.template;
  const { x, z } = cellCornerWorld(c.x, c.y, width, height, TERRAIN_GRID);
  const { solid } = buildTerrainMeshes(w.state);
  const out: { layer: number; colour: string; cut: boolean }[] = [];
  for (let i = 0; i < solid.index.length; i += 3) {
    const v = [0, 1, 2].map((k) => solid.index[i + k]! * 3);
    const xs = v.map((p) => solid.positions[p]!), ys = v.map((p) => solid.positions[p + 1]!), zs = v.map((p) => solid.positions[p + 2]!);
    const lo = Math.min(...ys), hi = Math.max(...ys);
    // A triangle of a top lies level; one of a wall stands upright, its points on one line seen from above.
    const flat = Math.abs((xs[1]! - xs[0]!) * (zs[2]! - zs[0]!) - (xs[2]! - xs[0]!) * (zs[1]! - zs[0]!)) < 1e-9;
    if (hi - lo < 1e-6 || !flat) continue;
    const inside = (min: number, values: number[]): boolean => Math.min(...values) >= min - 1e-6 && Math.max(...values) <= min + 1 + 1e-6;
    if (!inside(x, xs) || !inside(z, zs)) continue;
    expect(hi - lo, 'a wall face is one layer tall').toBeCloseTo(layerToY(1));
    const cut = Math.max(...xs) - Math.min(...xs) > 1e-6 && Math.max(...zs) - Math.min(...zs) > 1e-6;
    out.push({ layer: Math.round(hi / layerToY(1)), colour: solid.colors.slice(v[0]!, v[0]! + 3).join(), cut });
  }
  return out;
}

describe('the sides of a mountain in the 3D view', () => {
  for (const trim of ['round', 'rect'] as const satisfies readonly AutoEdgeCut[]) {
    spec('UI-101', `a ${trim === 'round' ? 'rounded' : 'bevelled'} corner shows each layer in its own colour, as the straight sides do`, () => {
      const w = world();
      const at = w.openGround(5, 5);
      plateau(w, at, 5, 5, 2);
      for (let e = 3; e <= 5; e++) brush(w, { shape: 'rect', autoEdgeCut: trim }).drag(shift(at, 1, 1), shift(at, 3, 3));
      const corner = shift(at, 1, 1);
      expect(w.state.cells[corner.y]![corner.x]!.terrain).toMatchObject({ elevation: 5 });
      expect(w.state.cells[corner.y]![corner.x]!.terrain!.corners!.some((c) => c !== 'square'), 'the corner is cut').toBe(true);

      const walls = wallsIn(w, corner);
      for (const wall of walls) expect(wall.colour, `layer ${wall.layer}`).toBe([...terrainColor(wall.layer)].join());
      const cutLayers = [...new Set(walls.filter((wall) => wall.cut).map((wall) => wall.layer))].sort();
      expect(cutLayers, 'the cut\'s face stands over the base it shows, a band a layer').toEqual([3, 4, 5]);
      const straight = wallsIn(w, shift(at, 2, 1));
      expect([...new Set(straight.map((wall) => wall.layer))].sort(), 'the straight side beside it').toEqual([3, 4, 5]);
    });
  }
});
