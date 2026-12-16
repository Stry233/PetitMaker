/*
 * The kinds of furniture set, as relations between parts and never coordinates, so one recipe
 * adapts to whichever pieces are drawn. A set is drawn upright, opening to +y (the side a front faces
 * at rotation 0), with its axis through the focal piece; it is turned once to the side it opens to.
 *
 * Each step lays one part beside what is already laid, and every step off the axis lays a mirrored
 * pair, so a set is symmetric by construction. Steps run in ring order (`RINGS`), so dropping the
 * outer rings leaves what the inner ones laid where it was.
 */
import type { FurnishingPart } from '../../core/model/catalog/furnishing';

/** The parts of a set by how much it needs them: the core is the focal piece and what faces it, and
 *  what stands on its tables comes next. `back` is a piece behind or beside the core that the set
 *  reads by and a place repeats with every set (the tent behind a fire, the bench behind a row of
 *  play pieces), where a `frame` piece is the set's own edge that a place replaces with its frame. */
export type SetRing = 'core' | 'riders' | 'back' | 'light' | 'floor' | 'frame' | 'canopy' | 'marker';

/** The rings in the order they are laid; a smaller candidate drops them from the end. */
export const RINGS: readonly SetRing[] = ['core', 'riders', 'back', 'light', 'floor', 'frame', 'canopy', 'marker'];

/** Where a step lays its part, relative to what is laid before it (the laid box) and the axis.
 *  - `focal`: one piece on the axis, the first of the set.
 *  - `sides`: a pair either side of the laid box, centred on the focal piece's height.
 *  - `behind`: one piece on the axis beyond the box's far side.
 *  - `far-corners`, `open-corners`: a pair beyond the box's far or open corners.
 *  - `under`: one piece on the axis under the focal piece (a rug), sharing its cells.
 *  - `on-tables`: one piece centred on every table the set holds.
 *  - `around`: four pieces on the four sides of the box, for a set symmetric both ways.
 *  - `corners`: four pieces at the box's four corners, for a set symmetric both ways.
 *  - `ahead`: one piece on the axis beyond the box's open side, for a piece that faces the focal one
 *    from the front (a chair at a desk), which no pair beside the box can stand for.
 *  - `way-in`: no piece but an area on the axis kept open (a door's path), `size` cells across and
 *    deep, which the later steps lay beside in place of a focal piece. */
export type StepPlace = 'focal' | 'way-in' | 'sides' | 'behind' | 'ahead' | 'far-corners' | 'open-corners' | 'under' | 'on-tables' | 'around' | 'corners';

/** Which way a laid piece faces: toward the axis or the focal piece, or out of the set's open side. */
export type StepFacing = 'in' | 'open';

export interface SetStep {
  readonly place: StepPlace;
  readonly parts: readonly FurnishingPart[];
  readonly ring: SetRing;
  readonly facing?: StepFacing;
  /** Half cells left between the piece and the box, 0 to touch. */
  readonly gap?: 0 | 1;
  /** The way in's size in cells, across the axis and along it. */
  readonly size?: { readonly w: number; readonly h: number };
}

interface SetRecipe {
  /** What the set is, in one line, for a caller to offer the kind by. */
  readonly summary: string;
  /** Symmetric about the axis alone, or about both axes (a centrepiece). */
  readonly symmetry: 'mirror' | 'four';
  readonly steps: readonly SetStep[];
}

