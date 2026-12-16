/** The decoration pass: marks laid over a picture after its primary material, on its features or its most salient cells. */
import { placeObjectCommand, removeObjectCommand } from '../../../../core/model/command-build';
import type { Command, GridState, ValidationResult } from '../../../../core/model/types';
import type { Stencil } from '../../recipe';
import { NEIGHBORS4_NESW } from '../../../../core/grid/directions';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { getObjectIndex, objectAt } from '../../../../state/objects/object-index';
import { covered } from '../stencil';
import { nearestByColor } from '../picture/tone';
import { colorDistance, luma } from '../color';
import { smallBoxWeight } from '../picture/small';
import { detectFeatures, featureBudget, planFeatureMarks } from '../picture/feature';
import { isChunkLoadEnforced } from '../../../../core/model/load';
import { LoadBudget } from '../../load-budget';
import { isCoatingItem } from '../../../../core/model/catalog/traits';
import { inFigure, mapCell, piece, type StencilPlacement, type StencilResult } from './lay';

/**
 * How much of a picture the background decoration may take, at most, whatever it is asked for.
 *
 * The decoration marks the picture's anchor points, so past a small share it stops marking anything
 * and starts being a competing image — and every one of its cells is an object standing on the
 * result, which the load rules have to carry.
 *
 * In a small box this pass is not what the decoration is for at all: it fades out across the box gate
 * and the features take over (`picture/feature.ts`).
 */
const DECOR_MAX_SHARE = 0.15;
const DECOR_DEFAULT_SHARE = 0.08;

/**
 * The least salience worth marking, in the units of the Sobel sum below.
 *
 * A step of one luma level across a cell comes to four here, so this is a step of two — under
 * anything the eye can see, and above the arithmetic's own residue on a picture that is genuinely
 * flat (which is never exactly zero once three channel weights have been summed).
 */
const DECOR_MIN_SALIENCE = 8;

/**
 * How strongly the picture changes at a cell: the luma gradient, Sobel over the eight around it.
 * Detail rather than brightness, so an accent lands on an eye or an outline, never on a flat wall.
 *
 * A neighbour off the stencil, or one the picture does not cover, reads as the cell's own colour
 * rather than as black. Otherwise the picture's own rim is the strongest edge in it and a flat
 * colour would accent all the way round its border, which is a frame rather than a mark.
 */
function detailAt(stencil: Stencil, x: number, y: number): number {
  const own = stencil.color[y * stencil.width + x] ?? 0;
  const at = (cx: number, cy: number): number =>
    luma(covered(stencil, cx, cy) ? (stencil.color[cy * stencil.width + cx] ?? 0) : own);
  const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)
    - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
  const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)
    - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
  return Math.abs(gx) + Math.abs(gy);
}

/**
 * How far a cell's colour is from anything the primary palette can draw: the half of salience that
 * marks what the material cannot say (a red bow on a green ramp), in the gradient's channel-weighted
 * units so the two add. Read on the source colour, as `nearestByColor` picks the decoration's
 * species, so marking and planting read one picture; the tone fit shifts the whole picture's miss by
 * a constant that `layStencilDecor`'s floor subtraction removes.
 */
function missAt(palette: readonly { rgb: number }[], rgb: number): number {
  const nearest = nearestByColor(palette, rgb);
  if (!nearest) return 0;
  return colorDistance(rgb, nearest.rgb);
}

interface StencilDecorOptions {
  /** The objects this run laid, which a mark may replace. */
  replaceable?: ReadonlySet<string>;
  /** The palette the primary material was told in, which a mark is measured against. */
  primary?: readonly { rgb: number }[];
  /** Whether this run laid coatings a feature mark may replace. */
  paved?: boolean;
}

/**
 * Decorate a stencil after its primary material. Small images spend the budget on detected color
 * features; larger images rank background cells by luma gradient plus palette miss. Selection is
 * deterministic, capped, and spaced. Feature marks may replace coating laid by this run; background
 * marks replace only this run's object tiling. All placements still pass ordinary map rules.
 */
