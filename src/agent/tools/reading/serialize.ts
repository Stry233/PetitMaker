/**
 * Compact text serialization of editor state for the LLM agent.
 *
 * A region reads as rows of runs, each led by its x, saying what an object on each object cell would
 * stand on (`groundUnder`): mountain elevation N → the digit N; water elevation N → 'A' + N; bare
 * zones use glyphs; a cell whose ground is not one piece reads as an edge (see TOKEN_LEGEND). Objects
 * are listed apart with their anchors. The model never sees the terrain grid. Detailed reads are
 * tool-driven and capped at REGION_CAP per axis — the agent subdivides rather than dumping whole maps.
 */
import { TerrainType, type CatalogItem, type GridState, type MacroCoord, type PlacedObject } from '../../../core/model/types';
import { joinsSameItem } from '../../../core/model/catalog/traits';
import { FURNISHING_FRONTS } from '../../../config/catalog/furnishing';
import { isBuildableZone, isOpenSeaZone, isRimZone, type CellZone } from '../../../core/game/zones';
import { getCell } from '../../../core/model/grid-model';
import { regionBounds } from '../../../core/grid/rect';
import { terrainCellsUnder, wholeCellsInRegion } from '../../../core/grid/footprint';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { doorOf, hasGate, objectElevation, objectRect } from '../../../state/objects/object-geometry';
import { getMapStats } from '../../../state/map/map-stats';
import { isChunkLoadEnforced, shownLoad } from '../../../core/model/load';
import { chunkName, mapChunkOrigin } from '../../../core/grid/map-chunks';
import { CHUNK_LOAD_LIMIT, CHUNK_SIZE, ELEVATION_MAX } from '../../../core/game/profile';
import { BUILDABLE_ZONES, ZONE_ORDER, anchorTerm, landmarkName, zoneName } from './game-terms';

export const REGION_CAP = 45;

// Highest water glyph: 'A'(=0) + ELEVATION_MAX. Derived so the token vocabulary
// tracks the elevation ceiling.
const WATER_GLYPH_MAX = String.fromCharCode(65 + ELEVATION_MAX);

// A buildable zone is marked buildable, and the rim by what may stand on it, since it draws as land.
const zoneLegend = (zone: CellZone): string =>
  `${zoneGlyph(zone)} ${zoneName(zone)}${isBuildableZone(zone) ? ' (buildable)' : isRimZone(zone) ? ' (items that may stand on sand)' : ''}`;
const ANCHOR = anchorTerm();

/** A cell resting partly on water. */
const BANK_GLYPH = '=';
/** A cell resting on ground at two heights, none of it water. */
const STEP_GLYPH = '^';

const TOKEN_LEGEND =
  `Legend: each token is what an object on that cell stands on: ` +
  `1-${ELEVATION_MAX} mountain at that elevation; A-${WATER_GLYPH_MAX} water at elevation 0-${ELEVATION_MAX} (A=0); ` +
  `${BANK_GLYPH} bank (part of its ground is water); ${STEP_GLYPH} step (its ground is at two heights); ` +
  `only bridges and ramps go on ${BANK_GLYPH} and ${STEP_GLYPH}, so flat-ground items need one other token under the whole footprint; ` +
  `painting terrain under cells of a token gives exactly the terrain read; ` +
  `${ZONE_ORDER.map(zoneLegend).join('; ')}.`;

const OBJECT_LEGEND =
  `Objects: catalogId, WxH when larger than 1x1, elevation, anchors (top-left footprint cell); a-b is every value from a to b, "step s" every s-th, in x and in y. ` +
  `Footprint cells are occupied: placing there is refused, and terrain painted under them or beside them leaves the object's ground out. ` +
  `locked: ${ANCHOR ? `${ANCHOR} or ` : ''}permanent, nothing is placed or painted on its footprint.`;

/** The token for a cell with no object on it; null off the map. */
function groundToken(state: GridState, x: number, y: number): string | null {
  const g = groundUnder(state, x, y);
  if (g.kind === 'off') return null;
  if (g.kind === 'mountain') return String(Math.min(g.elevation, ELEVATION_MAX));
  if (g.kind === 'water') return String.fromCharCode(65 + Math.min(g.elevation, ELEVATION_MAX));
  if (g.kind === 'bank') return BANK_GLYPH;
  return g.kind === 'bare' ? zoneGlyph(g.zone) : STEP_GLYPH;
}

/** What an object standing on one cell would rest on. */
type Ground =
  | { kind: 'water' | 'mountain'; elevation: number }
  | { kind: 'bare'; zone: CellZone }
  | { kind: 'bank' | 'step' }
  | { kind: 'off' };

