/** Object write tools: place, remove and rotate one object, lay a road, scatter many. */
import { placeObjectCommand, removeObjectCommand } from '../../../core/model/command-build';
import { CommandType, ROTATIONS, type Command, type MacroCoord, type PlacedObject, type Rotation } from '../../../core/model/types';
import { rectsOverlap, regionBounds } from '../../../core/grid/rect';
import { isBuildableZone } from '../../../core/game/zones';
import { makeRng } from '../../../core/base/rng';
import { cellSet } from '../../../core/grid/grids';
import { getRotatedSize } from '../../../core/grid/footprint';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { findTrait, isRug, isSurfacePrint, isCoatingItem, standsOnCoating } from '../../../core/model/catalog/traits';
import { getCatalogByRole, getCatalogItem, getPavingMaterials, getOfferedItem, itemRole } from '../../../state/catalog/catalog';
import { roadLookup } from '../../../state/objects/object-index';
import { hasHalfStep, objectRect, onItemGrid, placedFootprint } from '../../../state/objects/object-geometry';
import { edgeCutGeneratedRoads } from '../../../tools/trim';
import { executorDoor, landPlacement, placementPlan, scanBridgeSites } from '../../../tools/placement';
import { candidateObject, rotateObject } from '../../../tools/objects';
import { defaultRoadId, TOOL_LIMITS } from '../defaults';
import type { AgentToolDeps } from '../deps';
import { anchorIn, clipBuildable, offZoneError, offZoneNote, resolveCells } from '../cells';
import { argError, dedupe, formatErrors, geometryError, namedId } from '../feedback';
import { cellItem, coordProps, corners, rectInput } from '../geometry';
import { isBroadBand } from '../reading/quality';
import { bool, int, list, num, obj, oneOf, req, str } from '../schema';
import { objectLine, zoneGlyph } from '../reading/serialize';
import { defineTool } from '../spec';
import { regionGuard, runStroke, runStrokeBody, strayObject } from '../stroke';
import { zoneArea, zoneArg } from './zone-area';
import { BUILDABLE_ZONES } from '../reading/game-terms';
import { ItemCategory } from '../../../config/catalog/categories';
import { placementMaxCountRule } from '../../../rules/placement/placement-max-count';

const firstTreeId = (): string => getCatalogByRole('canopy')[0]?.id ?? 'tree';

type PlaceCommand = Extract<Command, { type: CommandType.PlaceObject }>;

/** A placement command for one catalog item standing on the surface at (x,y), or the refusal. */
export function buildPlaceCmd(
  deps: AgentToolDeps,
  catalogId: string,
  at: MacroCoord,
  rotation: Rotation,
  id?: string,
): PlaceCommand | string {
  const item = getOfferedItem(catalogId);
  if (!item) return `Arguments: unknown catalogId ${namedId(catalogId)}, use ids from the CATALOG section or get_catalog_item.`;
  return placeObjectCommand(candidateObject(item, at, rotation, deps.getState(), id ? { id } : {}));
}

/** The commands that place `cmd` as the placer does: the coatings under it that it replaces taken up
 *  first, by the placer's own plan and only once the placement itself is legal, then the placement;
 *  and how many coatings those are. */
export function placeCommands(deps: AgentToolDeps, cmd: PlaceCommand): { commands: Command[]; cleared: number } {
  const plan = placementPlan(executorDoor(deps.getExecutor(), deps.getState()), cmd.object, getCatalogItem(cmd.object.catalogId));
  if ('refused' in plan) return { commands: [cmd], cleared: 0 };
  return { commands: [...plan.strip.map((o) => removeObjectCommand(o)), cmd], cleared: plan.strip.length };
}

/** How far, in rings of cells around a refused anchor, the nearest-anchor search looks. */
const NEAREST_RADIUS = 6;
/** The most candidate anchors the search judges, so a refusal stays cheap on any map. */
const NEAREST_CHECKS = 200;
const NEAREST_SHOWN = 3;

/** The anchors within `radius` of `at`, nearest first: by ring, then distance, then row and column. */
function ringAnchors(at: MacroCoord, radius: number): MacroCoord[] {
  const out: MacroCoord[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) if (dx !== 0 || dy !== 0) out.push({ x: at.x + dx, y: at.y + dy });
  }
  const ring = (c: MacroCoord): number => Math.max(Math.abs(c.x - at.x), Math.abs(c.y - at.y));
  const dist = (c: MacroCoord): number => (c.x - at.x) ** 2 + (c.y - at.y) ** 2;
  return out.sort((a, b) => ring(a) - ring(b) || dist(a) - dist(b) || a.y - b.y || a.x - b.x);
}

