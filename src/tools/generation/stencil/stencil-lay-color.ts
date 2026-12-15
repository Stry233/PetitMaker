/**
 * The colour read: each covered cell told in the nearest entry of a palette, either the terrain ramp
 * (with water as one more entry or as the body) or the catalogue's coloured items.
 *
 * Terrain is built bottom-up through `terrain-plan/commit.ts:raiseBottomUp`, as the maze builds its
 * walls: a cell that wants layer 4 gets 1, 2 and 3 under it first. That is what keeps an arbitrary
 * picture legal without the rules having to reject most of it — nothing ever floats, so the 3x3 base
 * rule has a mass to find. A layer refused as a batch is retried cell by cell and only the cells that
 * took it climb any further, so the shape degrades at its edges rather than vanishing.
 */
import { placeObjectCommand } from '../../../core/model/command-build';
import { paintLayer, raiseBottomUp, type RaiseTarget } from '../terrain-plan';
import { TerrainType } from '../../../core/model/types';
import type { Command, GridState, MacroCoord, ValidationResult } from '../../../core/model/types';
import type { Stencil, StencilWaterRole } from '../recipe';
import { getCell } from '../../../core/model/grid-model';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';
import { flatSweepOffenders } from '../../../rules/placement';
import { COMPACT_IMAGE_LIMIT, covered, fitTarget, narrowRange, nearestByColor, nearestTerrain, paletteToneRange, relaxHeights, sourceToneRange, terrainPalette, toneFit, withTone, type ToneRange } from './stencil';
import { DIFFUSION, matchWithDiffusion, RAMP_DIFFUSION } from './stencil-sample';
import { luma } from './color';
import { bedCells, hueReach, hueToneOffsets, planBorrow, planColorFill, readSmallBox, settleWaterBodies, smallBoxWeight, sourceColor, BORROW_COVER_MIN, type BorrowPolicy } from './stencil-small';
import { FEATURE_MAX_SHARE } from './stencil-feature';
import { declaredColorPalette, type ColorEntry } from './stencil-palette';
import { BASE_SUPPORT } from '../../../core/game/profile';
import { inFigure, mapCell, piece, writable, type StencilPlacement, type StencilResult } from './stencil-lay';

/**
 * Maps covered source cells into a material palette. Source tones are fitted over the cells that can
 * actually be written, without error diffusion across small hard-edged drawings. `span` uses the full
 * palette range. `hueAware` converts hue separation into tone only for small, single-hue palettes;
 * `plain` retains the unshifted tone reading for lightness decisions.
 */
interface PaletteReading {
  contrast: number;
  damping: number;
  fitTones: boolean;
  span?: boolean;
  hueAware?: boolean;
}

function paletteReader(
  state: GridState,
  placement: StencilPlacement,
  palette: readonly { rgb: number }[],
  { contrast, damping, fitTones, span = false, hueAware = false }: PaletteReading,
): {
  wanted: (index: number) => number | null;
  /** The same reading with no hue lift in it: the picture's own tone, landed on the palette. What
   *  asks a question about lightness (which cells are the picture's light) reads this, so a lever
   *  about colour cannot move a decision about tone. */
  plain: (index: number) => number | null;
  damping: number;
  source: ToneRange;
  matchable: (index: number) => boolean;
} {
  const { stencil } = placement;
  const matchable = (i: number): boolean => inFigure(state, placement, i);
  const reach = paletteToneRange(palette);
  // Include hue lift in the measured source range so the ordinary fit keeps every palette entry
  // reachable instead of clipping shifted cells at the endpoints.
  const lift = hueAware ? hueReach(smallBoxWeight(stencil), reach) : 0;
  const hue = lift > 0 ? hueToneOffsets(stencil, matchable, lift) : null;
  const lifted = hue
    ? (i: number): number => {
      const rgb = stencil.color[i] ?? 0;
      return hue[i] === 0 ? rgb : withTone(rgb, Math.min(255, Math.max(0, luma(rgb) + hue[i]!)));
    }
    : (i: number): number => stencil.color[i] ?? 0;
  const lumas: number[] = [];
  for (let i = 0; i < stencil.width * stencil.height; i++) if (matchable(i)) lumas.push(luma(lifted(i)));
  const source = sourceToneRange(lumas);
  const target = fitTones ? (span ? reach : fitTarget(source, reach)) : source;
  const fit = toneFit(narrowRange(source, contrast), target);
  const wanted = (i: number): number | null => (matchable(i) ? fit(lifted(i)) : null);
  return {
    wanted,
    plain: hue ? (i) => (matchable(i) ? fit(stencil.color[i] ?? 0) : null) : wanted,
    damping: stencil.nature === 'flat' ? 0 : damping,
    source,
    matchable,
  };
}

