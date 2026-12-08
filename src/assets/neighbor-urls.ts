/* Resolves a neighbour's portrait by its id through one Vite glob over src/assets/neighbors/, whose
 * files are named `<id>-icon.png`. */
import { byBasename } from './by-basename';

const modules = import.meta.glob('./neighbors/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const PORTRAIT_URLS = byBasename(modules, '-icon.png');

export function neighborPortraitUrl(id: string): string | undefined {
  return PORTRAIT_URLS.get(id);
}
