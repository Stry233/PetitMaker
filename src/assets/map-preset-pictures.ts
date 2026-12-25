/*
 * A preset map's small picture (`<id>.jpg` under src/assets/maps/presets/), drawn by the app from the
 * preset's own file and resolved by basename through a Vite glob, as icon-urls.ts resolves icons.
 */
import { byBasename } from './by-basename';

const PICTURES = byBasename(import.meta.glob('./maps/presets/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>, '.jpg');

/** The address of preset `id`'s small picture, or null until it is drawn. */
export function presetPictureUrl(id: string): string | null {
  return PICTURES.get(id) ?? null;
}
