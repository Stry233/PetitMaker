/** What a build reads from an Excel Terrain workbook, in the one form the frozen workbooks record
 *  (`fixtures/terrain-sheets/`) and the current reader is held to. It names no module of the app, so
 *  a release's own reader and the current one are read through the same lines. */

interface ReadSheet {
  planet: string; x: number; y: number; columns: number; rows: number;
  squares: readonly ({ water: boolean; layer: number } | null | undefined)[];
  notes: { title?: string; description?: string };
}
interface OpenedMap {
  template: { id: string };
  cells: readonly (readonly { terrain: { type: number; elevation: number } | null }[])[];
  notes?: { title?: string; description?: string };
}

export interface TerrainSheetReading {
  /** The sheet's facts, each square a token: its layer, `~` before a water square's, `_` for a blank
   *  square and `?` for one that reads as neither land nor water. */
  sheet: { planet: string; x: number; y: number; columns: number; rows: number; notes: ReadSheet['notes']; squares: string[] };
  /** The map the sheet opens as, row by row: `.` the ground as the planet has it, `m` a mountain and
   *  `w` water, each with its height. */
  map: { planet: string; notes: OpenedMap['notes'] | null; terrain: string[] };
}

/** The reading of `sheet` and of `map`, the map it opened as; `water` is the build's water terrain type. */
export function terrainSheetReading(sheet: ReadSheet, map: OpenedMap, water: number): TerrainSheetReading {
  const square = (s: ReadSheet['squares'][number]): string => (s === undefined ? '?' : s === null ? '_' : `${s.water ? '~' : ''}${s.layer}`);
  return {
    sheet: {
      planet: sheet.planet, x: sheet.x, y: sheet.y, columns: sheet.columns, rows: sheet.rows, notes: sheet.notes,
      squares: Array.from({ length: sheet.rows }, (_, y) => sheet.squares.slice(y * sheet.columns, (y + 1) * sheet.columns).map(square).join(' ')),
    },
    map: {
      planet: map.template.id, notes: map.notes ?? null,
      terrain: map.cells.map((row) => row.map(({ terrain }) => (terrain ? `${terrain.type === water ? 'w' : 'm'}${terrain.elevation}` : '.')).join(' ')),
    },
  };
}