/**
 * The line a placement refusal ends with: the nearest anchors where the same item at the same
 * rotation lands on the same surface elevation, judged by the placement's own plan and the
 * selection, or that there is none nearby; empty when no position could fix the refusal.
 */
function nearestAnchorsLine(deps: AgentToolDeps, cmd: PlaceCommand, rotation: Rotation): string {
  const item = getCatalogItem(cmd.object.catalogId);
  if (!item || findTrait(item, 'waterSpan')) return '';
  const state = deps.getState();
  const exec = deps.getExecutor();
  const door = executorDoor(exec, state);
  const here = placementPlan(door, cmd.object, item);
  if ('refused' in here && here.refused.some((e) => e.ruleId === placementMaxCountRule.id)) return '';
  const guard = regionGuard(deps);
  const found: MacroCoord[] = [];
  let checks = 0;
  for (const at of ringAnchors(cmd.object.position, NEAREST_RADIUS)) {
    if (found.length >= NEAREST_SHOWN || checks >= NEAREST_CHECKS) break;
    if (!state.cells[at.y]?.[at.x] || (guard && !guard.has(at))) continue;
    const obj = candidateObject(item, at, rotation, state);
    if (obj.elevation !== cmd.object.elevation) continue;
    checks++;
    if ('refused' in placementPlan(door, obj, item)) continue;
    if (guard && strayObject(guard, [exec.getRegistry().resolve(placeObjectCommand(obj), state).object])) continue;
    found.push(at);
  }
  return found.length > 0
    ? `\nNearest legal anchors: ${found.map((c) => `(${c.x},${c.y})`).join(' ')}.`
    : `\nNo legal anchor within ${NEAREST_RADIUS} cells at this elevation; use find_flat_areas.`;
}

/** For a rug with nothing standing on it, where a rug lies; empty otherwise. */
function bareRugNote(deps: AgentToolDeps, placed: PlacedObject): string {
  if (!isRug(getCatalogItem(placed.catalogId))) return '';
  const state = deps.getState(), r = objectRect(placed);
  const stands = (o: PlacedObject): boolean => { const item = getCatalogItem(o.catalogId); return !isRug(item) && !isCoatingItem(item); };
  const covered = [...state.objects.values()].some((o) => o.id !== placed.id && stands(o) && rectsOverlap(r, objectRect(o)));
  return covered ? '' : ' Nothing stands on this rug yet: a rug lies under the table or seat group it floors, which may stand on it, never beside it.';
}