export const SET_RECIPES = {
  dining: {
    summary: 'a table with a chair either side facing it, a piece on the table, lamps at the open corners, planters at the far corners and a parasol behind',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['table'], ring: 'core' },
      { place: 'sides', parts: ['seat'], ring: 'core', facing: 'in', gap: 0 },
      { place: 'on-tables', parts: ['tabletop', 'table-lamp'], ring: 'riders' },
      { place: 'open-corners', parts: ['floor-lamp', 'street-lamp'], ring: 'light', gap: 1 },
      { place: 'far-corners', parts: ['planter'], ring: 'frame', gap: 0 },
      { place: 'behind', parts: ['parasol'], ring: 'canopy', gap: 0 },
    ],
  },
  lounge: {
    summary: 'two seats or benches facing across a low table on a rug, lamps behind them, a shelf or counter at the back and planters at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['low-table'], ring: 'core' },
      { place: 'sides', parts: ['seat', 'bench'], ring: 'core', facing: 'in', gap: 1 },
      { place: 'on-tables', parts: ['tabletop', 'table-lamp'], ring: 'riders' },
      { place: 'far-corners', parts: ['floor-lamp'], ring: 'light', gap: 0 },
      { place: 'under', parts: ['rug'], ring: 'floor' },
      { place: 'behind', parts: ['shelf', 'counter'], ring: 'frame', facing: 'open', gap: 1 },
      { place: 'open-corners', parts: ['planter'], ring: 'frame', gap: 0 },
    ],
  },
  picnic: {
    summary: 'a low table on a rug with seats on three sides, planters or topiary framing the back and ornaments or plush toys at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['low-table'], ring: 'core' },
      { place: 'sides', parts: ['seat'], ring: 'core', facing: 'in', gap: 0 },
      { place: 'behind', parts: ['bench', 'seat'], ring: 'core', facing: 'open', gap: 0 },
      { place: 'on-tables', parts: ['tabletop'], ring: 'riders' },
      { place: 'under', parts: ['rug'], ring: 'floor' },
      { place: 'far-corners', parts: ['planter', 'topiary'], ring: 'frame', gap: 0 },
      { place: 'open-corners', parts: ['ornament', 'plush'], ring: 'marker', gap: 1 },
    ],
  },
  overlook: {
    summary: 'seats, loungers or benches facing out of the open side either side of a small table, lamps outside them and planters at the far corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['low-table', 'table'], ring: 'core' },
      { place: 'sides', parts: ['seat', 'lounger', 'bench'], ring: 'core', facing: 'open', gap: 0 },
      { place: 'on-tables', parts: ['tabletop'], ring: 'riders' },
      { place: 'sides', parts: ['floor-lamp', 'street-lamp'], ring: 'light', gap: 0 },
      { place: 'far-corners', parts: ['planter'], ring: 'frame', gap: 0 },
    ],
  },
  centrepiece: {
    summary: 'a fountain, statue or rockery faced by benches from four sides, with lamps and planters in the corners',
    symmetry: 'four',
    steps: [
      { place: 'focal', parts: ['fountain', 'statue', 'rockery'], ring: 'core' },
      { place: 'around', parts: ['bench'], ring: 'core', facing: 'in', gap: 1 },
      { place: 'corners', parts: ['floor-lamp', 'street-lamp'], ring: 'light' },
      { place: 'corners', parts: ['planter'], ring: 'frame' },
    ],
  },
  terminal: {
    summary: 'the end of a street: a planter or topiary with a bench either side facing out, lamps outside them and a bin or sign at the ends',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['planter', 'topiary'], ring: 'core' },
      { place: 'sides', parts: ['bench'], ring: 'core', facing: 'open', gap: 0 },
      { place: 'sides', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 0 },
      { place: 'sides', parts: ['bin', 'sign'], ring: 'marker', facing: 'open', gap: 1 },
    ],
  },
  'house-front': {
    summary: 'benches or seats either side of a door\'s path, lamps at the open corners and planters outside them, laid with the frame against the house',
    symmetry: 'mirror',
    steps: [
      { place: 'way-in', parts: [], ring: 'core', size: { w: 3, h: 2 } },
      { place: 'far-corners', parts: ['bench', 'seat'], ring: 'core', facing: 'open', gap: 0 },
      { place: 'open-corners', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 0 },
      { place: 'sides', parts: ['planter', 'topiary'], ring: 'frame', gap: 0 },
    ],
  },
  harvest: {
    summary: 'a farm piece with farm pieces or crates either side, lamps at the far corners and crates or farm pieces at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['farm'], ring: 'core' },
      { place: 'sides', parts: ['farm', 'crate'], ring: 'core', gap: 1 },
      { place: 'far-corners', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 1 },
      { place: 'open-corners', parts: ['crate', 'farm'], ring: 'frame', gap: 1 },
    ],
  },
  campfire: {
    summary: 'a fire with a seat or bench either side and a bench behind, all facing it, crates or camp packs at the far corners and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['hearth'], ring: 'core' },
      { place: 'sides', parts: ['seat', 'bench'], ring: 'core', facing: 'in', gap: 1 },
      { place: 'behind', parts: ['bench'], ring: 'back', facing: 'open', gap: 1 },
      { place: 'open-corners', parts: ['floor-lamp', 'street-lamp'], ring: 'light', gap: 1 },
      { place: 'far-corners', parts: ['camp-piece', 'crate'], ring: 'marker', gap: 0 },
    ],
  },
  swing: {
    summary: 'a swing facing out with planters or topiary either side, topiary behind it and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['swing'], ring: 'core' },
      { place: 'sides', parts: ['planter', 'topiary'], ring: 'core', gap: 0 },
      { place: 'behind', parts: ['topiary', 'planter'], ring: 'back', gap: 0 },
      { place: 'open-corners', parts: ['floor-lamp'], ring: 'light', gap: 1 },
    ],
  },
  study: {
    summary: 'a desk with a seat in front facing it, a lamp or ornament on the desk, shelves either side and lamps at the far corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['desk'], ring: 'core' },
      { place: 'ahead', parts: ['seat'], ring: 'core', facing: 'in', gap: 0 },
      { place: 'on-tables', parts: ['table-lamp', 'ornament'], ring: 'riders' },
      { place: 'sides', parts: ['shelf', 'side-cabinet'], ring: 'back', facing: 'open', gap: 0 },
      { place: 'far-corners', parts: ['floor-lamp'], ring: 'light', gap: 0 },
    ],
  },
  market: {
    summary: 'a stall or counter facing out with stalls or crates either side, a parasol behind, signs outside them and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['stall', 'counter'], ring: 'core' },
      { place: 'sides', parts: ['stall', 'crate'], ring: 'core', gap: 0 },
      { place: 'behind', parts: ['parasol'], ring: 'canopy', gap: 0 },
      { place: 'open-corners', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 1 },
      { place: 'sides', parts: ['sign'], ring: 'marker', facing: 'open', gap: 1 },
    ],
  },
  play: {
    summary: 'a play piece between two more in a row, a bench behind facing it, topiary at the far corners and plush toys or ornaments at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['play'], ring: 'core' },
      { place: 'sides', parts: ['play'], ring: 'core', gap: 1 },
      { place: 'behind', parts: ['bench'], ring: 'back', facing: 'open', gap: 1 },
      { place: 'far-corners', parts: ['topiary', 'planter'], ring: 'frame', gap: 0 },
      { place: 'open-corners', parts: ['plush', 'ornament'], ring: 'marker', gap: 1 },
    ],
  },
  'tea-pavilion': {
    summary: 'a tea table with a seat either side facing it and a pot on it, a pavilion behind and topiary at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['low-table'], ring: 'core' },
      { place: 'sides', parts: ['seat'], ring: 'core', facing: 'in', gap: 0 },
      { place: 'on-tables', parts: ['tabletop'], ring: 'riders' },
      { place: 'behind', parts: ['pavilion'], ring: 'canopy', facing: 'open', gap: 0 },
      { place: 'open-corners', parts: ['topiary', 'planter'], ring: 'frame', gap: 0 },
    ],
  },
  'sun-deck': {
    summary: 'a parasol with a lounger either side facing out, a low table with a drink outside each and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['parasol'], ring: 'core' },
      { place: 'sides', parts: ['lounger'], ring: 'core', facing: 'open', gap: 0 },
      { place: 'sides', parts: ['low-table'], ring: 'core', gap: 0 },
      { place: 'on-tables', parts: ['tabletop'], ring: 'riders' },
      { place: 'open-corners', parts: ['floor-lamp'], ring: 'light', gap: 1 },
    ],
  },
  arbour: {
    summary: 'an arch or arbour with topiary either side and planters outside them, a bench behind facing out through it and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['arch'], ring: 'core' },
      { place: 'sides', parts: ['topiary', 'planter'], ring: 'core', gap: 0 },
      { place: 'behind', parts: ['bench'], ring: 'back', facing: 'open', gap: 1 },
      { place: 'sides', parts: ['planter'], ring: 'frame', gap: 0 },
      { place: 'open-corners', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 1 },
    ],
  },
  workshop: {
    summary: 'a workbench facing out with crates either side, a shelf or counter behind and lamps at the open corners',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['workbench'], ring: 'core' },
      { place: 'sides', parts: ['crate'], ring: 'core', gap: 0 },
      { place: 'behind', parts: ['shelf', 'counter'], ring: 'back', facing: 'open', gap: 1 },
      { place: 'open-corners', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 1 },
    ],
  },
  'flower-row': {
    summary: 'a row of planters with topiary at its ends, a bench behind facing out over it and lamps outside the ends',
    symmetry: 'mirror',
    steps: [
      { place: 'focal', parts: ['planter'], ring: 'core' },
      { place: 'sides', parts: ['planter'], ring: 'core', gap: 0 },
      { place: 'sides', parts: ['topiary', 'planter'], ring: 'core', gap: 0 },
      { place: 'behind', parts: ['bench'], ring: 'back', facing: 'open', gap: 1 },
      { place: 'sides', parts: ['street-lamp', 'floor-lamp'], ring: 'light', gap: 0 },
    ],
  },
} as const satisfies Record<string, SetRecipe>;

