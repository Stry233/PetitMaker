// The text a terrain cell takes in a save's cell list, a planet's terrain and share codes:
// `t<type>:<elevation>`, an optional corner suffix, `:P` for patch-only terrain and `:B<n>` for its
// support tier; `_` is a cell with no terrain.
import { ELEVATION_MAX } from '../game/profile';
import { rleDecode, rleEncode } from '../base/rle';
import { TerrainType, type CornerTrim, type Corners, type PlanetTerrain, type TerrainCell } from './types';

/** The token of a cell with no terrain. */
export const NO_TERRAIN_TOKEN = '_';

/** Terrain types a decoded or imported cell may carry (None, Mountain, Water). */
const VALID_TERRAIN_TYPES: readonly number[] = [TerrainType.None, TerrainType.Mountain, TerrainType.Water];

export const isValidTerrainType = (t: unknown): t is TerrainType => VALID_TERRAIN_TYPES.includes(t as number);

/** An elevation-like field (elevation / patchBase): an integer within [0, ELEVATION_MAX]. */
export const isValidElevation = (e: unknown): e is number =>
  Number.isInteger(e) && (e as number) >= 0 && (e as number) <= ELEVATION_MAX;

/** The one-character code of each corner trim in saves and share codes. The order is persisted: the
 *  share codec stores a corner as its index in this table, so a new trim goes at the end. */
export const CORNER_CODE: Readonly<Record<CornerTrim, string>> = {
  square: 'S', fan: 'F', 'tri-NW': '1', 'tri-NE': '2', 'tri-SW': '3', 'tri-SE': '4', empty: 'E',
};

const CORNER_DECODE: Record<string, CornerTrim> = {
  S: 'square', F: 'fan', T: 'tri-NW', '1': 'tri-NW', '2': 'tri-NE', '3': 'tri-SW', '4': 'tri-SE', E: 'empty',
};

/** Encodes corners as a four-character suffix, omitting the all-square default. */
export function encodeCorners(corners: Corners): string | undefined {
  const suffix = corners.map((c: CornerTrim) => CORNER_CODE[c] ?? 'S').join('');
  return suffix === 'SSSS' ? undefined : suffix;
}

/** Decodes a four-character corner suffix, treating unknown characters as square. */
export function decodeCorners(suffix: string): Corners {
  const at = (i: number): CornerTrim => CORNER_DECODE[suffix[i]!] ?? 'square';
  return [at(0), at(1), at(2), at(3)];
}

export function terrainToken(t: TerrainCell): string {
  let token = `t${t.type}:${t.elevation}`;
  if (t.corners) {
    const suffix = encodeCorners(t.corners);
    if (suffix) token += ':' + suffix;
    if (t.patchOnly) token += ':P';
  } else if (t.patchOnly) {
    token += '::P';
  }
  // Patch-only terrain stores its support tier in `:B{n}`; an absent tier falls back to elevation - 1.
  if (t.patchOnly && t.patchBase !== undefined) token += ':B' + t.patchBase;
  return token;
}

/** Parses one terrain token and rejects malformed or out-of-range values. */
export function parseTerrain(s: string): TerrainCell | null {
  const parts = s.slice(1).split(':');
  const type = Number(parts[0]) as TerrainType;
  const elevation = Number(parts[1]);
  if (!isValidTerrainType(type)) return null;
  if (!isValidElevation(elevation)) return null;
  const cell: TerrainCell = { type, elevation };
  if (parts[2] && parts[2] !== 'P') {
    cell.corners = decodeCorners(parts[2]);
  }
  if (parts.includes('P')) cell.patchOnly = true;
  const bPart = parts.find((p) => /^B\d+$/.test(p));
  if (bPart) {
    const base = Number(bPart.slice(1));
    if (!isValidElevation(base)) return null;
    cell.patchBase = base;
  }
  return cell;
}

/** A planet's terrain as run-length cell text, row-major. */
export function encodePlanetTerrain(plane: PlanetTerrain): string {
  return rleEncode(plane.map((t) => (t ? terrainToken(t) : NO_TERRAIN_TOKEN)));
}

/** The terrain `text` holds, which must be exactly `cells` cells; throws `RunLengthError` on a bad
 *  run or too many cells and `RangeError` on too few or on a token that is not a terrain cell. */
export function decodePlanetTerrain(text: string, cells: number): PlanetTerrain {
  const tokens = rleDecode(text, cells);
  if (tokens.length !== cells) throw new RangeError(`Planet terrain holds ${tokens.length} cells, not ${cells}.`);
  return tokens.map((token) => {
    if (token === NO_TERRAIN_TOKEN) return null;
    const cell = token.startsWith('t') ? parseTerrain(token) : null;
    if (!cell) throw new RangeError(`Planet terrain holds an unreadable cell "${token}".`);
    return cell;
  });
}
