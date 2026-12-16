/**
 * A job's shortlist: the materials drawn anew for each job, by the part each plays in a place. The
 * catalogue reads in one order for every job, and a builder that reads it takes its first lines, so
 * every place came out in the same few materials; the draw gives each job its own to start from.
 */
import { hasTrait, joinsSameItem } from '../../../core/model/catalog/traits';
import { getPlaceableByRole, getPlaceableWhere, getPavingMaterials } from '../../../state/catalog/catalog';

export interface JobShortlist {
  /** The floor and main route, a curb of the closest colour, an accent a step further off and a trim for small marks. */
  paving: string[];
  /** A second set of the same four parts about a main paving far in colour from the first, its own further
   *  accents after them, offered beside it until the job takes one: the order's mood is the builder's to read, and one draw cannot suit every mood. */
  other?: string[];
  /** A paving plants grow on, for beds and planted frames; absent where the catalogue has none. */
  bed?: string;
  /** A fence that joins its own kind, for the edge of ground that is someone's own. */
  edge?: string;
  /** A second fence of another kind, for a line along water, along a drop or behind a platform. */
  rail?: string;
  /** Further accents for the floors of a job wider than one place, so its floors are not all marked in one paving. */
  accents?: string[];
  trees: string[];
  flowers: string[];
}

/** The cells one further kind is drawn for, past a place's own draw, and the most kinds a job is given: a job
 *  that covers more ground holds more kinds, so no one kind has to fill it. */
const KINDS = {
  trees: { least: 2, most: 6, cells: 1500 },
  flowers: { least: 3, most: 12, cells: 600 },
  accents: { least: 0, most: 3, cells: 2500 },
} as const;

/** How many kinds of one sort a job over `cells` cells is given. */
function kindsFor(sort: keyof typeof KINDS, cells: number): number {
  const k = KINDS[sort];
  return Math.min(k.most, k.least + Math.floor(Math.max(0, cells) / k.cells));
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
  const floors = getPavingMaterials().filter((i) => !hasTrait(i, 'plantable'));
  return [...floors].sort((a, b) => grey(a.color) - grey(b.color))[0]?.id;
}

/** The draw for a job over `cells` cells of ground; a job that names no area draws a place's kinds. */
export function drawShortlist(random: () => number = Math.random, cells = 0): JobShortlist {
  const roads = getPavingMaterials();
  const beds = roads.filter((i) => hasTrait(i, 'plantable'));
  const lane = carriageway();
  const walked = roads.filter((i) => !hasTrait(i, 'plantable') && i.id !== lane);
  const floors = walked.length > 0 ? walked : roads.filter((i) => !hasTrait(i, 'plantable'));
  // A floor in the colour of water reads as water once it covers ground, so the main paving is drawn from the rest.
  const dry = floors.filter((i) => !watery(i.color));
  const mains = dry.length > 0 ? dry : floors.length > 0 ? floors : roads;
  const [main] = draw(mains, 1, random);
  /** The four parts about one main paving: the main, the closest colour as its curb, an accent and a trim. */
  const about = (first: typeof main, more = 0): string[] => {
    const others = first ? floors.filter((i) => i !== first).sort((a, b) => apart(first.color, a.color) - apart(first.color, b.color)) : [];
    // An accent from the second quarter by colour distance: set apart from the floor without clashing with it.
    const from = Math.ceil(others.length / 4);
    const [accent, trim, ...rest] = draw(others.slice(from, Math.max(from + 2 + more, Math.ceil(others.length / 2))), 2 + more, random);
    return [first, others[0], accent, trim, ...rest].flatMap((i) => (i ? [i.id] : []));
  };
  const [first, curb, accent, trim, ...accents] = about(main, kindsFor('accents', cells));
  const paving = [first, curb, accent, trim].flatMap((id) => (id ? [id] : []));
  // The second main comes from the half of the floors farthest from the first in colour, so the two sets read as two moods.
  const far = main ? mains.filter((i) => i !== main).sort((a, b) => apart(main.color, b.color) - apart(main.color, a.color)) : [];
  const [rival] = draw(far.slice(0, Math.ceil(far.length / 2)), 1, random);
  const [bed] = draw(beds, 1, random);
  const [edge, rail] = draw(getPlaceableWhere((i) => joinsSameItem(i)), 2, random);
  return {
    paving,
    ...(rival ? { other: about(rival, kindsFor('accents', cells)) } : {}),
    ...(bed ? { bed: bed.id } : {}),
    ...(edge ? { edge: edge.id } : {}),
    ...(rail ? { rail: rail.id } : {}),
    ...(accents.length > 0 ? { accents } : {}),
    trees: draw(getPlaceableByRole('canopy'), kindsFor('trees', cells), random).map((i) => i.id),
    flowers: draw(getPlaceableByRole('groundcover'), kindsFor('flowers', cells), random).map((i) => i.id),
  };
}

