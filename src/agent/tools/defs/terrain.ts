/** Terrain write tools: paint and erase cells, clear an area, trim a corner. */
import { mountainLadder, paintTerrainCommand, removeObjectCommand, trimRoadCommand, trimTerrainCommand } from '../../../core/model/command-build';
import { ROTATIONS, TerrainType, type Command, type Corners, type CornerTrim, type PlacedObject, type Rotation } from '../../../core/model/types';
import { CLEARING_ELEVATION, getCell } from '../../../core/model/grid-model';
import { cellKey, regionBounds } from '../../../core/grid/rect';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { cellSet } from '../../../core/grid/grids';
import { ELEVATION_MAX, TERRAIN_GRID } from '../../../core/game/profile';
import { CORNER_POS, CORNER_COMPASS, SQUARE_CORNERS, copyCorners } from '../../../core/model/corners';
import { computeLockedCorners } from '../../../core/domain/edge-cut/trim-lock';
import { validateCut } from '../../../core/domain/edge-cut/cut-validator';
import {
  CANONICAL_ROAD_STATES, ROTATION_TO_CONN, canonicalToActual, countRoadNeighbors, detectRoadConn, matchCanonicalRoadState,
  roadStateCuts, roadStateWithCuts, type RoadConnSide, type RoadCutKind,
} from '../../../core/domain/edge-cut/road-cut-states';
import type { RoadLookup } from '../../../core/domain/edge-cut/road-lookup';
import { roadLookup } from '../../../state/objects/object-index';
import { doorstepTerrain } from '../../../state/objects/object-geometry';
import { clearingPlan, lockedObjectCells } from '../../../tools/macros';
import { edgeCutGeneratedTerrain } from '../../../tools/trim';
import { clearBorderNote, clipBuildable, clipPaintable, clipOccupied, occupiedNote, offZoneError, offZoneNote, resolveCells, restingWholly, terrainUnder } from '../cells';
import { argError, geometryError } from '../feedback';
import { cellsOrRect, smoothEdges, PAINT_TERRAINS, TRIM_STYLES } from '../geometry';
import { bool, int, obj, oneOf, req } from '../schema';
import { defineTool } from '../spec';
import { runStroke } from '../stroke';
import { clearingCommands } from './skirt';
import { TOOL_LIMITS } from '../defaults';
import { zoneArea, zoneArg } from './zone-area';
import { BUILDABLE_ZONES, lockedNote } from '../reading/game-terms';

const RECT_CALL = 'shape: "rect", x1: 10, y1: 10, x2: 20, y2: 18';