/**
 * Whether a covered cell sits on the picture's own edge: one of its four neighbours is not part of
 * the picture.
 *
 * A cell off the stencil counts as covered here, so a picture that fills its whole box — a
 * photograph, anything without transparency — has no silhouette at all rather than a rectangular
 * frame drawn round its border.
 */
function silhouetteEdge(stencil: Stencil, x: number, y: number): boolean {
  const inside = (cx: number, cy: number): boolean =>
    cx < 0 || cy < 0 || cx >= stencil.width || cy >= stencil.height || covered(stencil, cx, cy);
  return !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
}

/** The tone between neighbouring entries of a palette: what a difference has to cross to say anything,
 *  and what "just below the water's own tone" is measured in. */
function paletteStep(palette: readonly { rgb: number }[]): number {
  const range = paletteToneRange(palette);
  return (range.hi - range.lo) / Math.max(1, palette.length - 1);
}

/** Water threshold halfway between the two brightest palette tones. */
function waterTone(palette: readonly { rgb: number }[]): number {
  const tones = palette.map((entry) => luma(entry.rgb)).sort((a, b) => a - b);
  const top = tones[tones.length - 1] ?? 0, next = tones[tones.length - 2] ?? top;
  return (top + next) / 2;
}

interface StencilColorOptions {
  /** The ramp's depth: how many greens the picture may be told in. */
  maxElevation: number;
  /** How much of the picture's tonal range spreads across the palette; 1 leaves it alone. */
  contrast?: number;
  /** The part water plays (`recipe.ts:StencilWaterRole`): the green ramp alone, the ramp with the
   *  blue as one more entry, or water as the body with mountain drawing its outline. `none` when absent. */
  water?: StencilWaterRole;
  /** Whether source tones are fitted to the palette's range; on when absent. */
  fitTones?: boolean;
}

/**
 * Renders covered image cells with the nearest terrain palette entry; transparent cells retain the
 * map beneath them. Water may be excluded, participate as an ordinary colour, or serve as the primary
 * material for bright interior cells. Silhouette cells always remain terrain to form a containing
 * bank. `fitTones` controls whether source tones are fitted to the available range.
 */
