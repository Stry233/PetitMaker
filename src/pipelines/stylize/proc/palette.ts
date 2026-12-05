/** A procedural pack's palette: value first, with the rules each colour is chosen to clear. */

export interface PackPalette {
  /** The substrate the picture sits on. */
  paper: string;
  /** Ground values, lightest first. A pack may declare as few as two. */
  ground: readonly string[];
  /** Open water and its deeper form. */
  water: string;
  waterDeep: string;
  /** The path surface, and the shade under its kerb. */
  road: string;
  roadShade: string;
  /** How the pack draws a path.
   *
   *  `filled` paints the surface, so the surface itself must clear the ground it crosses.
   *  `reserved` leaves the path as bare substrate and draws its edge instead, which is how a
   *  porcelain painter or a watercolourist draws a light line — by not putting anything there. A
   *  reserved path reads by its rim, so the rule is checked against the rim colour. */
  roadTreatment?: 'filled' | 'reserved';
  /** The darkest value in the pack. Ink, shadow, outline: whatever carries the anchor. */
  dark: string;
}

