/** How the assistant reads the catalogue as text: the system prompt's CATALOG and get_catalog_item's
 *  listings write items the same way, so an id read in one is found in the other. */
import type { CatalogItem, PlacementTrait } from '../../../core/model/types';

type TraitType = PlacementTrait['type'];

/** How CATALOG writes the fields of a trait that has any: `form` names them as TRAITS lists the
 *  trait, `of` writes one item's values. */
export const TRAIT_FIELDS: { [K in TraitType]?: { form: string; of(t: Extract<PlacementTrait, { type: K }>): string } } = {
  waterSpan: { form: 'min-max', of: (t) => `${t.min}-${t.max}` },
  heightDrop: { form: 'layers', of: (t) => `${t.layers}` },
  exclusionRadius: { form: 'radius [from roles]', of: (t) => (t.from ? `${t.radius} from ${t.from.join('/')}` : `${t.radius}`) },
  groundZones: {
    form: 'grass/sand/across',
    of: (t) => [t.onGrass && 'grass', t.onSand && 'sand', t.acrossBoundary && 'across'].filter(Boolean).join('/'),
  },
};

function traitStr(t: PlacementTrait): string {
  const fields = TRAIT_FIELDS[t.type] as { of(t: PlacementTrait): string } | undefined;
  return fields ? `${t.type} ${fields.of(t)}` : t.type;
}

/** What items of one kind share: footprint, traits, cap, whether they turn and, for a plant's young
 *  stage, that stage, so a sapling is never listed among the grown plants. */
function itemKind(i: CatalogItem): string {
  const traits = i.traits.map(traitStr).join('+') || 'none';
  const max = i.maxCount !== undefined ? ` max=${i.maxCount}` : '';
  const stage = i.plant?.stage ? `, ${i.plant.stage}` : '';
  return `${i.width}x${i.height}, ${traits}${max}${i.rotatable ? ' rotatable' : ''}${stage}`;
}

/** An item's English name where it says more than its id ("Deep Blue Flight Route Print" for
 *  print-flight-blue-route), else nothing: most ids already read as their names. */
function nameBeyondId(i: CatalogItem): string {
  const idWords = new Set(i.id.toLowerCase().split('-'));
  const extra = i.name.en.toLowerCase().split(/[^a-z]+/).filter((w) => w && !idWords.has(w));
  return extra.length > 0 ? ` "${i.name.en}"` : '';
}

const entry = (i: CatalogItem): string => `${i.id}=${i.loadUnknown ? '?' : Math.round(i.loadValue)}${nameBeyondId(i)}`;

function byKind(items: readonly CatalogItem[]): Map<string, CatalogItem[]> {
  const kinds = new Map<string, CatalogItem[]>();
  for (const i of items) {
    const list = kinds.get(itemKind(i)) ?? [];
    list.push(i);
    kinds.set(itemKind(i), list);
  }
  return kinds;
}

/** Items grouped by kind, one line per kind, each id with its load: most of a category shares one
 *  kind, so the kind is said once instead of once per item. */
export function categoryLines(items: readonly CatalogItem[]): string {
  return [...byKind(items)].map(([kind, list]) => `  (${kind}): ${list.map(entry).join(' ')}`).join('\n');
}

/** A category with more items than this is written in CATALOG as a digest and listed in full by
 *  get_catalog_item, since every request carries the prompt and most jobs place few of them. */
export const CATALOG_DIGEST_OVER = 60;
const DIGEST_EXAMPLES = 2;

/** A large category's kinds with their counts and a few ids each. */
export function categoryDigest(items: readonly CatalogItem[]): string {
  return [...byKind(items)].map(([kind, list]) => {
    const more = list.length > DIGEST_EXAMPLES ? ` and ${list.length - DIGEST_EXAMPLES} more` : '';
    return `  (${kind}): ${list.slice(0, DIGEST_EXAMPLES).map(entry).join(' ')}${more}`;
  }).join('\n');
}