/**
 * The ground under object cell (x, y): the terrain cells it rests on, read as one. Where they are the
 * same terrain at the same elevation the cell reads as that, which is what painting under the cell
 * would lay, so a region read and painted back changes nothing. Where they differ the cell is an edge
 * and names no terrain: a bank where any of it is water, else a step. Bare ground across two zones
 * reads as the zone that is not buildable.
 */
export function groundUnder(state: GridState, x: number, y: number): Ground {
  let first: { type: TerrainType | undefined; elevation: number } | undefined;
  let zone: CellZone | undefined;
  let mixed = false, wet = false;
  for (const t of terrainCellsUnder({ x, y, w: 1, h: 1 })) {
    const cell = getCell(state.cells, t.x, t.y);
    if (!cell) continue;
    const here = { type: cell.terrain?.type, elevation: cell.terrain?.elevation ?? 0 };
    if (here.type === TerrainType.Water) wet = true;
    if (!first) first = here;
    else if (first.type !== here.type || first.elevation !== here.elevation) mixed = true;
    if (zone === undefined || (isBuildableZone(zone) && !isBuildableZone(cell.zone))) zone = cell.zone;
  }
  if (!first || zone === undefined) return { kind: 'off' };
  if (mixed) return { kind: wet ? 'bank' : 'step' };
  if (first.type === TerrainType.Water) return { kind: 'water', elevation: first.elevation };
  if (first.type === TerrainType.Mountain) return { kind: 'mountain', elevation: first.elevation };
  return { kind: 'bare', zone };
}

/** The token a bare cell of `zone` reads as in a map view: buildable ground, the shore rim, open sea,
 *  or other land. */
export function zoneGlyph(zone: CellZone): string {
  if (isBuildableZone(zone)) return '.';
  if (isRimZone(zone)) return '#';
  if (isOpenSeaZone(zone)) return '~';
  return ':';
}

/** `a` or `a-b`: the numbers from a to b. */
const span = (a: number, b: number): string => (a === b ? `${a}` : `${a}-${b}`);

/** The most cells a spelled-out segment holds, so a cell in one sits at most three past its x. */
const SPELLED_MAX = 4;
/** The longest run a spelled-out segment takes in; a longer one is always written as its range. */
const SPELLED_RUN_MAX = 2;

/**
 * One row's ground as segments each led by its x: `xA-B t` is cells A to B all of token t, `xA tuv`
 * cells A, A+1, ... spelled out. A segment holds whole runs only, a spelled one short runs of at most
 * SPELLED_MAX cells in all; the shortest such text is chosen, a run preferred on a tie, so a cell is
 * found by its x and never by counting more than a few cells.
 */
function rowRuns(state: GridState, y: number, x1: number, x2: number): string {
  const runs: { x: number; n: number; t: string }[] = [];
  for (let x = x1; x <= x2; x++) {
    const t = groundToken(state, x, y);
    if (t === null) continue;
    const last = runs[runs.length - 1];
    if (last && last.t === t && last.x + last.n === x) last.n++;
    else runs.push({ x, n: 1, t });
  }
  const best: { cost: number; text: string }[] = new Array(runs.length + 1);
  best[runs.length] = { cost: 0, text: '' };
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!;
    let pick = { cost: Infinity, text: '' };
    const take = (seg: string, next: number): void => {
      const rest = best[next]!;
      const cost = seg.length + 1 + rest.cost;
      if (cost < pick.cost) pick = { cost, text: rest.text ? `${seg} ${rest.text}` : seg };
    };
    take(`x${span(r.x, r.x + r.n - 1)} ${r.t}`, i + 1);
    let spelled = '';
    for (let k = i; k < runs.length; k++) {
      const s = runs[k]!;
      if (s.n > SPELLED_RUN_MAX || s.x !== r.x + spelled.length || spelled.length + s.n > SPELLED_MAX) break;
      spelled += s.t.repeat(s.n);
      if (k > i) take(`x${r.x} ${spelled}`, k + 1);
    }
    best[i] = pick;
  }
  return best[0]!.text;
}

/** Sorted numbers as arithmetic stretches of three or more (`a-b` or `a-b step s`), the rest alone. */
function stretches(values: readonly number[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < values.length) {
    const step = values[i + 1] !== undefined ? values[i + 1]! - values[i]! : 0;
    let j = i + 1;
    while (step > 0 && j < values.length && values[j]! - values[j - 1]! === step) j++;
    if (step > 0 && j - i >= 3) {
      out.push(`${span(values[i]!, values[j - 1]!)}${step > 1 ? ` step ${step}` : ''}`);
      i = j;
    } else {
      out.push(`${values[i]}`);
      i++;
    }
  }
  return out;
}

