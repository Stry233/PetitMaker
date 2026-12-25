/*
 * A preset map's file, found by basename through a Vite glob over src/assets/maps/presets/: the map as
 * the code a map link carries (`<id>.txt`), a few kilobytes of text that every build carries inside
 * this module, so that opening a preset fetches nothing and works with no connection. The module is
 * imported only when a preset is opened. The files are written by the app from each preset's source
 * map and never edited by hand.
 */
import { byBasename } from './by-basename';

const CODES = byBasename(import.meta.glob('./maps/presets/*.txt', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>, '.txt');

/** Preset `id`'s map as a map link's code, or null where no file carries the id. */
export function presetMapCode(id: string): string | null {
  return CODES.get(id)?.trim() ?? null;
}
