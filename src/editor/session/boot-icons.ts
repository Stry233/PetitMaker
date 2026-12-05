/**
 * The icons a cold visit's loading screen fetches and the warm schedule decodes: every icon except
 * those only items generators never place carry. Generated maps and the built-in maps hold only items
 * generators place, and the examples only those and the small trading rack, so the first screens show
 * these; a decoration's picture loads when something first shows it, the shelf's cards lazily and the
 * map's sprite as its texture lands.
 */
import { allIconUrls, iconArt } from '../../assets/icon-urls';
import { generatorPlaces } from '../../core/model/traits';
import { getKnownItems, itemRole } from '../../state/catalog';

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

/** The icon pictures the first screens leave out (decorations' only), which the warm schedule fetches
 *  after the first screens' so the shelf never waits on a picture. */
export function laterIconUrls(): string[] {
  const early = new Set(bootIconUrls());
  return allIconUrls().filter((url) => !early.has(url) && !url.startsWith('data:'));
}