export function layStencilDecor(
  state: GridState,
  placement: StencilPlacement,
  decor: { palette: readonly { catalogId: string; rgb: number }[]; density?: number },
  executeCommand: (cmd: Command) => ValidationResult,
  { replaceable, primary = [], paved = false }: StencilDecorOptions = {},
): StencilResult {
  const { stencil, facing } = placement;
  const { palette } = decor;
  if (palette.length === 0) return { placed: 0, skipped: 0 };
  const { width: sw, height: sh } = stencil;
  const figure = (i: number): boolean => inFigure(state, placement, i);

  const candidates: { i: number; detail: number; miss: number }[] = [];
  let floor = Infinity;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (!figure(i)) continue;
      const miss = primary.length ? missAt(primary, stencil.color[i] ?? 0) : 0;
      if (miss < floor) floor = miss;
      candidates.push({ i, detail: detailAt(stencil, x, y), miss });
    }
  }
  if (candidates.length === 0) return { placed: 0, skipped: 0 };
  const base = floor === Infinity ? 0 : floor;
  const ranked = candidates.map((c) => ({ i: c.i, salience: c.detail + (c.miss - base) }));
  ranked.sort((a, b) => (b.salience - a.salience) || (a.i - b.i));

  const taken = new Set<number>();
  let placed = 0, skipped = 0;

  /** One mark at one cell, if the cell will take it. Null where nothing was attempted at all. */
  const mark = (i: number, catalogId: string, spaced: boolean, mayCoat: boolean): boolean | null => {
    if (!figure(i) || taken.has(i)) return null;
    const x = i % sw, y = (i / sw) | 0;
    if (spaced) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) if (taken.has((y + dy) * sw + (x + dx))) return null;
      }
    }
    const at = mapCell(placement, i);
    const standing = objectAt(getObjectIndex(state), at);
    if (isChunkLoadEnforced(state)) {
      const budget = new LoadBudget(state);
      if (standing) budget.change(standing, -1);
      budget.change({ id: '', catalogId, position: at, rotation: 0, elevation: 0 }, 1);
      if (!budget.fits) return false;
    }
    if (standing) {
      if (!replaceable?.has(standing.id)) return false;
      if (!mayCoat && isCoatingItem(getCatalogItem(standing.catalogId))) return false;
      if (!executeCommand(removeObjectCommand(standing)).success) return false;
    }
    if (!executeCommand(placeObjectCommand(piece(state, facing, catalogId, at))).success) {
      // The base object goes back under its own id, which the load rule credits with its own load.
      if (standing) executeCommand(placeObjectCommand(standing));
      return false;
    }
    taken.add(i);
    return true;
  };

  /**
   * A mark the ground refused where it was wanted, tried on the four edge neighbours in a fixed order,
   * so the pass stays one function of the picture. The salient cells of a picture built in terrain are
   * its edges and colour boundaries, and an edge in terrain is a step: a flat placement is refused a
   * cell away from one, so exactly the cells worth marking are the ones that refuse.
   */
  const markBeside = (i: number, catalogId: string, spaced: boolean, mayCoat: boolean): boolean => {
    for (const [dx, dy] of NEIGHBORS4_NESW) {
      const x = i % sw + dx, y = ((i / sw) | 0) + dy;
      if (x < 0 || y < 0 || x >= sw || y >= sh) continue;
      if (mark(y * sw + x, catalogId, spaced, mayCoat) === true) return true;
    }
    return false;
  };

  const weight = smallBoxWeight(stencil);
  if (weight > 0) {
    const features = detectFeatures(stencil, figure, primary, palette);
    for (const plan of planFeatureMarks(features, palette, featureBudget(candidates.length))) {
      // Down the feature's own cells until the budget's share of them stands: a cell at the feature's
      // edge is a cell against a step, which a flat placement is refused, and the plan cannot know which
      // ones those are (`FeatureMark.cells`).
      let stood = 0;
      for (const i of plan.cells) {
        if (stood >= plan.want) break;
        const at = mark(i, plan.catalogId, false, true);
        if (at === null) continue;
        if (at || markBeside(i, plan.catalogId, false, true)) { stood++; placed++; } else skipped++;
      }
    }
  }

  const share = Math.min(DECOR_MAX_SHARE, Math.max(0, decor.density ?? DECOR_DEFAULT_SHARE));
  // The background's own ceiling, on top of whatever the features have already spent.
  const cap = placed + Math.floor(ranked.length * share * (1 - weight));
  for (const { i, salience } of ranked) {
    if (placed >= cap) break;
    if (salience < DECOR_MIN_SALIENCE) break;   // flat and in reach from here down: nothing to mark
    const rgb = stencil.color[i] ?? 0;
    const match = nearestByColor(palette, rgb);
    if (!match) break;
    const at = mark(i, match.catalogId, true, paved);
    if (at === null) continue;
    if (at || markBeside(i, match.catalogId, true, paved)) placed++; else skipped++;
  }
  return { placed, skipped };
}
