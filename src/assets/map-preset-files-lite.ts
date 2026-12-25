/**
 * The offline edition's stand-in for `map-preset-files.ts`. It keeps one map and offers no preset, so
 * its package carries no preset's file.
 */

export function presetMapCode(_id: string): string | null {
  return null;
}
