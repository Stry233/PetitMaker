/* Turn a blueprint body clockwise by quarter turns, or mirror it left to right, inside its own frame. */
import { normQuarters, quartersBetween, type Orientation } from '../../core/base/coords';
import { mirrorCorners, turnCorners } from '../../core/model/corners';
import { turnedRoadCorners } from '../../core/domain/edge-cut/road-cut-states';
import type { RoadLookup } from '../../core/domain/edge-cut/road-lookup';
import type { BlueprintBody, BlueprintCell, BlueprintObject } from '../../core/model/blueprint';
import type { PlacedObject } from '../../core/model/types';
import { getCatalogItem } from '../../state/catalog/catalog';
import { getPlacedObjectSize, objectRect } from '../../state/objects/object-geometry';
import { carriedOnTop, seatsOnPartTops } from '../../state/objects/table-top';
import { mirroredFacing, turnedFacing } from '../../core/domain/terrain/facing';

/** `body` turned `quarters` clockwise quarter turns (taken mod 4, negative counts turn back): the
 *  frame's width and height trade, each cell and object moves with it, and corner trims, facings and
 *  spans turn with what carries them. */
export function turnBody(body: BlueprintBody, quarters: number): BlueprintBody {
  let out = body;
  for (let q = normQuarters(quarters); q > 0; q--) out = quarterTurn(out);
  return out;
}

/**
 * The corner cuts each cut object of `body` stores once the body has turned by `o`, by its place in
 * `body.objects`: a road tile's cut turns with the body's tiles joined to it, read among the body's
 * own objects (`turnedRoadCorners`), and one that shows no cut there arrives whole.
 */
function turnedCuts(body: BlueprintBody, o: Orientation): (BlueprintObject['corners'])[] {
  const tiles = new Map<string, PlacedObject>();
  const placed = body.objects.map((b, i): PlacedObject => ({
    id: String(i), catalogId: b.catalogId, position: { x: b.x, y: b.y }, rotation: b.rotation, elevation: 0, ...(b.corners ? { corners: b.corners } : null),
  }));
  for (const tile of placed) if (tile.corners) tiles.set(`${tile.position.x},${tile.position.y}`, tile);
  // Only cut tiles and the tiles of their surface beside them are read, and a cut tile is a road.
  for (const tile of placed) {
    const key = `${tile.position.x},${tile.position.y}`;
    if (!tiles.has(key) && placed.some((cut) => cut.corners && cut.catalogId === tile.catalogId)) tiles.set(key, tile);
  }
  const roads: RoadLookup = (x, y) => tiles.get(`${x},${y}`) ?? null;
  return placed.map((tile) => (tile.corners ? turnedRoadCorners(roads, roads, tile, o) : undefined));
}

/** `o` with the corners `corners`, and none where there are none. */
function withCuts(o: BlueprintObject, corners: BlueprintObject['corners']): BlueprintObject {
  const { corners: _held, ...rest } = o;
  return corners ? { ...rest, corners } : rest;
}

function quarterTurn(body: BlueprintBody): BlueprintBody {
  // The cell grid is (w + 1) by (h + 1) and centred on the frame, so cell (i, j) lands at (h - j, i).
  const cw = body.w + 1, ch = body.h + 1;
  const cells: (BlueprintCell | null)[] = new Array<BlueprintCell | null>(cw * ch).fill(null);
  body.cells.forEach((c, k) => {
    const i = k % cw, j = Math.floor(k / cw);
    cells[i * ch + (ch - 1 - j)] = c && (c.corners ? { ...c, corners: turnCorners(c.corners, 1) } : c);
  });
  const cuts = turnedCuts(body, { quarters: 1 });
  return { w: body.h, h: body.w, cells, objects: body.objects.map((o, i) => withCuts(turnObject(o, body.h), cuts[i])) };
}

/** `body` laid at orientation `o` inside its own frame: mirrored left to right first, then turned. */
export function orientBody(body: BlueprintBody, o: Orientation): BlueprintBody {
  return turnBody(o.mirror ? mirrorBody(body) : body, o.quarters);
}

/** `body` mirrored left to right inside its frame: each terrain column trades places with its mirror,
 *  corner cuts mirrored with it, and each object's footprint moves to its mirror, its facing turned to
 *  the mirrored side (`mirroredFacing`), since the game never mirrors an item's art; a road tile's
 *  cut goes to the mirrored corner (`turnedCuts`). What stands on a table whose top is part of its
 *  footprint keeps its place on that top, which lies where the table's facing puts it. */
function mirrorBody(body: BlueprintBody): BlueprintBody {
  const cw = body.w + 1;
  const cells = body.cells.map((_, k) => {
    const c = body.cells[k - (k % cw) + (cw - 1 - (k % cw))] ?? null;
    return c && (c.corners ? { ...c, corners: mirrorCorners(c.corners) } : c);
  });
  const cuts = turnedCuts(body, { quarters: 0, mirror: true });
  const stood = body.objects.map(standing);
  const seats = seatsOnPartTops(stood);
  const mirrored = body.objects.map((o) => mirrorObject(o, body.w));
  const objects = mirrored.map((o, i) => {
    const table = seats.get(String(i));
    if (!table) return withCuts(o, cuts[i]);
    const to = standing(mirrored[Number(table.id)]!, Number(table.id));
    const { position, rotation } = carriedOnTop(stood[i]!, objectRect(table), objectRect(to), quartersBetween(table.rotation, to.rotation));
    return withCuts({ ...o, x: position.x, y: position.y, rotation }, cuts[i]);
  });
  return { w: body.w, h: body.h, cells, objects };
}

/** A body's object as it stands in the body's frame, under its place in `body.objects` as its id. */
function standing(o: BlueprintObject, i: number): PlacedObject {
  const span = o.spanLength === undefined ? null : { spanLength: o.spanLength };
  return { id: String(i), catalogId: o.catalogId, position: { x: o.x, y: o.y }, rotation: o.rotation, elevation: 0, ...span };
}

function mirrorObject(o: BlueprintObject, frameW: number): BlueprintObject {
  const item = getCatalogItem(o.catalogId);
  const { w } = getPlacedObjectSize(
    { id: '', catalogId: o.catalogId, position: { x: o.x, y: o.y }, rotation: o.rotation, elevation: 0, spanLength: o.spanLength },
    item,
  );
  return {
    ...o,
    x: frameW - o.x - w,
    rotation: mirroredFacing(o.rotation, item),
  };
}

/** `o` after its frame, `frameH` cells tall, turns a quarter clockwise. Its footprint turns whole,
 *  so its top-left anchor shifts by its own height. A facing turns where it means something: a
 *  rotatable item clockwise, a bridge's span axis and a ramp's downhill side as their own rotations
 *  read them. Any other item, an unknown one included, keeps its facing, as a group rotation carries it. */
function turnObject(o: BlueprintObject, frameH: number): BlueprintObject {
  const item = getCatalogItem(o.catalogId);
  const { h } = getPlacedObjectSize(
    { id: '', catalogId: o.catalogId, position: { x: o.x, y: o.y }, rotation: o.rotation, elevation: 0, spanLength: o.spanLength },
    item,
  );
  return {
    ...o,
    x: frameH - o.y - h,
    y: o.x,
    rotation: turnedFacing(o.rotation, item),
  };
}