export const paintTerrainTool = defineTool({
  description: `Paint mountain or water under the cells of a shape given as flat coordinates: shape "rect" with x1,y1,x2,y2, "circle", or "picture" (rows of text) for any outline, such as a terrace with bays and spurs or a crescent round a pool. The terrain lies under exactly those cells and reaches half a cell past them on every side, so it is centred where the same rectangle of objects would be; the cells touching it rest partly on it, and the result names the nearest clear ones. For a pond on flat ${BUILDABLE_ZONES}, paint water at elevation 0 only: surrounding ${BUILDABLE_ZONES} contains it; no mountain rim is needed. Mountain auto-builds support tiers 1..elevation (give only the FINAL elevation; mountain elevation ${CLEARING_ELEVATION} clears terrain). Elevated water needs supporting terrain and enclosing banks before this call finishes. Read partial results before continuing.`,
  input: obj({
    ...cellsOrRect,
    ...zoneArg,
    terrain: req(oneOf([...PAINT_TERRAINS])),
    elevation: req(int({ min: 0, max: ELEVATION_MAX, description: 'The final elevation; the game numbers this layer elevation + 1.' })),
    smooth: smoothEdges('Auto-trim the painted edges (rounded chamfer / 45-degree bevel) — use for natural-looking cliffs and banks.'),
  }),
  access: 'write',
  example: `${RECT_CALL}, terrain: "mountain", elevation: 1`,
  run(deps, input) {
    const state = deps.getState();
    const drawn = resolveCells(input, state);
    const zoned = input.zone !== undefined ? zoneArea(state, input.zone, drawn.length ? drawn : undefined) : null;
    if (typeof zoned === 'string') return argError(zoned);
    const asked = zoned ?? drawn;
    if (asked.length === 0) return geometryError(input, 'area');
    if (asked.length > TOOL_LIMITS.paintCells) return argError(`too many cells in one call (max ${TOOL_LIMITS.paintCells}), split the edit into smaller areas.`);
    const { elevation } = input;
    const zoneClip = clipPaintable(terrainUnder(asked, state), state);
    if (zoneClip.cells.length === 0) return offZoneError();
    const { cells } = clipOccupied(zoneClip.cells, state);
    // Counted in the cells the model named: one whose ground was only partly reachable is not done.
    const inZone = restingWholly(asked, zoneClip.cells, state);
    const done = restingWholly(asked, cells, state);
    const offZone = asked.length - inZone, occupied = inZone - done;
    if (cells.length === 0) return argError(`every remaining cell lies under standing objects. Nothing was changed. Inspect the objects; remove them only if the request permits it. ${lockedNote()}`);
    const type = input.terrain === 'water' ? TerrainType.Water : TerrainType.Mountain;
    const commands: Command[] = type === TerrainType.Mountain && elevation > 1
      ? mountainLadder(cells, (c) => c, () => 0, () => elevation)
      : [paintTerrainCommand(cells, type, elevation)];
    const label = type === TerrainType.Water ? 'water' : 'mountain';
    const { smooth } = input;
    return runStroke(
      deps,
      commands,
      () => `${offZone + occupied > 0 ? 'PARTIAL RESULT: ' : ''}Painted ${label} elev ${elevation} under ${done}/${asked.length} requested cell(s)${smooth ? ', edges smoothed' : ''}.${offZone + occupied > 0 ? '' : clearBorderNote(asked, state)}${offZoneNote(offZone)}${occupiedNote(occupied)}`,
      {
        snapshot: cellSet(TERRAIN_GRID, cells),
        // Non-interactive edge-cut (rounds convex tips/steps, fills empty notches).
        // Uses the generated-* path, not applyAutoEdgeCut: the latter needs a full
        // interactive ToolContext + the renderer's reconcile handling, and driving it
        // from a silent agent stroke leaves detached scene nodes (Pixi _parentID null).
        afterApply: smooth
          ? (exec) => edgeCutGeneratedTerrain({ state: deps.getState(), execute: (c: Command) => exec.execute(c) }, cells, smooth)
          : undefined,
      },
    );
  },
});

export const eraseTerrainTool = defineTool({
  description: 'Clear the terrain (mountain/water) under cells back to flat ground; like paint_terrain it reaches half a cell past them on every side. Beside ground that stays, the edge steps down only as the rules need to hold it up, and the result says what it kept.',
  input: obj({ ...cellsOrRect }),
  access: 'write',
  example: RECT_CALL,
  run(deps, input) {
    const state = deps.getState();
    const asked = resolveCells(input, state);
    if (asked.length === 0) return geometryError(input, 'area');
    const zoneClip = clipBuildable(terrainUnder(asked, state), state);
    if (zoneClip.cells.length === 0) return offZoneError();
    // A standing house keeps the ground in front of its door (V-PLACE-DOOR) as it keeps the ground under it.
    const doorsteps = new Set([...state.objects.values()].flatMap((o) => doorstepTerrain(o)).map((t) => cellKey(t.x, t.y)));
    const cells = clipOccupied(zoneClip.cells, state).cells.filter((t) => !doorsteps.has(cellKey(t.x, t.y)));
    if (cells.length === 0) return argError('every remaining cell lies under standing objects or in front of a door; clear_area removes object and terrain together, or aim elsewhere.');
    const inZone = restingWholly(asked, zoneClip.cells, state);
    const done = restingWholly(asked, cells, state);
    const clearing = clearingCommands(state, cells);
    return runStroke(
      deps,
      clearing.commands,
      () => `Erased terrain under ${done} cell(s).${clearing.note}${offZoneNote(asked.length - inZone)}${occupiedNote(inZone - done)}`,
      { snapshot: cellSet(TERRAIN_GRID, cells) },
    );
  },
});