/** Anchors as rows of x stretches, rows with the same stretches at a steady y step written once. */
function anchorList(anchors: readonly MacroCoord[]): string {
  const byRow = new Map<number, number[]>();
  for (const a of anchors) {
    const row = byRow.get(a.y);
    if (row) row.push(a.x); else byRow.set(a.y, [a.x]);
  }
  const rows = [...byRow].sort((a, b) => a[0] - b[0]).map(([y, xs]) => ({ y, xs: stretches([...new Set(xs)].sort((a, b) => a - b)) }));
  const out: string[] = [];
  let i = 0;
  while (i < rows.length) {
    const { xs } = rows[i]!;
    const key = xs.join();
    const step = rows[i + 1] && rows[i + 1]!.xs.join() === key ? rows[i + 1]!.y - rows[i]!.y : 0;
    let j = i + 1;
    while (step > 0 && j < rows.length && rows[j]!.xs.join() === key && rows[j]!.y - rows[j - 1]!.y === step) j++;
    // Two rows apart are clearer as two points than as a stepped range.
    if (step > 1 && j - i < 3) j = i + 1;
    const ys = j - i >= 2 ? `${span(rows[i]!.y, rows[j - 1]!.y)}${step > 1 ? ` step ${step}` : ''}` : `${rows[i]!.y}`;
    for (const x of xs) out.push(`(${x},${ys})`);
    i = j;
  }
  return out.join(' ');
}

/** The objects whose footprint reaches into the region, one line per catalog id, size, elevation and lock. */
function regionObjects(state: GridState, x1: number, y1: number, x2: number, y2: number): string[] {
  const groups = new Map<string, MacroCoord[]>();
  for (const o of state.objects.values()) {
    const r = objectRect(o);
    if (r.x > x2 || r.y > y2 || r.x + r.w <= x1 || r.y + r.h <= y1) continue;
    const size = r.w > 1 || r.h > 1 ? ` ${r.w}x${r.h}` : '';
    const key = `${landmarkName(o) ?? o.catalogId}${size} elev${objectElevation(state, o)}${o.locked ? ' locked' : ''}`;
    const list = groups.get(key);
    if (list) list.push(o.position); else groups.set(key, [o.position]);
  }
  return [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([key, anchors]) => `${key}: ${anchorList(anchors)}`);
}

/**
 * A rectangle of object cells as the model reads it: the ground row by row as runs with their x
 * ranges, identical consecutive rows written once under a y range, then the objects reaching into it
 * with their anchors. Objects stay out of the runs, so the ground under them still reads.
 */
export function regionTokens(state: GridState, r: { x1: number; y1: number; x2: number; y2: number }): string {
  const x1 = Math.max(0, Math.min(r.x1, r.x2));
  const x2 = Math.min(state.template.width - 1, Math.max(r.x1, r.x2));
  const y1 = Math.max(0, Math.min(r.y1, r.y2));
  const y2 = Math.min(state.template.height - 1, Math.max(r.y1, r.y2));
  const w = x2 - x1 + 1;
  const h = y2 - y1 + 1;
  if (w > REGION_CAP || h > REGION_CAP) {
    return `Region ${w}x${h} too large — max ${REGION_CAP}x${REGION_CAP} per call. Subdivide into smaller inspect_region calls.`;
  }
  const lines = [`Ground of (${x1},${y1})-(${x2},${y2}) by row: xA-B t is cells A to B of token t; xA tuv spells out cells A, A+1 and on, four at most.`];
  let from = y1, text = rowRuns(state, y1, x1, x2);
  for (let y = y1 + 1; y <= y2 + 1; y++) {
    const here = y <= y2 ? rowRuns(state, y, x1, x2) : undefined;
    if (here === text) continue;
    lines.push(`y${span(from, y - 1)}: ${text}`);
    from = y;
    text = here ?? '';
  }
  const objects = regionObjects(state, x1, y1, x2, y2);
  lines.push(objects.length > 0 ? 'Objects:' : 'Objects: none.', ...objects, TOKEN_LEGEND);
  if (objects.length > 0) lines.push(OBJECT_LEGEND);
  return lines.join('\n');
}

/** The ground along each edge of `r` as runs with explicit coordinates, then its legend: what a
 *  rectangle too large for one reading meets at its sides. */