export type SetKind = keyof typeof SET_RECIPES;

/** How a place repeats one kind of set: the most sets it lays across its open side and deep behind
 *  it, all alike and opening the same way, with `gap` cells of walk between neighbours. */
interface PlaceLayout {
  readonly across: number;
  readonly deep: number;
  readonly gap: number;
}

/** The place each kind of set makes when it is repeated: four tables of a terrace, a row of picnic
 *  rugs, a pair of lounges, a line of seats along a view, a row of stalls, a reading room of desks.
 *  A kind not listed is laid alone. */
export const PLACE_LAYOUTS: Readonly<Partial<Record<SetKind, PlaceLayout>>> = {
  dining: { across: 2, deep: 2, gap: 1 },
  lounge: { across: 2, deep: 1, gap: 1 },
  picnic: { across: 3, deep: 1, gap: 1 },
  overlook: { across: 3, deep: 1, gap: 1 },
  harvest: { across: 3, deep: 1, gap: 1 },
  campfire: { across: 2, deep: 2, gap: 1 },
  swing: { across: 3, deep: 2, gap: 1 },
  study: { across: 2, deep: 2, gap: 1 },
  market: { across: 3, deep: 2, gap: 1 },
  play: { across: 2, deep: 2, gap: 1 },
  'tea-pavilion': { across: 2, deep: 2, gap: 1 },
  'sun-deck': { across: 3, deep: 2, gap: 1 },
  arbour: { across: 3, deep: 2, gap: 1 },
  workshop: { across: 3, deep: 2, gap: 1 },
  'flower-row': { across: 2, deep: 2, gap: 1 },
};

/** Every kind of set, in recipe order. */
export const SET_KINDS = Object.keys(SET_RECIPES) as SetKind[];

/** Whether a `kind` set is mirrored about its axis alone or about both axes. */
export const setSymmetry = (kind: SetKind): SetRecipe['symmetry'] => SET_RECIPES[kind].symmetry;

/** What a `kind` set is, in one line. */
export const setSummary = (kind: SetKind): string => SET_RECIPES[kind].summary;