export const placeObjectTool = defineTool({
  description: 'Place a catalog item with its top-left anchor at (x,y). Ramps snap automatically — aim at a cliff-edge cell. BRIDGES: aim at a GAP cell (water/void, mid-channel) — use the anchors from find_bridge_sites. '
    + 'x and y are whole cells; an item that stands on half cells (furniture, decorations, stairs, bridges) also takes a coordinate ending in .5, which centres an even-wide thing on an odd-wide place. Returns the final (possibly snapped) placement.',
  input: obj({ catalogId: req(str()), x: req(num()), y: req(num()), rotation: oneOf([...ROTATIONS]) }),
  access: 'write',
  example: () => `catalogId: "${firstTreeId()}", x: 10, y: 10, rotation: 90`,
  run(deps, input) {
    const { catalogId, x, y } = input;
    const rotation = input.rotation ?? 0;
    const item = getCatalogItem(catalogId);
    // A fraction is refused, never rounded: whole cells for every item, half cells too for one that stands on them.
    for (const [name, v] of [['x', x], ['y', y]] as const) {
      if (item && !onItemGrid(item, v)) return argError(`${name} must be a whole number${hasHalfStep(item) ? ' or end in .5' : ''}, got ${v}.`);
    }
    const cmd = buildPlaceCmd(deps, catalogId, { x: x, y: y }, rotation);
    if (typeof cmd === 'string') return { isError: true, content: cmd };
    const { commands, cleared: roads } = placeCommands(deps, cmd);
    const cleared = roads > 0 ? ` Cleared ${roads} road tile(s) it covered that cannot support this object.` : '';
    // A bridge or ramp resolves its own footprint, so what landed is read off the map.
    const landed = (): PlacedObject => deps.getState().objects.get(cmd.object.id) ?? cmd.object;
    const result = runStroke(deps, commands, () => `Placed ${objectLine(deps.getState(), landed())} (position/rotation may have snapped).${cleared}${bareRugNote(deps, landed())}`);
    if (!result.isError) {
      deps.onFlash?.([cellSet(PLACEMENT_GRID, placedFootprint(landed()))]);
      return result;
    }
    // Failure diagnostics: tell the model what is in the way so it never has to
    // burn turns figuring it out (locked plaza, another object, wrong zone…).
    if (item) {
      const state = deps.getState();
      const blockers: string[] = [];
      const footprint = { x, y, ...getRotatedSize(item, rotation) };
      for (const o of state.objects.values()) {
        if (rectsOverlap(footprint, objectRect(o))) {
          blockers.push(`${objectLine(state, o)}${o.locked ? ' — IMMOVABLE, build elsewhere' : ' — remove_object or clear_area first'}`);
        }
      }
      if (blockers.length > 0) result.content += `\nIn the way:\n${blockers.join('\n')}`;
      const zone = state.cells[y]?.[x]?.zone;
      if (zone !== undefined && !isBuildableZone(zone)) {
        result.content += `\nTarget anchor (${x},${y}) is not on buildable ${BUILDABLE_ZONES} (zone token "${zoneGlyph(zone)}").`;
      }
    }
    // failed bridge placements additionally get concrete alternatives
    const span = findTrait(item, 'waterSpan');
    if (item && span) {
      const sites = scanBridgeSites(deps.getState(), item.width, span, { x, y }, 4);
      result.content += sites.length
        ? `\nNearest LEGAL anchors for ${item.id}: ${sites.map((s) => `(${s.x},${s.y})`).join(' ')} — retry with one of these exact coordinates.`
        : `\nNo legal bridge site anywhere on the map — reshape a water channel to a straight, uniform ${span.min}-${span.max} cell width with flat equal banks first.`;
    }
    result.content += nearestAnchorsLine(deps, cmd, rotation);
    return result;
  },
});

/** The most removed objects a result names one by one; above it only the counts by category. */
const REMOVED_NAMED_MAX = 10;

const REMOVE_CALL = 'all: true, categories: ["tree"]';

/** Counts by key, largest first, as `key n` pairs. */
const tallyLine = (keys: readonly string[]): string => {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(', ');
};

export const removeObjectTool = defineTool({
  description: 'Remove objects only, never terrain, in one undo step. Select by objectId, ids, rectangle x1,y1,x2,y2 (objects anchored inside) '
    + "or all:true (the user's selection, else the whole map); categories and catalogIds narrow the selection. Locked objects are skipped.",
  input: obj({
    objectId: str({ description: 'One id from get_objects.' }),
    ids: list(str()),
    ...coordProps,
    rect: obj(corners, { description: 'Nested alternative to x1,y1,x2,y2.' }),
    all: bool(),
    categories: list(oneOf(Object.values(ItemCategory))),
    catalogIds: list(str()),
  }),
  access: 'write',
  example: 'objectId: "<id from get_objects>"',
  run(deps, input) {
    const state = deps.getState();
    const given = [input.x1, input.y1, input.x2, input.y2].filter((v) => v !== undefined).length;
    if (!input.rect && given !== 0 && given !== 4) return argError('a rectangle needs all of x1, y1, x2 and y2.', 'x1: 10, y1: 10, x2: 20, y2: 18');
    const rect = rectInput(input);
    const ids = [...new Set([...(input.objectId !== undefined ? [input.objectId] : []), ...(input.ids ?? [])])];
    if (ids.length === 0 && !rect && input.all !== true) return argError('name objectId, ids, a rectangle x1,y1,x2,y2 or all: true.', REMOVE_CALL);
    const missing = ids.filter((id) => !state.objects.has(id));
    if (ids.length > 0 && missing.length === ids.length) return { isError: true, content: `No object with id "${missing.join('", "')}". Use get_objects.` };
    const guard = regionGuard(deps);
    const categories = input.categories && new Set<string>(input.categories);
    const catalogIds = input.catalogIds && new Set(input.catalogIds);
    const matched = (ids.length > 0 ? ids.flatMap((id) => state.objects.get(id) ?? []) : [...state.objects.values()]).filter((o) =>
      (!rect || anchorIn(o, rect))
      && (!categories || categories.has(getCatalogItem(o.catalogId)?.category ?? ''))
      && (!catalogIds || catalogIds.has(o.catalogId))
      // all:true reaches what the selection touches; one wholly outside it was never asked for.
      && (ids.length > 0 || rect || !guard || placedFootprint(o).some((c) => guard.has(c))));
    const locked = matched.filter((o) => o.locked).length;
    const free = matched.filter((o) => !o.locked);
    const targets = guard ? free.filter((o) => strayObject(guard, [o]) === null) : free;
    const skipped = [
      locked > 0 ? ` Skipped ${locked} immovable.` : '',
      free.length > targets.length ? ` Skipped ${free.length - targets.length} outside the selection.` : '',
      missing.length > 0 && missing.length < ids.length ? ` No object with id "${missing.join('", "')}".` : '',
    ].join('');
    if (targets.length === 0) return { isError: false, content: `No objects removed: none match.${skipped}` };
    // What stands on another object goes first, coatings last, so no removal leaves a piece unsupported mid-call.
    const ordered = [...targets].sort((a, b) =>
      Number(isCoatingItem(getCatalogItem(a.catalogId))) - Number(isCoatingItem(getCatalogItem(b.catalogId))) || b.elevation - a.elevation);
    return runStroke(deps, ordered.map((o) => removeObjectCommand(o)), () => {
      const removed = targets.filter((o) => !deps.getState().objects.has(o.id));
      const named = removed.length <= REMOVED_NAMED_MAX ? `\n${removed.map((o) => `${o.catalogId} (${o.id})`).join(', ')}` : '';
      const kinds = tallyLine(removed.map((o) => getCatalogItem(o.catalogId)?.category ?? o.catalogId));
      return `Removed ${removed.length} object${removed.length === 1 ? '' : 's'}: ${kinds}.${skipped}${named}`;
    });
  },
});

