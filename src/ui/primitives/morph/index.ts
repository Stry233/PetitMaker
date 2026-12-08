/**
 * One re-arrangement drawn as a move (FLIP): the pieces marked through `useMorph` are measured before
 * the commit that re-arranges them (`measureMorph`), and once the new arrangement is laid out each is
 * drawn from the box it stood in to the one it stands in now on Web Animations (`playMorph`). The
 * animations draw a transform that runs out to none (added to one a piece wears, or alone, which the
 * compositor runs through a busy main thread), and a piece a later commit moves while they run is drawn
 * on to its new box, so every piece ends exactly where the layout puts it; a piece found only after
 * fades in, one found only before fades out where it stood, and one veiled (`visibility: hidden`) in
 * one arrangement fades as it travels. Every move and fade of a pass runs on its motion's one curve and
 * duration: what only one arrangement has fades where it stands, out over the first share of the
 * travel and in after a later share (`design/motion:fadeShares`); a piece that rides another
 * (`MORPH_RIDE_ATTR`) travels only with that one's box and crosses over between its two places; and
 * a scoped morph that lifts (`morphScope`) draws its travelling pieces as copies in a layer over every
 * clip around them, the pieces themselves showing again as the pass lands.
 * Content inside a piece that only one arrangement shows (`useMorphPresence`) fades the same way
 * within its piece. The page's morph (`measureMorph`, `playMorph`) carries the chrome's pieces; `morphScope` runs the
 * same morph inside one element apart from it, for a re-arrangement inside a piece.
 */
export { measureMorph, morphFrom, watchShownBoxes } from './measure';
export { morphScope, playMorph } from './play';
export { snapshot } from './snapshot';
export { onMorph, onMorphLayout, pageMorphCarrying, pageMorphing, pageUndrawn, restingRect, stopMorph, type MorphFirst, type MorphRun } from './scope';
export {
  MORPH_ANIMATION, MORPH_FACE_ATTR, MORPH_GUIDE_ATTR, MORPH_INK_ATTR, MORPH_OVER_ATTR, MORPH_PIECE_ATTR, MORPH_SHAPE_ATTR, MORPH_STAND_IN_ATTR, MORPHING_ATTR,
  rideAttrs, useMorph, useMorphGroup, useMorphPresence, type MorphShape, type Ride,
} from './vocabulary';
