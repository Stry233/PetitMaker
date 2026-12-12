/**
 * A job's shortlist: the materials drawn anew for each job, by the part each plays in a place. The
 * catalogue reads in one order for every job, and a builder that reads it takes its first lines, so
 * every place came out in the same few materials; the draw gives each job its own to start from.
 */
import { hasTrait, joinsSameItem } from '../../../core/model/traits';
import { getPlaceableByRole, getPlaceableWhere, getRoadMaterials } from '../../../state/catalog';

export interface JobShortlist {
  /** The floor and main route, a curb of the closest colour, an accent a step further off and a trim for small marks. */
  paving: string[];
  /** A second set of the same four parts about a main paving far in colour from the first, offered beside
   *  it until the job takes one: the order's mood is the builder's to read, and one draw cannot suit every mood. */
  other?: string[];
  /** A paving plants grow on, for beds and planted frames; absent where the catalogue has none. */
  bed?: string;
  /** A fence that joins its own kind, for edges. */
  edge?: string;
  trees: string[];
  flowers: string[];
}

/** `count` of `pool`, without repeats, in drawn order. */
function draw<T>(pool: readonly T[], count: number, random: () => number): T[] {
  const left = [...pool];
  const out: T[] = [];
  while (out.length < count && left.length > 0) out.push(left.splice(Math.floor(random() * left.length), 1)[0]!);
  return out;
}

/** How far apart two `#rrggbb` colours are. */
function apart(a: string | undefined, b: string | undefined): number {
  const rgb = (hex: string = '#000000'): number[] => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const [p, q] = [rgb(a), rgb(b)];
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
}

/** Whether a `#rrggbb` colour is a blue or a blue-green, the colours water is drawn in. */
function watery(hex: string = '#000000'): boolean {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return b >= Math.max(r, g) - 8 && b - r > 40;
}

/** A road's own surface: the paving nearest to grey, which reads as a carriageway and is kept for roads. */
export function carriageway(): string | undefined {
  const grey = (hex: string = '#000000'): number => { const n = parseInt(hex.replace('#', ''), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return Math.max(...c) - Math.min(...c); };
  const floors = getRoadMaterials().filter((i) => !hasTrait(i, 'plantable'));
  return [...floors].sort((a, b) => grey(a.color) - grey(b.color))[0]?.id;
}

export function drawShortlist(random: () => number = Math.random): JobShortlist {
  const roads = getRoadMaterials();
  const beds = roads.filter((i) => hasTrait(i, 'plantable'));
  const lane = carriageway();
  const walked = roads.filter((i) => !hasTrait(i, 'plantable') && i.id !== lane);
  const floors = walked.length > 0 ? walked : roads.filter((i) => !hasTrait(i, 'plantable'));
  // A floor in the colour of water reads as water once it covers ground, so the main paving is drawn from the rest.
  const dry = floors.filter((i) => !watery(i.color));
  const mains = dry.length > 0 ? dry : floors.length > 0 ? floors : roads;
  const [main] = draw(mains, 1, random);
  /** The four parts about one main paving: the main, the closest colour as its curb, an accent and a trim. */
  const about = (first: typeof main): string[] => {
    const others = first ? floors.filter((i) => i !== first).sort((a, b) => apart(first.color, a.color) - apart(first.color, b.color)) : [];
    // An accent from the second quarter by colour distance: set apart from the floor without clashing with it.
    const from = Math.ceil(others.length / 4);
    const [accent, trim] = draw(others.slice(from, Math.max(from + 2, Math.ceil(others.length / 2))), 2, random);
    return [first, others[0], accent, trim].flatMap((i) => (i ? [i.id] : []));
  };
  const paving = about(main);
  // The second main comes from the half of the floors farthest from the first in colour, so the two sets read as two moods.
  const far = main ? mains.filter((i) => i !== main).sort((a, b) => apart(main.color, b.color) - apart(main.color, a.color)) : [];
  const [rival] = draw(far.slice(0, Math.ceil(far.length / 2)), 1, random);
  const [bed] = draw(beds, 1, random);
  const [edge] = draw(getPlaceableWhere((i) => joinsSameItem(i)), 1, random);
  return {
    paving,
    ...(rival ? { other: about(rival) } : {}),
    ...(bed ? { bed: bed.id } : {}),
    ...(edge ? { edge: edge.id } : {}),
    trees: draw(getPlaceableByRole('canopy'), 2, random).map((i) => i.id),
    flowers: draw(getPlaceableByRole('groundcover'), 3, random).map((i) => i.id),
  };
}

/** One paving set as the order reads it, its main paving with its colour. */
function pavingSet(set: readonly string[]): string {
  const [main, curb, accent, trim] = set;
  const colour = main ? getRoadMaterials().find((i) => i.id === main)?.color : undefined;
  return [main ? `main paving ${main}${colour ? ` (${colour})` : ''}` : '', curb ? `curb ${curb}` : '', accent ? `accent ${accent}` : '', trim ? `trim ${trim}` : ''].filter(Boolean).join(', ');
}

/** Settles which paving set the job builds from, once: `second` takes the other set, and either way the offer closes. */
export function settlePaving(s: JobShortlist, second: boolean): boolean {
  if (!s.other) return false;
  if (second) s.paving = s.other;
  delete s.other;
  return true;
}

/** The shortlist as a line of the order's map context. */
export function shortlistContext(s: JobShortlist): string {
  const rest = [
    s.bed ? `planting paving ${s.bed}` : '', s.edge ? `fence ${s.edge}` : '',
    `trees ${s.trees.join(', ')}`, `flowers ${s.flowers.join(', ')}`,
  ].filter(Boolean);
  const paving = s.other
    ? `paving, one of two sets drawn, set 1 unless the first script calls materials(2) because the second suits the order's mood better: 1: ${pavingSet(s.paving)}; 2: ${pavingSet(s.other)}`
    : pavingSet(s.paving);
  return `Materials drawn for this job (palette in a script, which the pieces use by themselves): ${paving}; ${rest.join('; ')}. `
    + 'Build from them as given; weigh no alternatives unless the order names a material.';
}