export function regionEdges(state: GridState, r: { x1: number; y1: number; x2: number; y2: number }): string {
  const column = (x: number): string => {
    const runs: { y: number; n: number; t: string }[] = [];
    for (let y = r.y1; y <= r.y2; y++) {
      const t = groundToken(state, x, y);
      if (t === null) continue;
      const last = runs[runs.length - 1];
      if (last && last.t === t && last.y + last.n === y) last.n++;
      else runs.push({ y, n: 1, t });
    }
    return runs.map((run) => `y${span(run.y, run.y + run.n - 1)} ${run.t}`).join(' ');
  };
  return [
    `North edge, y=${r.y1}: ${rowRuns(state, r.y1, r.x1, r.x2)}`,
    `South edge, y=${r.y2}: ${rowRuns(state, r.y2, r.x1, r.x2)}`,
    `West edge, x=${r.x1}: ${column(r.x1)}`,
    `East edge, x=${r.x2}: ${column(r.x2)}`,
    TOKEN_LEGEND,
  ].join('\n');
}

/** Objects counted by the category their catalog id opens with, as the map summary counts them. */
export function objectCounts(objects: readonly PlacedObject[]): string {
  const byCat = new Map<string, number>();
  for (const o of objects) {
    const cat = landmarkName(o) ?? o.catalogId.split('-')[0]!;
    byCat.set(cat, (byCat.get(cat) ?? 0) + 1);
  }
  return `Objects (${objects.length}) — ${[...byCat.entries()].map(([c, n]) => `${c}: ${n}`).join(', ') || 'none'}.`;
}

/** Whether an item has a front to turn toward something: a house's door, a seat's open side, a stall's counter. A fence run has none. */
export const hasFront = (item: CatalogItem | undefined): item is CatalogItem =>
  item !== undefined && item.rotatable && !joinsSameItem(item) && (hasGate(item) || (item.furnishing !== undefined && FURNISHING_FRONTS[item.furnishing.part]));

/** The compass side a unit step points to; +y is south on the map. */
function sideOf(step: MacroCoord): string {
  return step.x > 0 ? 'east' : step.x < 0 ? 'west' : step.y > 0 ? 'south' : 'north';
}

/** Where a building's door is and the cell a path to it ends on, so a road meets the door and not the wall. */
function doorNote(o: PlacedObject): string {
  const item = getCatalogItem(o.catalogId);
  if (!item || !hasGate(item)) return '';
  const { gate, facing } = doorOf(objectRect(o, item), o.rotation);
  return ` door=(${gate.x},${gate.y}) faces ${sideOf(facing)}, path ends at (${gate.x + facing.x},${gate.y + facing.y})`;
}

/** One object as the assistant reads it, its height the one it stands at on `state` (`objectElevation`). */
export function objectLine(state: GridState, o: PlacedObject): string {
  const fixed = landmarkName(o);
  if (fixed) {
    const r = objectRect(o);
    return `${fixed}: a landmark the map lays, over (${Math.floor(r.x)},${Math.floor(r.y)})-(${Math.ceil(r.x + r.w) - 1},${Math.ceil(r.y + r.h) - 1}) on level ${objectElevation(state, o)} [locked]`;
  }
  const span = o.spanLength !== undefined ? ` span=${o.spanLength}` : '';
  return `${o.id}: ${o.catalogId} at (${o.position.x},${o.position.y}) rot=${o.rotation} elev=${objectElevation(state, o)}${span}${doorNote(o)}${o.locked ? ' [locked]' : ''}`;
}

/** The share of a region's limit from which the map summary names the region. */
const NEAR_LIMIT_SHARE = 0.8;