export const rotateObjectTool = defineTool({
  description: 'Rotate an existing rotatable object to an absolute rotation (re-validates placement).',
  input: obj({ objectId: req(str()), rotation: req(oneOf([...ROTATIONS])) }),
  access: 'write',
  example: 'objectId: "<id from get_objects>", rotation: 90',
  async run(deps, { objectId: id, rotation }) {
    const state = deps.getState();
    const found = state.objects.get(id);
    if (!found) return { isError: true, content: `No object with id "${id}".` };
    const item = getCatalogItem(found.catalogId);
    if (!item?.rotatable) return { isError: true, content: `${found.catalogId} is not rotatable.` };
    const exec = deps.getExecutor();
    let failure: string | null = null;
    // A table turns with what stands on its top, as the editor's own turn does.
    const stroke = await runStrokeBody(deps, 'the rotation', () => {
      const res = rotateObject(exec, state, found, rotation, { from: found.rotation, to: rotation });
      if (!res.ok) failure = formatErrors(res.refusal?.errors ?? []);
    });
    if ('refusal' in stroke) return stroke.refusal;
    if (failure !== null) return { isError: true, content: `Rotation failed (object unchanged):\n${failure}` };
    return { isError: false, content: `Rotated ${found.catalogId} to ${rotation} degrees.` };
  },
});

