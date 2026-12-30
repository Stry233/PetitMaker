/** The layer numbers' colours: one tint a layer, and the numeral a selection wears. */

/** Each layer's tint from the lowest raised one up, pale yellow to blue, so that a step shows as a change of colour. */
export const LAYER_TINTS = ['#f4ee9a', '#ffd166', '#ffa764', '#f98a8f', '#e08acb', '#b592ea', '#8f9ff2', '#7cc4f5', '#b8efff'] as const;

/** How much of the ground's own colour a tint covers. */
export const TINT_ALPHA = 0.78;

/** The layer numeral on a selected object in 2D: bold over a 3px outline, `inset` px inside the cell's corner. */
export const NUMERAL_LOOK = { fontWeight: 'bold', strokeThickness: 3, inset: 3 } as const;