/** A clear above either count asks for explicit demolition intent. */
const DEMOLISH_OBJECTS = 25;
const DEMOLISH_CELLS = 400;

export const clearAreaTool = defineTool({
  description: `Make room: in ONE step, remove every (non-locked) object touching the given cells AND erase the terrain under them back to flat ${BUILDABLE_ZONES} (stepping down at an edge where the ground beyond needs holding up). Use before reshaping an area; to remove objects and keep the terrain, use remove_object. NEVER answer a refused placement by clearing a district you built — fix the exact cells instead. A clear removing more than ${DEMOLISH_OBJECTS} objects or covering more than ${DEMOLISH_CELLS} cells refuses unless demolish:true acknowledges the scale.`,
  input: obj({ ...cellsOrRect, demolish: bool({ description: `Acknowledge a large demolition (over ${DEMOLISH_OBJECTS} objects or ${DEMOLISH_CELLS} cells).` }) }),
  access: 'wide',
  example: RECT_CALL,
  run(deps, input) {
    const state = deps.getState();
    const resolved = resolveCells(input, state);
    if (resolved.length === 0) return geometryError(input, 'area');
    // A locked object survives the clear: the cells it stands on are skipped rather than letting
    // one plaza-shadow cell refuse the stroke.
    const lockedCells = lockedObjectCells(state);
    const asked = resolved.filter((c) => !lockedCells.has(cellKey(c.x, c.y)));
    const underLocked = resolved.length - asked.length;
    if (asked.length === 0) return argError('every remaining cell lies under a locked structure, which a clear cannot touch.');
    const zoneClip = clipBuildable(terrainUnder(asked, state), state);
    if (zoneClip.cells.length === 0) return offZoneError();
    const offZone = asked.length - restingWholly(asked, zoneClip.cells, state);
    const plan = clearingPlan(state, asked, zoneClip.cells);
    const commands: Command[] = plan.removed.map((o) => removeObjectCommand(o));
    const { cells } = plan;
    const removed = commands.length;
    if ((removed > DEMOLISH_OBJECTS || asked.length > DEMOLISH_CELLS) && input.demolish !== true) {
      return {
        isError: true,
        content: `STOP: this would remove ${removed} object(s) over ${asked.length} cell(s) — likely work already built. `
          + 'A refusal is fixed at its own cells, never by clearing the district. If the order genuinely asks for '
          + 'demolition at this scale, call again with demolish: true; otherwise clear only the exact cells you need.',
      };
    }
    const flattening = clearingCommands(state, cells);
    commands.push(...flattening.commands);
    const skipped = underLocked > 0 ? ` ${underLocked} cell(s) under a locked structure were skipped.` : '';
    return runStroke(
      deps,
      commands,
      () => `Cleared ${asked.length} cell(s): removed ${removed} object(s), terrain reset to flat ${BUILDABLE_ZONES}.${flattening.note}${offZoneNote(offZone)}${skipped}`,
      { snapshot: cellSet(TERRAIN_GRID, cells) },
    );
  },
});

type RoadCutStyle = Exclude<(typeof TRIM_STYLES)[number], 'empty'>;
const ROAD_CUT: Record<RoadCutStyle, RoadCutKind | null> = { square: null, fan: 'round', tri: 'direct' };

