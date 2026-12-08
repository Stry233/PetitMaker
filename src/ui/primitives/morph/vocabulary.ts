/** The marks a morph reads: the attributes its pieces, guides and content wear, and the hooks that put them on. */
import { useIsPresent } from 'framer-motion';
import { useUiPreview } from '../../design/preview';

/** The attribute naming a piece; a piece inside another piece moves with it and is not one itself. */
export const MORPH_ATTR = 'data-morph';
/** The `id` every animation of a morph carries. */
export const MORPH_ANIMATION = 'shape-morph';
/** On the root from the first measure to the second, so no CSS transition inside a piece starts on
 *  the re-arrangement and the second measure reads where each piece settles (`animations.css`). */
export const MORPHING_ATTR = 'data-morphing';

/** On a lifted copy that the scrollers around its piece cut or fade at either end of its travel
 *  (`animations.css`, `cutTravel`). */
export const MORPH_CUT_ATTR = 'data-morph-cut';

/** On what a morph stands back in to fade out where it stood: inert, and no surface of the page. */
export const MORPH_STAND_IN_ATTR = 'data-morph-stand-in';

/** On a layer a running pass stands on its old rung, which `--morph-z` names (`animations.css`): the
 *  inline z-index React owns is never written, so it shows again as the attribute goes. */
export const MORPH_RAISED_ATTR = 'data-morph-raised';
export const MORPH_Z_VAR = '--morph-z';

/** Whether `el` is a stand-in, so neither a piece's content nor its layout. */
export const isStandIn = (el: Element) => el.hasAttribute(MORPH_STAND_IN_ATTR);

/** The attribute naming a piece of a scoped morph (`morphScope`), which the page's morph never reads. */
export const MORPH_PIECE_ATTR = 'data-morph-piece';

/** On a container of pieces that draws nothing of its own (a rail group): its own transitions hold
 *  still between the measures as a piece's do, so the morph alone carries its pieces. */
const MORPH_GROUP_ATTR = 'data-morph-group';

/** What a container of pieces wears (`MORPH_GROUP_ATTR`); a pictured subtree marks nothing. */
export function useMorphGroup(): { [MORPH_GROUP_ATTR]?: '' } {
  return useUiPreview() ? {} : { [MORPH_GROUP_ATTR]: '' };
}

/** How a piece is drawn from its old box into its new one (`MORPH_SHAPE_ATTR`). By default it keeps its
 *  proportions, scaled by the ratio of the two areas about its centre. `fill` takes each box exactly,
 *  for a plate with nothing in it to stretch. `span-start` and `span-centre` are for a piece whose
 *  width the window decides rather than its content: it scales by the ratio of its heights, its
 *  content keeping to its leading edge or its centre. `fit` is for a piece whose content re-flows
 *  inside a box it must not pass: it scales evenly by the lesser of the two ratios about its old box's
 *  centre, so it starts within that box. `card` is for a card whose content re-flows: its
 *  outline takes each box exactly as `fill` does, while its content scales evenly from the zoom it
 *  stood at to the one it stands at, from the card's top left corner, cut by the card's outline. */
export type MorphShape = 'fill' | 'span-start' | 'span-centre' | 'fit' | 'card';

/** The attribute carrying a piece's `MorphShape`; absent, it keeps its proportions. */
export const MORPH_SHAPE_ATTR = 'data-morph-shape';

/** On a piece whose content re-flows between arrangements: its old content fades out where it stood,
 *  carried with the piece, as the new fades in, so no part of it is seen to jump. A piece of any shape
 *  but `fill` and the default re-flows without saying so. */
const MORPH_REFLOW_ATTR = 'data-morph-reflow';

/** On a piece that never travels a path of its own: it rides the piece or guide (`MORPH_GUIDE_ATTR`)
 *  its value names, carried only by that box's movement, and where its place beside that box differs
 *  between the arrangements it crosses over, its old self fading out and its new self in as for a
 *  piece only one arrangement has. A piece of a row rides the piece it stands beside; a piece pinned
 *  to a surface's corner rides that surface. With nothing to ride in both arrangements it fades where
 *  it stands. */
export const MORPH_RIDE_ATTR = 'data-morph-ride';
/** The edges of the box a riding piece holds to, space separated; on an axis it names none it keeps
 *  its share of that box. */
