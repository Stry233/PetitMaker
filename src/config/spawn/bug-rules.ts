/*
 * Where bugs spawn: on a planted tree, shrub, flower or crop, and over open ground.
 */

export const SHRUB_WORD = '灌木';
/** The only paths bugs still spawn over. */
export const BUG_PATHS: readonly string[] = ['path-rustic-dirt', 'path-tilled-soil'];
/** Grass that grows wild hinders no bug. */
export const WILD_GRASS = 'decoration-wildgrass';
/** Bugs alive at once, by the layers they spawn on. */
export const BUG_CAPS = { low: 12, high: 7 } as const;
/** Planets whose shrubs hold no bugs. */
export const NO_SHRUB_BUGS: readonly string[] = ['tafa'];

/** The map tint of each bug spot. */
export const BUG_TINT = {
  trees: '#6D3B1F',
  shrubs: '#D6336C',
  flowers: '#FFD23F',
  crops: '#1FA2FF',
  open: '#FF9F43',
} as const;
