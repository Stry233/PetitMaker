/**
 * What the pieces of a wide shelf that unfolds into its explorer wear, so the unfolding carries each
 * from one arrangement to the other (`primitives/morph:morphScope`): the Blueprint strip and the
 * object shelf alike (`UnfoldingShelf.tsx`).
 */
import { createContext, useContext } from 'react';
import { MORPH_GUIDE_ATTR, MORPH_INK_ATTR, MORPH_OVER_ATTR, MORPH_PIECE_ATTR, MORPH_SHAPE_ATTR, rideAttrs, type MorphShape, type Ride } from '../../../primitives/morph';
import { useUiPreview } from '../../../design/preview';

/** What a piece wears, by its id, the shape it travels in where it has one, and what it rides where it
 *  travels with another (`usePieces`). */
export type Pieces = (id: string, shape?: MorphShape, ride?: Ride) => Record<string, string>;

/** Whether the pieces below stand mounted out of sight (`UnfoldingShelf.tsx:ExplorerKept`): they wear
 *  no id then, so a morph measures the shown strip's pieces of the same ids, not these. */
export const PiecesKept = createContext(false);

/** What a piece of the strip or the explorer wears, by an id both arrangements give it, the shape it
 *  travels in where it has one, and what it rides; a pictured subtree marks nothing. */
export function usePieces(): Pieces {
  const preview = useUiPreview();
  const kept = useContext(PiecesKept);
  const off = preview || kept;
  return (id, shape, ride): Record<string, string> => (off ? {} : {
    [MORPH_PIECE_ATTR]: id, ...(shape ? { [MORPH_SHAPE_ATTR]: shape } : {}), ...rideAttrs(ride),
  });
}

/** The band the wide strip and explorer stand on, as the box the unfold square rides; its owner glides
 *  its edges itself (`UnfoldingShelf.tsx`). */
const BAND_GUIDE = 'band';

/** What the band wears as the box pieces ride; a pictured subtree marks nothing. */
export function useBandGuide(): Record<string, string> {
  return useUiPreview() ? {} : { [MORPH_GUIDE_ATTR]: BAND_GUIDE };
}

/** The unfold square, and the fold button or delete target standing in its place: pinned to the band's
 *  top right corner, it moves only as that corner does. */
export const SQUARE_RIDE: Ride = { on: BAND_GUIDE, at: ['top', 'right'] };

/** The piece the controls standing beside the search on an explorer's head ride. */
export const SEARCH_RIDE: Ride = { on: 'search' };

/** What a tab's name `name` and, while it is chosen, its mark `mark` wear as pieces of the unfolding,
 *  the name in its list entry and the mark as the chosen entry's plate: the name travels on its own
 *  between its tab and its entry, scaling between the two sizes, over the cards whose paths it crosses,
 *  its stroke on the map fading as it goes; on the chosen one it takes the plate's ink only where the
 *  plate stands under it, so the mark growing into the plate inks the word as it covers it. The entry's
 *  glyph, which only the list shows, rides the name, held to its left edge, fading as it goes; its count
 *  fades where it stands. A name its row or list scrolls out of sight arrives and leaves at its place
 *  in the other, since a lifted morph never carries a piece its scroller cuts off (`primitives/morph`). */
export function namePieces(piece: Pieces, name: string, mark: string, chosen: boolean): {
  labelPiece: Record<string, string>; markPiece?: Record<string, string>; glyphPiece: Record<string, string>; countPiece: Record<string, string>;
} {
  const label = piece(name);
  const countPiece = piece(`${name}:count`);
  if (Object.keys(label).length === 0) return { labelPiece: label, glyphPiece: {}, countPiece };
  return {
    labelPiece: { ...label, [MORPH_OVER_ATTR]: '', [MORPH_INK_ATTR]: chosen ? mark : '' },
    ...(chosen ? { markPiece: { ...piece(mark, 'fill'), [MORPH_OVER_ATTR]: '' } } : {}),
    glyphPiece: { ...piece(`${name}:glyph`, undefined, { on: name, at: ['left'] }), [MORPH_OVER_ATTR]: '' },
    countPiece,
  };
}
