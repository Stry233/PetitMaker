/**
 * The icons a cold visit's loading screen fetches and the warm schedule decodes: every icon except
 * those only items generators never place carry. Generated maps and the built-in maps hold only items
 * generators place, and the examples only those and the small trading rack, so the first screens show
 * these. Every other picture loads only when something first shows it or a shelf scrolls near it (a
 * lazy card's `IconImage`), and the map's sprite as its texture lands: most visits never show one, and
 * the site pays for every byte it serves.
 */
import { allIconUrls, iconArt } from '../../../assets/icon-urls';
import { generatorPlaces } from '../../../core/model/catalog/traits';
import { getKnownItems, itemRole } from '../../../state/catalog/catalog';

export function bootIconUrls(): string[] {
  const placed = new Set<string>();
  const handPlaced = new Set<string>();
  for (const item of getKnownItems()) {
    if (item.icon) (generatorPlaces(itemRole(item)) ? placed : handPlaced).add(item.icon);
  }
  // A picture loads early when any icon the first screens show draws from it, as an atlas may hold both kinds.
  const pictureOf = (name: string): string | undefined => iconArt(name)?.url;
  const early = new Set([...placed].map(pictureOf));
  const later = new Set([...handPlaced].map(pictureOf).filter((url) => !early.has(url)));
  return allIconUrls().filter((url) => !later.has(url));
}