export function mapSummary(state: GridState): string {
  const { width, height } = state.template;
  const mountain = new Map<number, number>();
  let water = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = state.cells[y]![x]!;
      if (isBuildableZone(cell.zone)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const t = cell.terrain;
      if (t?.type === TerrainType.Mountain) mountain.set(t.elevation, (mountain.get(t.elevation) ?? 0) + 1);
      else if (t?.type === TerrainType.Water) water++;
    }
  }
  const mountainStr =
    [...mountain.entries()].sort((a, b) => a[0] - b[0]).map(([e, n]) => `elev ${e}: ${n}`).join(', ') || 'none';
  // The cells objects can stand on: those resting wholly on the buildable ground.
  const stand = maxX >= minX ? wholeCellsInRegion([{ x: minX, y: minY }, { x: maxX, y: maxY }]) : null;
  const bounds = stand ? `(${stand.x},${stand.y})-(${stand.x + stand.w - 1},${stand.y + stand.h - 1})` : 'none';
  const lines = [
    `Map ${width}x${height}. Buildable (${BUILDABLE_ZONES}) bounds: ${bounds}.`,
    `Mountain area, in cells — ${mountainStr}. Water area: ${water}.`,
  ];
  const origin = mapChunkOrigin(state.template);
  lines.push(`Regional load enforcement: ${isChunkLoadEnforced(state) ? 'on' : 'off'}. Limit per region: ${CHUNK_LOAD_LIMIT}. Regions are ${CHUNK_SIZE}x${CHUNK_SIZE} cells from origin (${origin.x},${origin.y}). Unknown loads count as 0, not confirmed free capacity.`);
  const occupied = [...getMapStats(state).chunks].map(([key, chunk]) => {
    const [cx, cy] = key.split(',').map(Number) as [number, number];
    return { cx, cy, chunk };
  }).sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  const near = occupied.filter(({ chunk }) => chunk.load >= NEAR_LIMIT_SHARE * CHUNK_LOAD_LIMIT);
  const loads = near.map(({ cx, cy, chunk }) =>
    `${chunkName(cx, cy)} load=${shownLoad(chunk.load)} remaining=${shownLoad(CHUNK_LOAD_LIMIT - chunk.load)}${chunk.unknownLoads > 0 ? ` unknown=${chunk.unknownLoads}` : ''}`);
  lines.push(`Regions are named as in the UI and the game: row letter from the top, column number from the left (B4 is row 2, column 4). Regions at ${NEAR_LIMIT_SHARE * 100}% of the limit or more: ${loads.join('; ') || 'none'}. Occupied regions below that share: ${occupied.length - near.length}. Empty regions have zero load.`);
  return lines.join('\n');
}

/**
 * Whole-map situational awareness for every turn: the exact region read when the
 * map fits REGION_CAP, otherwise a block-downsampled overview. This is what
 * keeps the model from blind exploratory inspect_region sweeps.
 */
export function mapOverview(state: GridState): string {
  const { width, height } = state.template;
  if (Math.max(width, height) <= REGION_CAP) {
    return `Whole map (exact):\n${regionTokens(state, { x1: 0, y1: 0, x2: width - 1, y2: height - 1 })}`;
  }
  const k = Math.ceil(Math.max(width, height) / 40);
  const lines: string[] = [
    `Whole-map overview — 1 char summarizes a ${k}x${k} block (dominant terrain only; objects are listed by inspect_region, so read it before painting or placing near objects):`,
  ];
  for (let by = 0; by < height; by += k) {
    let row = `${String(by).padStart(4)} `;
    for (let bx = 0; bx < width; bx += k) {
      let mountains = 0;
      let maxMtn = 0;
      let water = 0;
      let maxWtr = 0;
      let buildable = 0;
      let total = 0;
      for (let y = by; y < Math.min(by + k, height); y++) {
        for (let x = bx; x < Math.min(bx + k, width); x++) {
          total++;
          const g = groundUnder(state, x, y);
          if (g.kind === 'mountain') {
            mountains++;
            if (g.elevation > maxMtn) maxMtn = g.elevation;
          } else if (g.kind === 'water') {
            water++;
            if (g.elevation > maxWtr) maxWtr = g.elevation;
          } else if (g.kind === 'bare' && isBuildableZone(g.zone)) buildable++;
        }
      }
      if (water >= total * 0.25 && water >= mountains) row += String.fromCharCode(65 + Math.min(maxWtr, ELEVATION_MAX));
      else if (mountains >= total * 0.25) row += String(Math.min(maxMtn, ELEVATION_MAX));
      else if (buildable >= total * 0.4) row += '.';
      else row += '~';
    }
    lines.push(row);
  }
  lines.push(`Row prefix = the block-row's starting y. Column i starts at x=i*${k}. ${TOKEN_LEGEND}`);
  return lines.join('\n');
}

export function selectionContext(region: MacroCoord[]): string {
  if (region.length === 0) {
    return `User selection: none (operate anywhere on ${BUILDABLE_ZONES}, or ask the user to select a region).`;
  }
  const { x1, y1, x2, y2 } = regionBounds(region)!;
  return `User selection: ${region.length} cells in bbox (${x1},${y1})-(${x2},${y2}). When the user says "here"/"the selected area", they mean this region. `
    + 'It is also a HARD BOUNDARY while it is set: every cell you paint or erase, and the whole footprint '
    + 'of every object you place or remove, must lie inside it. An edit that reaches outside is refused '
    + 'and applies nothing, so plan within these cells.';
}