export function layStencilColor(
  state: GridState,
  placement: StencilPlacement,
  executeCommand: (cmd: Command) => ValidationResult,
  { maxElevation, contrast = 1, water = 'none', fitTones = true }: StencilColorOptions,
): StencilResult {
  const { origin, stencil, allow, facing } = placement;
  const compact = Math.min(stencil.width, stencil.height) < COMPACT_IMAGE_LIMIT;
  const palette = terrainPalette(Math.max(1, maxElevation), water === 'palette');
  // The coatings a terrain picture may borrow a hue from: the road surfaces, which declare their own
  // colours in the catalog, so this needs no canvas and crosses into the candidate worker intact.
  const smallCoatings = declaredColorPalette('roads');
  // What the picture is fitted against, which is not always what it is matched against. As the
  // primary material the blue is the light end of the picture's own range, so the fit has to know
  // about it; the match below still runs over the greens alone, since a cell that is not the water's
  // is the ramp's.
  const fitted = water === 'primary' ? terrainPalette(Math.max(1, maxElevation), true) : palette;
  const { width: sw, height: sh } = stencil;

  // The colour a cell wants, as a height, before anything is asked of the rules. Water is marked
  // separately: it is laid at ground level and takes no part in the support arithmetic. A cell this
  // run cannot write stays 0, so the relax below treats it as the ground it will remain.
  //
  // The match is diffused: nine colours cannot hold a photograph's shading, so each cell's error is
  // spent on the cells after it and the area reads as the colour the picture had.
  const want = new Int16Array(sw * sh);
  const isWater = new Uint8Array(sw * sh);
  const read = paletteReader(state, placement, fitted, {
    contrast, damping: RAMP_DIFFUSION, fitTones, span: water === 'primary', hueAware: true,
  });
  let wanted = read.wanted;
  if (water === 'primary') {
    // The cells water may take are the picture's inside: its silhouette is the bank, whatever the
    // tone there, so a pond is always drawn within a shape.
    //
    // A picture of one colour is all light. It has no tones to grade, so the fit lands the whole of
    // it on one tier and a nearest-tone cut would find either none of it or all of it; the material
    // it was asked for decides, and the answer is a lake in the shape of the subject with its own
    // outline as the bank.
    const cut = read.source.hi - read.source.lo < 1 ? -Infinity : waterTone(fitted);
    for (let i = 0; i < sw * sh; i++) {
      const rgb = read.wanted(i);
      if (rgb === null || silhouetteEdge(stencil, i % sw, (i / sw) | 0)) continue;
      if (luma(rgb) >= cut) isWater[i] = 1;
    }
    // A pond wants a body. At this size a highlight is a few scattered cells and lands as that many
    // one-cell ponds, which read as holes in the figure rather than as water in it, so a body under the
    // minimum either grows out of the lightest cells beside it or goes back to being land.
    settleWaterBodies(
      stencil, isWater, smallBoxWeight(stencil),
      { tone: (i) => { const rgb = read.wanted(i); return rgb === null ? null : luma(rgb); }, cut, step: paletteStep(fitted) },
      (i) => read.wanted(i) !== null && !silhouetteEdge(stencil, i % sw, (i / sw) | 0),
    );
    // A water cell is declined by the match, so it neither takes a green nor spends an error on the
    // cells after it: the terrain is matched against the ramp as if it were the whole picture.
    wanted = (i): number | null => (isWater[i] ? null : read.wanted(i));
  }
  const boxWeight = smallBoxWeight(stencil);
  const ramp = palette.filter((entry) => entry.type === TerrainType.Mountain);
  if (boxWeight > 0 && water === 'palette') {
    // Water is a material, not one more step of lightness, and the small box's allocation spreads areas
    // across the palette by tone: with the blue in it as the brightest entry, a merely pale area would
    // land on water. So where the blue is one entry among the greens, the cells nearest to it are
    // decided first, exactly as the primary role does, and the areas are then allocated over the ramp
    // alone.
    for (let i = 0; i < sw * sh; i++) {
      const rgb = wanted(i);
      if (rgb === null) continue;
      if (nearestTerrain(palette, rgb).type === TerrainType.Water) isWater[i] = 1;
    }
    const blue = palette.find((entry) => entry.type === TerrainType.Water);
    settleWaterBodies(
      stencil, isWater, boxWeight,
      {
        tone: (i) => { const rgb = wanted(i); return rgb === null ? null : luma(rgb); },
        cut: blue ? luma(blue.rgb) : Infinity, step: paletteStep(palette),
      },
      (i) => wanted(i) !== null,
    );
    const terrainOnly = wanted;
    wanted = (i): number | null => (isWater[i] ? null : terrainOnly(i));
  }
  // Compact terrain keeps local details; mixed material still needs coherent plateaus for coatings.
  const small = readSmallBox(stencil, {
    matchable: (i) => wanted(i) !== null, colorAt: (i) => wanted(i) ?? 0,
    weight: boxWeight, entries: ramp, distinct: !compact || water === 'palette', damping: read.damping,
    // What an area of this depth may be told in: the support rules give a block three layers over the
    // ground beside it, so a cell one step inside the figure can stand at three and no higher. Read
    // as the palette's own tone, since that is what the allocation orders entries by.
    minTone: (depth) => {
      const cap = Math.max(1, Math.min(maxElevation, BASE_SUPPORT.reach * Math.max(1, depth)));
      let tone = Infinity;
      for (const entry of ramp) if (entry.elevation <= cap) tone = Math.min(tone, luma(entry.rgb));
      return tone;
    },
  });
  // Where the water has already been decided, the match is over the ramp alone. The blue is the palette's
  // brightest entry, so a cell the water pass left as land could still be handed it here — one cell at a
  // time, which is the speck the pass exists to remove.
  // Which regions are told in a borrowed material, decided on the picture's own colours over the
  // regions the reading above composed — so what the ramp cannot say is spent once per region rather
  // than once per cell. The coatings are laid after the terrain is up (below).
  const borrow = small && smallCoatings.length > 0
    ? planBorrow(small, (area) => sourceColor(stencil, area), ramp, smallCoatings, borrowPolicy(water))
    : null;
  let coated = 0;
  const matched = boxWeight > 0 && water === 'palette' ? ramp : palette;
  const chosen = matchWithDiffusion(
    stencil,
    small?.wanted ?? wanted,
    (rgb) => nearestTerrain(matched, rgb),
    (entry) => entry.rgb,
    small?.damping ?? read.damping,
  );
  for (let i = 0; i < chosen.length; i++) {
    const match = chosen[i];
    if (!match) continue;
    if (match.type === TerrainType.Water) { isWater[i] = 1; continue; }
    want[i] = match.elevation;
  }
  // Lower what cannot stand. A picture chooses its own heights and they land in any order, so
  // without this every bright cell beside a dark one is refused and takes the stroke with it.
  relaxHeights(want, sw, sh);

  const ceiling = Math.max(1, maxElevation);
  const targets: RaiseTarget[] = [];
  const blue: MacroCoord[] = [];
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (!covered(stencil, x, y)) continue;
      const coord = { x: origin.x + x, y: origin.y + y };
      if (!writable(state, coord.x, coord.y, allow)) continue;
      if (isWater[i]) { blue.push(coord); continue; }
      const top = want[i]!;
      if (top >= 1) targets.push({ coord, top: Math.min(top, ceiling) });
    }
  }
  const res: StencilResult = raiseBottomUp(targets, executeCommand, { settle: BASE_SUPPORT.reach });
  // A region whose colour the ramp cannot say is paved in one that can (`stencil-small.ts:planBorrow`).
  // Eight greens have one hue between them, so a warm or a grey region arrives as a tier of green and
  // says nothing about its own colour; the road surfaces carry real hues and are coatings, so a region
  // told in one keeps the terrain underneath it. Laid after the terrain, against the surface the rules
  // actually built rather than the one the match asked for. Only the mixed material reaches any of it
  // (`borrowPolicy`), so the whole of what follows is a no-op for a mountain or a water picture.
  if (small) {
    // Whether a cell of a region will hold a coating at all, against the surface the rules just built.
    const holds = (i: number): boolean => {
      if (isWater[i]) return false;
      const at = mapCell(placement, i);
      return writable(state, at.x, at.y, allow) && coatable(state, at.x, at.y);
    };
    const pave = (cells: readonly number[], catalogId: string): void => {
      for (const i of cells) {
        const at = mapCell(placement, i);
        if (executeCommand(placeObjectCommand(piece(state, facing, catalogId, at))).success) { res.placed++; coated++; }
        else res.skipped++;
      }
    };
    const paved = new Set<number>();
    for (const [id, catalogId] of borrow ?? []) {
      const cells = small.regions[id]!.cells.filter(holds);
      // A borrow either covers its region or is not worth taking. A coating wants flat ground and a
      // region is a plateau, so its right and bottom edge rows sit against a different tier and refuse:
      // that is a fringe on a paved area, which is fine, and on a region where most of the cells refuse
      // it is a scatter of paving over a tier of green — the region arrives in two colours and reads as
      // neither, which fragments the areas the composition has just made.
      if (cells.length < small.regions[id]!.cells.length * BORROW_COVER_MIN) continue;
      paved.add(id);
      pave(cells, catalogId);
    }
    // And a body the ground refused gets a bed of the same colour (`stencil-small.ts:planColorFill`).
    // The region above is either paved whole or told in green, and a subject's own mass on broken ground
    // is the second: a colour no green can approximate, too big for the accent to mark, said by nothing.
    // A bed is a block inside the body rather than a
    // claim on its surface, so it is bounded to a sixteenth of the figure and gathered around one seed.
    // Behind the same policy the paving above read, and charged against what that paving actually laid:
    // a borrow the cover test declined took none of the promise, so the room reappears.
    for (const fill of planColorFill(
      small, (area) => sourceColor(stencil, area), ramp, smallCoatings,
      {
        bodyShare: FEATURE_MAX_SHARE, paved, policy: borrowPolicy(water), coated,
        ground: (id) => small.regions[id]!.cells.filter(holds).length,
      },
    )) {
      pave(bedCells(stencil, small.regions[fill.region]!, holds, fill.want), fill.catalogId);
    }
    if (coated > 0) res.coated = coated;
  }
  // Batched like every layer: one command per cell would come to thousands on a planet-scale run.
  const wet = paintLayer(blue, TerrainType.Water, 0, executeCommand);
  res.placed += wet;
  res.skipped += blue.length - wet;
  return res;
}