export const buildRoadTool = defineTool({
  description: 'Lay a road in one call: places one road tile per cell along a line given as flat x1,y1,x2,y2 (or explicit cells), skipping illegal cells. Where the road turns, the outer corner of the tile is trimmed as the manual road brush does under Auto Trim, round or with smooth:"rect" straight; an end tile and a tile standing alone stay whole (trim_corner rounds a far corner of an end), and smooth:"off" keeps every tile whole. One undo step. Use instead of placing road cells one by one.',
  input: obj({
    catalogId: oneOf(() => getPavingMaterials().map((i) => i.id), { description: 'Road material (default: the first listed).' }),
    shape: oneOf(['line', 'cells'], { description: 'Path form: "line" strokes x1,y1..x2,y2 at width (bare corners mean the same); "cells" reads the cells array.' }),
    ...coordProps,
    width: int({ min: 1, description: 'Line stroke width (default 1).' }),
    line: obj({ ...corners, width: int({ min: 1 }) }, { description: 'Nested alternative to shape "line".' }),
    cells: list(cellItem),
    ...zoneArg,
    smooth: oneOf(['round', 'rect', 'off'], { description: "Trim style where the road turns (default 'round', the manual brush's Auto Trim)." }),
  }),
  access: 'write',
  example: () => `catalogId: "${defaultRoadId()}", x1: 10, y1: 10, x2: 20, y2: 10`,
  async run(deps, input) {
    const catalogId = input.catalogId ?? defaultRoadId();
    const item = getCatalogItem(catalogId);
    if (!isCoatingItem(item) || isSurfacePrint(item)) {
      return argError(`"${catalogId}" is not a road item, pass a road id from the catalog.`, `catalogId: "${defaultRoadId()}"`);
    }
    const drawn = resolveCells(input, deps.getState(), 'line');
    const zoned = input.zone !== undefined ? zoneArea(deps.getState(), input.zone, drawn.length ? drawn : undefined) : null;
    if (typeof zoned === 'string') return argError(zoned);
    const resolvedRoad = zoned ?? drawn;
    if (resolvedRoad.length === 0) return geometryError(input, 'path');
    if (resolvedRoad.length > TOOL_LIMITS.roadCells) return argError(`road too long for one call (max ${TOOL_LIMITS.roadCells} cells), split it into segments.`);
    const { cells, offZone } = clipBuildable(resolvedRoad, deps.getState());
    if (cells.length === 0) return offZoneError();
    const exec = deps.getExecutor();
    const failures: string[] = [];
    let ok = 0;
    const smooth = input.smooth ?? 'round';
    const stroke = await runStrokeBody(deps, 'the road', () => {
      for (const cell of cells) {
        const cmd = buildPlaceCmd(deps, catalogId, { x: cell.x, y: cell.y }, 0);
        if (typeof cmd === 'string') continue;
        const landing = landPlacement(executorDoor(exec, deps.getState()), cmd.object, item);
        if ('placed' in landing) ok++;
        else failures.push(formatErrors(landing.refused));
      }
      // bend trim via the non-interactive road cut; the interactive
      // applyAutoEdgeCut wants a ToolContext a silent stroke has not got
      if (ok > 0 && smooth !== 'off') {
        edgeCutGeneratedRoads({ state: deps.getState(), execute: (c: Command) => exec.execute(c) }, cells, smooth, catalogId);
      }
    });
    if ('refusal' in stroke) return stroke.refusal;
    const { detail } = stroke;
    if (ok > 0) deps.onFlash?.([cellSet(PLACEMENT_GRID, cells)]);
    let msg = `Laid ${ok}/${cells.length} road cell(s).${offZoneNote(offZone)}`;
    // Said at the moment the crossing is made: the close-out hint arrives when re-routing a whole
    // grid costs more turns than remain, so the lay itself names the four-way it just created.
    if (ok > 0) {
      const roadAtNow = roadLookup(deps.getState());
      const paved = (x: number, y: number) => roadAtNow(x, y) !== null;
      const made = cells.filter((c) => paved(c.x, c.y)
        && paved(c.x + 1, c.y) && paved(c.x - 1, c.y) && paved(c.x, c.y + 1) && paved(c.x, c.y - 1)
        && [paved(c.x + 1, c.y + 1), paved(c.x + 1, c.y - 1), paved(c.x - 1, c.y + 1), paved(c.x - 1, c.y - 1)].filter(Boolean).length <= 1);
      if (made.length > 0) {
        msg += `\nNote: this run crossed another street at ${made.slice(0, 3).map((c) => `(${c.x},${c.y})`).join(' ')}, making a FOUR-WAY junction. Keep it if intended; a T-junction or offset crossing is an optional alternative for an informal route.`;
      }
    }
    if (failures.length > 0) msg += ` Skipped cells:\n${dedupe(failures).slice(0, 2).join('\n')}`;
    if (ok === 0) {
      msg += '\nNo road cells landed. Check the named blockers and the flat placement margin at the route endpoints. Roads can follow level dry ground at supported elevations; use a validated bridge or ramp for a gap. Preserve existing work and repair only the failed segment.';
    }
    return { isError: ok === 0, content: msg, detail };
  },
});

/**
 * `count` stops from `lo` to `hi`, the outer two as far from the ends as the stops are from each
 * other and the set its own mirror image about the middle, so a row reads centred and evenly spaced.
 */
