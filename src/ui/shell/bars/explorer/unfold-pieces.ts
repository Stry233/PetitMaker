/**
 * What the pieces of a wide shelf that unfolds into its explorer wear, so the unfolding carries each
 * from one arrangement to the other (`primitives/morph.ts:morphScope`): the Blueprint strip and the
 * object shelf alike (`UnfoldingShelf.tsx`).
 */
import { createContext, useContext } from 'react';
import { MORPH_GUIDE_ATTR, MORPH_PIECE_ATTR, MORPH_SHAPE_ATTR, rideAttrs, type MorphShape, type Ride } from '../../../primitives/morph';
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
