/* What a build-menu item is for in a furniture set: its part, and the series of the game's it belongs
 * to. Which parts have a front and the series themselves are game data (`config/catalog/furnishing.ts`). */

/** A kind of piece a set asks for rather than an item: a chair, a planter, a street lamp. */
export type FurnishingPart =
  | 'seat' | 'bench' | 'bed' | 'lounger' | 'swing' | 'table' | 'low-table' | 'desk' | 'shelf' | 'counter'
  | 'floor-lamp' | 'street-lamp' | 'tabletop' | 'table-lamp' | 'rug' | 'planter' | 'topiary' | 'fence' | 'screen'
  | 'fountain' | 'pavilion' | 'hearth' | 'tent' | 'statue' | 'rockery' | 'parasol' | 'arch' | 'sign'
  | 'street-fixture' | 'bin' | 'appliance' | 'farm' | 'stall' | 'side-cabinet' | 'crate' | 'workbench'
  | 'camp-piece' | 'ornament' | 'play' | 'plush' | 'on-water';

/** An item's part and, where it belongs to one, its series' id. */
export interface FurnishingFacts {
  part: FurnishingPart;
  series?: string;
}