/**
 * The draw of a helper or a district lead over `cells` cells: its lead's paving, bed and fence, so the job holds
 * together, and trees and flowers of its own, drawn from the kinds neither its lead nor an earlier helper of the
 * job holds (`taken`, which it adds its own to) while the catalogue has such, so that neighbours differ.
 */
export function drawPlanting(lead: JobShortlist, cells: number, taken: Set<string>, random: () => number = Math.random): JobShortlist {
  const own = (pool: readonly { id: string }[], count: number): string[] => {
    // Kinds no one of the job holds come first; where they run out, the rest of the draw comes from the whole catalogue.
    const fresh = draw(pool.filter((i) => !taken.has(i.id)), count, random);
    const drawn = [...fresh, ...draw(pool.filter((i) => !fresh.includes(i)), count - fresh.length, random)].map((i) => i.id);
    for (const id of drawn) taken.add(id);
    return drawn;
  };
  for (const id of [...lead.trees, ...lead.flowers]) taken.add(id);
  return { ...lead, trees: own(getPlaceableByRole('canopy'), kindsFor('trees', cells)), flowers: own(getPlaceableByRole('groundcover'), kindsFor('flowers', cells)) };
}

/** A helper's own planting as a line of its order's map context, for a helper that reads its lead's draw above it. */
export function plantingContext(s: JobShortlist): string {
  return `Planting drawn for this place, which palette holds in your scripts in place of the lead's: trees ${s.trees.join(', ')}; flowers ${s.flowers.join(', ')}.`;
}

/** One paving set as the order reads it, its main paving with its colour. */
function pavingSet(set: readonly string[]): string {
  const [main, curb, accent, trim] = set;
  const colour = main ? getPavingMaterials().find((i) => i.id === main)?.color : undefined;
  return [main ? `main paving ${main}${colour ? ` (${colour})` : ''}` : '', curb ? `curb ${curb}` : '', accent ? `accent ${accent}` : '', trim ? `trim ${trim}` : ''].filter(Boolean).join(', ');
}

/** Settles which paving set the job builds from, once: `second` takes the other set, and either way the offer closes. */
export function settlePaving(s: JobShortlist, second: boolean): boolean {
  if (!s.other) return false;
  if (second) {
    // The other set carries its own further accents after its four parts.
    const more = s.other.slice(4);
    s.paving = s.other.slice(0, 4);
    if (more.length > 0) s.accents = more; else delete s.accents;
  }
  delete s.other;
  return true;
}

/** The shortlist as a line of the order's map context. */
export function shortlistContext(s: JobShortlist): string {
  const rest = [
    s.accents?.length ? `further accents, one to a floor, ${s.accents.join(', ')}` : '',
    s.bed ? `planting paving ${s.bed}` : '', s.edge ? `fence ${s.edge}` : '', s.rail ? `rail ${s.rail}` : '',
    `trees ${s.trees.join(', ')}`, `flowers ${s.flowers.join(', ')}`,
  ].filter(Boolean);
  const paving = s.other
    ? `paving, one of two sets drawn, set 1 unless the first script calls materials(2) because the second suits the order's mood better: 1: ${pavingSet(s.paving)}; 2: ${pavingSet(s.other)}`
    : pavingSet(s.paving);
  return `Materials drawn for this job (palette in a script, which the pieces use by themselves): ${paving}; ${rest.join('; ')}. `
    + 'Build from them as given; weigh no alternatives unless the order names a material.';
}