/**
 * What the water role a picture was asked for lets it borrow (`stencil-small.ts:BorrowPolicy`). A
 * mountain picture is mountain and a water picture is water and its banks, and neither lays a road,
 * which would confuse a single-terrain read; the ramp with water as one more entry, which exists to
 * spend colour, borrows freely. Both borrowing instruments, the paved region (`stencil-small.ts:planBorrow`) and
 * the bed inside a body (`planColorFill`), read this one answer. A picture built from objects never
 * reaches here, since its palette has hues of its own.
 */
function borrowPolicy(water: StencilWaterRole): BorrowPolicy {
  return water === 'palette' ? 'free' : 'none';
}

/**
 * Whether a 1x1 coating placed here would pass its own flat trait: the cell, the one right of it, the
 * one below and the corner between them, all at one surface elevation and none of them water.
 *
 * Asked before the rules refuse, not instead of them. The placement still goes through the executor and
 * the rules still decide; what this avoids is issuing a command per cell of a region that is a hillside,
 * where every one of them is a refusal. The sweep is the `flat` trait's own test.
 */
function coatable(state: GridState, x: number, y: number): boolean {
  const own = getCell(state.cells, x, y);
  if (!own) return false;
  return flatSweepOffenders(state, { x, y }, 1, 1, surfaceElevation(own.terrain)).length === 0;
}

