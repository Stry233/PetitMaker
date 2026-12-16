/**
 * Retired catalog ids, and the item a file carrying one now loads as.
 *
 * Every reader of a stored object maps the id after admission's structural checks and before the
 * unknown-id guard: `io/save/admission/admission.ts` (map files, share codes, autosaves and undo history),
 * `io/blueprint/codec.ts` and `io/clipboard/payload.ts`. Each still reads the footprint the file
 * recorded under the retired id, so a replacement of another size stands where the object stood.
 *
 * The share format is untouched. An object's catalog item travels as an index into
 * `io/share/codec/catalog-order.ts`, and the content hash covers the ids the decoder produced, so the
 * retired names keep their slots there and the mapping happens after the gate, where decoded objects
 * become a GridState. Renumbering the order, or mapping inside the coded bytes, would turn every
 * code already in the wild into a hash mismatch.
 *
 * An entry is permanent: nothing rewrites a file in place, so the oldest save must still resolve.
 * A retired id never names a live item: its entry, model and icon leave the catalog with it.
 */
export const RETIRED_CATALOG_IDS: Readonly<Record<string, string>> = {
  // The four plain colour road surfaces had no in-game counterpart; each reads as the in-game path
  // surface nearest it in material and colour. Plain dirt reads as the game's own plain dirt track,
  // which arrived in the catalog after the retirement had already settled for the weedy one.
  'road-dirt': 'path-rustic-dirt',
  'road-stone': 'path-garden-stone',
  'road-brick': 'path-lattice-red-brick',
  'road-slate': 'path-urban-asphalt',
  // The first Small Trading Rack reads as the medium one, which has its footprint, load and placement;
  // the small rack the catalog holds now has an id of its own.
  'building-stall': 'other-medium-trading-rack',
};

/** What a retired id reads as now; any other id unchanged. */
export function currentCatalogId(id: string): string {
  return RETIRED_CATALOG_IDS[id] ?? id;
}
