/**
 * The offline edition's stand-in for `map-preset-pictures.ts`. It keeps one map and offers no preset,
 * so its package carries no preset's picture.
 */

export function presetPictureUrl(_id: string): string | null {
  return null;
}