function evenStops(lo: number, hi: number, count: number): number[] {
  const span = hi - lo + 1, n = Math.min(count, span);
  const stops: number[] = [];
  for (let i = 0; i < Math.floor(n / 2); i++) {
    const off = Math.floor(((2 * i + 1) * span) / (2 * n));
    stops.push(lo + off, hi - off);
  }
  if (n % 2 === 1) stops.push(lo + Math.floor((span - 1) / 2));
  return stops.sort((a, b) => a - b);
}

export const scatterObjectsTool = defineTool({
  description: 'Place many items at once in an ordered pattern over a rectangle. "grid" (the default) plants a lattice on every step-th cell, an orchard or a bed of evenly spaced plants; '
    + '"fill" covers every cell in row order, a solid bed; "border" lines the rectangle\'s edge, a hedge or a flower frame around a plot, a pool or a house (around water or a platform painted under x1,y1..x2,y2 the nearest clear border is the rectangle two cells larger on every side, which the paint result names); '
    + '"checker" takes alternate cells, and two checker calls with offset 0 and 1 weave two species. "scatter" places at random and is for a wild look the user asked for. '
    + 'One species per call reads as one bed; make one call per bed, row or frame with enough count to complete it. Illegal spots are skipped. One undo step. Returns counts and placed anchors.',
  input: obj({
    catalogIds: req(list(str(), { description: 'ONE id for an ordered pattern; several are drawn from at random, for scatter only.' })),
    count: req(int({ min: 1, max: 200 })),
    ...coordProps,
    rect: obj(corners, { description: 'Scatter area; the flat corners x1,y1,x2,y2 mean the same.' }),
    ...zoneArg,
    pattern: oneOf(['grid', 'fill', 'even', 'border', 'checker', 'scatter'], { description: 'grid = a lattice of every step-th cell (default); fill = every cell; even = columns x rows spread evenly across the rectangle, equal gaps and equal margins; border = the edge of the rectangle; checker = alternate cells; scatter = random.' }),
    columns: int({ min: 1, max: 40, description: 'For pattern "even": how many across.' }),
    rows: int({ min: 1, max: 40, description: 'For pattern "even": how many down.' }),
    offset: int({ min: 0, max: 1, description: 'Which half of the checker to take (default 0).' }),
    step: int({ min: 2, max: 6, description: 'Grid pitch for pattern "grid" (default 2: an open lattice).' }),
    spacing: int({ min: 0, description: 'Extra min distance between placed items (default 0; trees already keep their own exclusion radius). Read by pattern "scatter" only.' }),
  }),
  access: 'write',
  example: () => `catalogIds: ["${firstTreeId()}"], count: 20, x1: 10, y1: 10, x2: 20, y2: 18`,
  async run(deps, input) {
    const { catalogIds: ids, count } = input;
    if (ids.length === 0) {
      return argError('catalogIds must be a non-empty array of item ids from the CATALOG section.', `catalogIds: ["${firstTreeId()}"], count: 20`);
    }
    for (const id of ids) {
      if (!getOfferedItem(id)) return argError(`unknown catalogId ${namedId(id)}, use ids from the CATALOG section or get_catalog_item.`);
    }
    const state = deps.getState();
    const rect = rectInput(input);
    const area = rect ? resolveCells({ rect }, state) : undefined;
    const zoned = input.zone !== undefined ? zoneArea(state, input.zone, area) : null;
    if (typeof zoned === 'string') return argError(zoned);
    const resolvedPool = zoned ?? area ?? [...deps.getRegion()];
    const { cells: pool, offZone } = clipBuildable(resolvedPool, state);
    if (pool.length === 0) {
      return argError('no area to scatter over, pass the rect corners or a zone, or have the user select a region first.', 'x1: 10, y1: 10, x2: 20, y2: 18');
    }
    const pattern = input.pattern ?? 'grid';
    const spacing = pattern === 'scatter' ? input.spacing ?? 0 : 0;
    if (pattern === 'border' || pattern === 'checker') {
      const { x1: minX, y1: minY, x2: maxX, y2: maxY } = regionBounds(pool)!;
      const half = input.offset ?? 0;
      const kept = pattern === 'border'
        ? pool.filter((c) => c.x === minX || c.x === maxX || c.y === minY || c.y === maxY)
        : pool.filter((c) => (c.x - minX + c.y - minY) % 2 === half);
      pool.length = 0;
      pool.push(...kept);
    }
    if (pattern === 'even') {
      const { x1: minX, y1: minY, x2: maxX, y2: maxY } = regionBounds(pool)!;
      const xs = new Set(evenStops(minX, maxX, input.columns ?? 1)), ys = new Set(evenStops(minY, maxY, input.rows ?? 1));
      const kept = pool.filter((c) => xs.has(c.x) && ys.has(c.y));
      pool.length = 0;
      pool.push(...kept);
    }
    if (pattern === 'grid') {
      // A lattice anchored at the pool's own top-left, so two adjacent grid calls with the same
      // step line up.
      const step = input.step ?? 2;
      const { x1: minX, y1: minY } = regionBounds(pool)!;
      const kept = pool.filter((c) => (c.x - minX) % step === 0 && (c.y - minY) % step === 0);
      pool.length = 0;
      pool.push(...kept);
    }
    // Seeded from the pool's own ground: the same call over the same area replays exactly (a macro,
    // not a dice roll), and a different area draws a different arrangement.
    const rng = makeRng(pool.reduce((h, c) => (h * 31 + c.x * 7 + c.y * 13) | 0, pool.length + count));
    if (pattern === 'scatter') {
      // shuffle (Fisher-Yates) on the seeded stream
      for (let i = pool.length - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      }
    }
    // The ordered patterns keep resolveCells' row-major order: each lands as drawn.
    const exec = deps.getExecutor();
    const placedAt: MacroCoord[] = [];
    const placed: PlacedObject[] = [];
    const failures: string[] = [];
    // Coated cells are skipped up front rather than placed onto: V-PLACE-COATED is a post-stroke
    // rule, so one edging cell clipping a road would otherwise revert the whole scatter.
    const roadAt = roadLookup(deps.getState());
    let onRoad = 0;
    const stroke = await runStrokeBody(deps, 'the placements', () => {
      for (const cell of pool) {
        if (placedAt.length >= count) break;
        if (spacing > 0 && placedAt.some((p) => Math.abs(p.x - cell.x) <= spacing && Math.abs(p.y - cell.y) <= spacing)) continue;
        const id = rng.pick(ids);
        const road = roadAt(cell.x, cell.y);
        if (road && !standsOnCoating(getCatalogItem(id), getCatalogItem(road.catalogId)!)) { onRoad++; continue; }
        const cmd = buildPlaceCmd(deps, id, { x: cell.x, y: cell.y }, 0);
        if (typeof cmd === 'string') continue;
        const r = exec.execute(cmd);
        if (r.success) { placedAt.push(cell); placed.push(deps.getState().objects.get(cmd.object.id) ?? cmd.object); }
        else failures.push(formatErrors(r.errors));
      }
    });
    if ('refusal' in stroke) return stroke.refusal;
    const { detail } = stroke;
    if (placed.length > 0) deps.onFlash?.([cellSet(PLACEMENT_GRID, placed.flatMap(placedFootprint))]);
    let why = placedAt.length < count && failures.length > 0 ? ` Most common rejections:\n${dedupe(failures).slice(0, 3).join('\n')}` : '';
    if (onRoad > 0) why += `\n${onRoad} cell(s) skipped: they carry a road, and objects cannot stand on one. Edging runs BESIDE a street, so offset the rect off the pavement.`;
    why += offZoneNote(offZone);
    if (placedAt.length === 0) {
      why += '\nNothing placed. Check the named blockers, item footprint and flat placement margin. find_flat_areas can locate dry level ground at the intended elevation. Preserve existing objects; choose a valid site rather than clearing the area blindly.';
    }
    // A broad planting rectangle may be intentional; this note does not require a correction.
    if (pattern === 'fill' && rect && placedAt.length > 0 && ids.every((id) => itemRole(getCatalogItem(id)) === 'groundcover')) {
      const w = Math.abs(rect.x2 - rect.x1) + 1, h = Math.abs(rect.y2 - rect.y1) + 1;
      if (isBroadBand(w, h)) {
        why += `\nNote: the ${w}x${h} planting rectangle forms a broad band. Keep it if that matches the request; narrow edging and broad beds serve different purposes.`;
      }
    }
    return {
      isError: placedAt.length === 0,
      content: `Scattered ${placedAt.length}/${count} object(s) over ${pool.length} candidate cell(s) using ${pattern}.${placedAt.length ? ` Placed anchors: ${placedAt.slice(0, 24).map((p) => `(${p.x},${p.y})`).join(' ')}${placedAt.length > 24 ? ' (first 24)' : ''}.` : ''}${why}`,
      detail,
    };
  },
});