export const MORPH_RIDE_AT_ATTR = 'data-morph-ride-at';
/** On the picture inside a piece that, in another arrangement, is that picture alone (a card and a
 *  details row's picture): in a lifting scope, travelling between a piece with a face and one without,
 *  the picture travels between the face's own box and the other's, and the piece that has the face
 *  travels around it, standing about the picture as it did on every frame, while all of it but the
 *  face fades, out early as it leaves and in late as it arrives. */
export const MORPH_FACE_ATTR = 'data-morph-face';

/** On a piece that, travelling in a lifting scope, crosses the paths of others and must read whole
 *  all the way (a word moving between a row of names and a list beside cards): its copy is drawn over
 *  every other travelling copy. */
export const MORPH_OVER_ATTR = 'data-morph-over';

/** On a word that, travelling in a lifting scope, is inked otherwise in each arrangement (stroked on
 *  the map, plain on a plate): its colour and stroke run from the ink it stood in to the one it stands
 *  in. Its value, where it has one, names the plate piece it stands on in one arrangement and off in
 *  the other: the word is drawn in that arrangement's ink only where the plate stands under it on
 *  each frame, and in the other's everywhere else. */
export const MORPH_INK_ATTR = 'data-morph-ink';

/** On an element a morph measures, by its id, only as a box pieces ride: its owner draws its change
 *  on the motion's curve and duration (the Blueprint band gliding its own edges). */
export const MORPH_GUIDE_ATTR = 'data-morph-guide';

export type RideEdge = 'left' | 'right' | 'top' | 'bottom';
/** What a riding piece rides: the id of a piece or guide, and the edges of its box it holds to. */
export interface Ride { on: string; at?: readonly RideEdge[] }

/** What a riding piece wears beside its id. */
export function rideAttrs(ride: Ride | undefined): Record<string, string> {
  if (!ride) return {};
  return { [MORPH_RIDE_ATTR]: ride.on, ...(ride.at?.length ? { [MORPH_RIDE_AT_ATTR]: ride.at.join(' ') } : {}) };
}

/** What a piece's root wears: its id, unique on the page, its `shape` where it has one, whether its
 *  content `reflows` where its shape does not say so, and what it `ride`s. A pictured subtree marks
 *  nothing, and nor does a piece on its way out of an `AnimatePresence`: it leaves on its own exit
 *  where it stands, and its id is free for what arrives. */
export function useMorph(id: string, shape?: MorphShape, { reflows = false, ride }: { reflows?: boolean; ride?: Ride } = {}): {
  [MORPH_ATTR]?: string; [MORPH_SHAPE_ATTR]?: MorphShape; [MORPH_REFLOW_ATTR]?: '';
} {
  const present = useIsPresent();
  if (useUiPreview() || !present) return {};
  return { [MORPH_ATTR]: id, ...(shape ? { [MORPH_SHAPE_ATTR]: shape } : {}), ...(reflows ? { [MORPH_REFLOW_ATTR]: '' } : {}), ...rideAttrs(ride) };
}

/** Whether a piece's content re-flows between arrangements (`MORPH_REFLOW_ATTR`). */
export function reflows(el: Element): boolean {
  const shape = el.getAttribute(MORPH_SHAPE_ATTR);
  return el.hasAttribute(MORPH_REFLOW_ATTR) || (shape !== null && shape !== 'fill');
}

/** The attribute naming content inside a piece that one arrangement shows and the other does not, by
 *  an id unique on the page; the page's morph fades it in or out within its piece. */
export const MORPH_PRESENCE_ATTR = 'data-morph-presence';

/** What content only one arrangement shows wears, by an id naming what it shows: an element that keeps
 *  its id stays, one whose id changes leaves under the old id and arrives under the new. Shown means
 *  drawn and not wholly cut off by a scroller or clip around it. A pictured subtree marks nothing. */
export function useMorphPresence(id: string): { [MORPH_PRESENCE_ATTR]?: string } {
  return useUiPreview() ? {} : { [MORPH_PRESENCE_ATTR]: id };
}

/** What marks an element as itself on the page or to the morph, which a copy of it never wears. */
export const OWN_ATTRS = [
  'id', 'data-testid', MORPH_ATTR, MORPH_PIECE_ATTR, MORPH_PRESENCE_ATTR, MORPH_SHAPE_ATTR, MORPH_REFLOW_ATTR, MORPH_GROUP_ATTR, MORPH_RAISED_ATTR,
  MORPH_RIDE_ATTR, MORPH_RIDE_AT_ATTR, MORPH_GUIDE_ATTR, MORPH_OVER_ATTR, MORPH_INK_ATTR,
];
export const OWN_MARKED = OWN_ATTRS.map((attr) => `[${attr}]`).join(',');
