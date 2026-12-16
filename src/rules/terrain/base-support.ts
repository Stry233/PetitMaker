/**
 * V-MTN-03: 3x3 Base Support (post-stroke)
 *
 * Every mountain at elevation N >= 4 must have a full 3x3 area of solid support
 * at some lower elevation E where E >= N-3 (the thresholds are `BASE_SUPPORT`; the
 * figures here are today's values). A support cell is solid if its mass reaches
 * elevation >= E, or a `terrainBase` object standing at elevation >= E covers it.
 *
 * Water at elevation N counts as support up to N in a neighbour's window, as the mountain it
 * replaced did: the game forms waterfalls by converting a mountain block to water, and a
 * conversion that lowered the support would demolish the structure it was carving. That is all
 * it grants: nothing may be built on water, and the water's own footing is V-WTR-01's question.
 *
 * The base must be below the cell: the check scans centred 3x3 windows at each elevation from
 * N-1 down to max(1, N-3).
 *
 * Layers 1-3 are exempt: ground (elevation 0) always provides a valid base.
 */
import { TerrainType, type GridState, type PlacedObject, type TerrainCell, type ValidationError } from '../../core/model/types';
import { rectsOverlap, type Rect } from '../../core/grid/rect';
import { objectElevation, objectRect } from '../../state/objects/object-geometry';
import { getCatalogItem } from '../../state/catalog/catalog';
import { hasTrait } from '../../core/model/catalog/traits';
import { surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { BASE_SUPPORT, GROUND_SUPPORT_LAYER, TERRAIN_GRID } from '../../core/game/profile';
import { terrainCellRect } from '../../core/grid/grid-convert';
import { evidenceOn } from '../../core/grid/grids';
import { definePostRule, type Fail } from '../define';

interface TerrainBase { readonly rect: Rect; elevation: number; }

const HALF_WINDOW = (BASE_SUPPORT.window - 1) / 2;

/** The `terrainBase` objects of `state`, each with its footprint and the elevation it stands at. */
function terrainBases(state: GridState): (TerrainBase & { obj: PlacedObject })[] {
  const bases: (TerrainBase & { obj: PlacedObject })[] = [];
  for (const [, obj] of state.objects) {
    const item = getCatalogItem(obj.catalogId);
    if (item && hasTrait(item, 'terrainBase')) {
      bases.push({ obj, rect: objectRect(obj), elevation: objectElevation(state, obj) });
    }
  }
  return bases;
}

type Field = { mass: Int8Array; width: number; height: number };

/** Whether the mountain at (x, y) is high enough to need a base and has none. */
function unsupported(state: GridState, grid: Field, x: number, y: number, bases: readonly TerrainBase[]): boolean {
  const t = state.cells[y]?.[x]?.terrain;
  if (!t || t.type !== TerrainType.Mountain) return false;
  // The standable surface, not raw elevation: a Γ patch/fillet's real height is its patchBase
  // (a cosmetic fillet at tier N over a base block holds no structural mass at N), so a
  // cosmetic-4 fillet on a base-3 block is structurally a layer-3 mountain — exempt. For a
  // mountain that is exactly what `mass` holds, so it is read rather than derived twice.
  const elev = grid.mass[y * grid.width + x]!;
  return elev >= BASE_SUPPORT.fromLayer && !has3x3Base(grid, x, y, elev, bases);
}

export const baseSupportRule = definePostRule({
  id: 'V-MTN-03',
  description: `A mountain cell at elevation N>=${BASE_SUPPORT.fromLayer} needs a full ${BASE_SUPPORT.window}x${BASE_SUPPORT.window} base at some elevation >= N-${BASE_SUPPORT.reach} below it.`,

  validate(state, opts, fail) {
    const { width, height } = state.template;
    const errors: ValidationError[] = [];
    const bases = terrainBases(state);
    // Solid mass per cell, derived once: every cell is read by up to nine 3x3 tests (its own and each
    // neighbour's), and the sweep runs once per commit and once per undo inside the auto-revert loop.
    const grid = { mass: massField(state, width, height), width, height };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!unsupported(state, grid, x, y, bases)) continue;
        errors.push(needBase(fail, x, y));
        if (opts?.firstOnly) return errors;
      }
    }
    return errors;
  },

  // A cell's verdict reads the masses of its window and the bases over it, so an edit reaches the
  // windows around the cells it rewrote and around a base whose own ground it moved.
  follow(state, fail) {
    const { width, height } = state.template;
    const bases = terrainBases(state);
    const grid = { mass: massField(state, width, height), width, height };
    const held = new Map<number, ValidationError>();
    const judge = (s: GridState, x: number, y: number): void => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = y * width + x;
      if (!unsupported(s, grid, x, y, bases)) { if (held.size > 0) held.delete(i); }
      else if (!held.has(i)) held.set(i, needBase(fail, x, y));
    };
    const around = (s: GridState, x0: number, y0: number, x1: number, y1: number): void => {
      for (let y = y0 - HALF_WINDOW; y <= y1 + HALF_WINDOW; y++) for (let x = x0 - HALF_WINDOW; x <= x1 + HALF_WINDOW; x++) judge(s, x, y);
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) judge(state, x, y);
    const errors = (): ValidationError[] => [...held.keys()].sort((a, b) => a - b).map((i) => held.get(i)!);
    return {
      errors,
      after(next, changed) {
        for (const c of changed) {
          if (c.x < 0 || c.y < 0 || c.x >= width || c.y >= height) continue;
          const t = next.cells[c.y]?.[c.x]?.terrain;
          grid.mass[c.y * width + c.x] = massOf(t);
        }
        const moved: TerrainBase[] = [];
        for (const b of bases) {
          const elevation = objectElevation(next, b.obj);
          if (elevation === b.elevation) continue;
          b.elevation = elevation;
          moved.push(b);
        }
        for (const c of changed) around(next, c.x, c.y, c.x, c.y);
        // The terrain grid lies within a cell of the placement grid, so two cells past a base's bounds hold every cell it overlaps.
        for (const { rect } of moved) {
          around(next, Math.floor(rect.x) - 2, Math.floor(rect.y) - 2, Math.ceil(rect.x + rect.w) + 2, Math.ceil(rect.y + rect.h) + 2);
        }
        return errors();
      },
    };
  },
});