/**
 * The road state that leaves `road` with corner `idx` of its cell, as it lies on the map, cut to
 * `style` and its other corners as they stand, or null when no road shape is that. A road's stored
 * corners are markers in the frame of its joined side, so the named corner is found through what
 * each state cuts on the map. A previously cut road standing alone can still be reset; its stored
 * rotation identifies the shape. Stored corners that match no state draw whole and count as uncut.
 */
function roadCornerCut(roads: RoadLookup, road: PlacedObject, idx: number, style: RoadCutStyle): { corners: Corners; rotation?: Rotation } | null {
  const cut = ROAD_CUT[style];
  const conn = detectRoadConn(roads, road);
  const wanted = roadStateCuts(matchCanonicalRoadState(road.corners) ?? 0, conn);
  wanted[idx] = cut;
  const state = (side: RoadConnSide): Corners | null => {
    const found = roadStateWithCuts(wanted, side);
    return found === null ? null : copyCorners(CANONICAL_ROAD_STATES[found] ?? SQUARE_CORNERS);
  };
  if (countRoadNeighbors(roads, road) > 0) {
    const corners = state(conn);
    return corners && { corners };
  }
  for (const rotation of [road.rotation, ...ROTATIONS.filter((r) => r !== road.rotation)]) {
    const corners = state(ROTATION_TO_CONN[rotation]);
    if (corners) return { corners, rotation };
  }
  return null;
}

const ROAD_STYLE: Record<RoadCutKind, RoadCutStyle> = { round: 'fan', direct: 'tri' };

/**
 * Why `road` takes no `style` cut at corner `idx` beside the cuts it has, in the tool's own words
 * for corners and styles: the cuts that stand in the way, the requests that land on the road as it
 * is (`lands`), and the way to the cut asked for.
 */
function roadShapeRefusal(
  roads: RoadLookup, road: PlacedObject, asked: { idx: number; style: RoadCutStyle; named: string }, lands: (idx: number, style: RoadCutStyle) => boolean,
): string {
  const corner = CORNER_POS[asked.idx]!;
  const cuts = roadStateCuts(matchCanonicalRoadState(road.corners) ?? 0, detectRoadConn(roads, road));
  const beside = cuts.flatMap((cut, i) => (cut && i !== asked.idx ? [{ corner: CORNER_POS[i]!, style: ROAD_STYLE[cut] }] : []));
  const landing = CORNER_POS.flatMap((pos, i) => (['fan', 'tri'] as const)
    .filter((style) => !(i === asked.idx && style === asked.style) && !(cuts[i] && ROAD_STYLE[cuts[i]] === style) && lands(i, style))
    .map((style) => `${pos} ${style}`));
  return `Road ${asked.named} cannot cut ${corner} to ${asked.style}`
    + ` beside its cut at ${beside.map((b) => `${b.corner} (${b.style})`).join(' and ')}.`
    + (landing.length > 0 ? ` What lands on this road as it is: ${landing.join(', ')}.` : '')
    + ` To cut ${corner} to ${asked.style}, trim ${beside.map((b) => b.corner).join(' and ')} to square first.`;
}