export function matchObjectColors(
  state: GridState,
  placement: StencilPlacement,
  palette: readonly ColorEntry[],
  contrast: number,
  fitTones: boolean,
): (ColorEntry | null)[] {
  const { stencil } = placement;
  const read = paletteReader(state, placement, palette, { contrast, damping: DIFFUSION, fitTones });
  // The area reading a small box gets, without the hue lift or the forced distinctness that a ramp of
  // one hue needs: this palette has real hues, so an area's own colour already lands somewhere the
  // picture recognises, and what a small box still wants is the area rather than the dithered cell.
  const small = readSmallBox(stencil, {
    matchable: read.matchable, colorAt: (i) => read.wanted(i) ?? 0,
    weight: smallBoxWeight(stencil), entries: palette, distinct: false, damping: read.damping,
  });
  return matchWithDiffusion(
    stencil,
    small?.wanted ?? read.wanted,
    (rgb) => nearestByColor(palette, rgb),
    (entry) => entry.rgb,
    small?.damping ?? read.damping,
  );
}

/**
 * The picture as objects: per cell, the item whose colour comes nearest the picture's there. The
 * catalogue has dozens of hues where the terrain ramp has eight greens and a blue, so a colour mode
 * reproduces rather than paraphrases. The palette must hold single-cell items; refusals (an occupied
 * cell, ground an item will not stand on) are counted and skipped. `fitTones` off changes little,
 * since the catalogue's hues already span white to near-black.
 */
export function layStencilObjectColor(
  state: GridState,
  placement: StencilPlacement,
  palette: readonly { catalogId: string; rgb: number }[],
  executeCommand: (cmd: Command) => ValidationResult,
  { contrast = 1, fitTones = true, matches }: { contrast?: number; fitTones?: boolean; matches?: readonly (ColorEntry | null)[] } = {},
): StencilResult {
  if (palette.length === 0) return { placed: 0, skipped: 0 };
  const chosen = matches ?? matchObjectColors(state, placement, palette, contrast, fitTones);
  const { width, height } = placement.stencil;
  return layMatchedStencilObjects(state, { ...placement, width, height }, chosen, executeCommand);
}

/** Lay pre-matched cells without resampling, including a player's hand-edited road design. */
export function layMatchedStencilObjects(
  state: GridState,
  { origin, width, height, allow, facing }: Omit<StencilPlacement, 'stencil'> & { width: number; height: number },
  chosen: readonly (ColorEntry | null)[],
  executeCommand: (cmd: ReturnType<typeof placeObjectCommand>) => ValidationResult,
): StencilResult {
  let placed = 0, skipped = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const match = chosen[y * width + x];
      if (!match) continue;
      const at = { x: origin.x + x, y: origin.y + y };
      if (!writable(state, at.x, at.y, allow)) { skipped++; continue; }
      if (executeCommand(placeObjectCommand(piece(state, facing, match.catalogId, at))).success) placed++;
      else skipped++;
    }
  }
  return { placed, skipped };
}