function needBase(fail: Fail, x: number, y: number): ValidationError {
  return fail('error.need_base_support', evidenceOn(TERRAIN_GRID, [{ x, y }]), {
    messageParams: { window: BASE_SUPPORT.window, reach: BASE_SUPPORT.reach },
  });
}

/** The layer a cell's solid mass reaches; -1 where it holds none. */
function massOf(t: TerrainCell | null | undefined): number {
  return !t || t.type === TerrainType.None ? -1 : surfaceElevation(t);
}

/**
 * The layer each cell's solid mass reaches, indexed y*width+x; −1 where a cell holds none.
 *
 * Mountain and water alike reach their standable surface (a Γ patch counts via its patchBase —
 * surfaceElevation, not the cosmetic tier): converting a block to water keeps the window's
 * support where it was.
 *
 * Int8Array: the range is −1..ELEVATION_MAX, and a typed array keeps the 3x3 test to an indexed
 * read with no per-neighbour bounds object or terrain re-derivation.
 */
function massField(state: GridState, width: number, height: number): Int8Array {
  const out = new Int8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = state.cells[y];
    for (let x = 0; x < width; x++) {
      out[y * width + x] = massOf(row?.[x]?.terrain);
    }
  }
  return out;
}

function has3x3Base(
  grid: { mass: Int8Array; width: number; height: number },
  x: number, y: number, targetElev: number, bases: readonly TerrainBase[],
): boolean {
  const { mass, width, height } = grid;
  // Per-cell support ("cap >= E") is monotone in E, so a valid E in [max(ground, N-reach), N-1]
  // exists iff the lowest candidate E works: one window pass at that E suffices, because lower
  // layers are implied by the no-floating rule (and no realSurface allocations in the hot loop).
  const minBase = Math.max(GROUND_SUPPORT_LAYER, targetElev - BASE_SUPPORT.reach);
  for (let dy = -HALF_WINDOW; dy <= HALF_WINDOW; dy++) {
    for (let dx = -HALF_WINDOW; dx <= HALF_WINDOW; dx++) {
      const nx = x + dx, ny = y + dy;
      // Off the map is not support: the 3x3 must land entirely on the grid.
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
      if (mass[ny * width + nx]! >= minBase) continue;
      if (!bases.some(b => b.elevation >= minBase && rectsOverlap(b.rect, terrainCellRect({ x: nx, y: ny })))) return false;
    }
  }
  return true;
}