export const trimCornerTool = defineTool({
  description: "Cosmetic corner trim on the terrain under cell x,y: corner names which corner of that cell's ground is cut, so the TL corner of a pond painted under x1,y1..x2,y2 is x1,y1 with corner TL and its BR corner is x2,y2 with corner BR. Style 'fan' (rounded), 'tri' (45-degree bevel), 'square' (reset), 'empty' (cut away).",
  input: obj({
    x: req(int()),
    y: req(int()),
    corner: req(oneOf([...CORNER_POS])),
    layer: oneOf(['terrain', 'road'], { description: "What to trim at that cell (default 'terrain')." }),
    style: req(oneOf([...TRIM_STYLES])),
  }),
  access: 'write',
  example: 'x: 10, y: 10, corner: "TL", style: "fan"',
  run(deps, input) {
    const { corner, style } = input;
    const layer = input.layer ?? 'terrain';
    const state = deps.getState();
    // A road lies on the cell itself; terrain is the piece under that corner of the cell.
    const under = regionBounds(terrainCellsUnder({ x: input.x, y: input.y, w: 1, h: 1 }))!;
    const { x, y } = layer === 'road' ? input : {
      x: corner === 'TL' || corner === 'BL' ? under.x1 : under.x2,
      y: corner === 'TL' || corner === 'TR' ? under.y1 : under.y2,
    };
    const named = `(${input.x},${input.y})`;
    const cell = getCell(state.cells, x, y);
    const roadObj = layer === 'road' ? roadLookup(state)(x, y) ?? undefined : undefined;
    if (layer === 'terrain' && !cell?.terrain) return { isError: true, content: `No terrain under the ${corner} corner of ${named} to trim.` };
    if (layer === 'road' && !roadObj) return { isError: true, content: `No road at ${named} to trim.` };
    // Like the pointer and auto-trim tools, do not add cuts to a road standing alone.
    if (roadObj && (style === 'fan' || style === 'tri') && countRoadNeighbors(roadLookup(state), roadObj) === 0) {
      return { isError: true, content: `Road at ${named} stands alone and cannot be trimmed.` };
    }
    const idx = CORNER_POS.indexOf(corner);
    const roads = roadLookup(state);
    // The persisted CornerTrim value keeps the frozen compass suffix (TL→'tri-NW', same index).
    const value: CornerTrim = style === 'tri' ? (`tri-${CORNER_COMPASS[idx]}` as CornerTrim) : style;
    const before = layer === 'terrain' ? cell?.terrain?.corners : roadObj?.corners;
    const after = copyCorners(before ?? SQUARE_CORNERS);
    after[idx] = value;
    // same gates as the manual edge-cut tool: structural locks (incl. the
    // waterfall-frame policy) and edge-contact validity
    const locked = computeLockedCorners(state, roads, x, y, layer);
    if (value !== 'square' && locked[idx]) {
      return { isError: true, content: `Corner ${corner} of ${named} is structurally locked (interior corner, water boundary, or waterfall frame) — it must stay square.` };
    }
    // A road's cut is judged as it lies on the map, in the validator's own reading of its stored corners.
    const roadKeepsContact = (road: PlacedObject, corners: Corners): boolean =>
      validateCut(state, roads, { x, y }, 'road', canonicalToActual(corners, detectRoadConn(roads, road)));
    // A road's fan and bevel are shapes of the whole cell, found by the corner named. 'empty' is no
    // shape: it stays a marker that draws whole until all four corners carry it, which removes the road.
    const roadCut = !roadObj ? null : style === 'empty' ? { corners: after } : roadCornerCut(roads, roadObj, idx, style);
    if (roadObj && !roadCut && style !== 'empty') {
      const lands = (i: number, as: RoadCutStyle): boolean => {
        const cut = locked[i] ? null : roadCornerCut(roads, roadObj, i, as);
        return !!cut && roadKeepsContact(roadObj, cut.corners);
      };
      return { isError: true, content: roadShapeRefusal(roads, roadObj, { idx, style, named }, lands) };
    }
    if (value !== 'square' && !(roadObj && roadCut ? roadKeepsContact(roadObj, roadCut.corners) : validateCut(state, roads, { x, y }, layer, after))) {
      return { isError: true, content: roadObj
        ? `Road at ${named} cannot take that shape with its current connections.`
        : `Trimming ${corner} of ${named} to ${style} would break edge contact with a neighboring block.` };
    }
    return runStroke(
      deps,
      [roadObj && roadCut ? trimRoadCommand(roadObj, x, y, roadCut.corners, roadCut.rotation) : trimTerrainCommand(x, y, after)],
      () => `Trimmed ${corner} corner of ${named} to ${style}.`,
      // A silhouette-only cut cannot invalidate another cut, so the repair pass is skipped.
      { reconcile: false },
    );
  },
});
