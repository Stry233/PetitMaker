/**
 * A placement's ghost: what it lays drawn as the real thing at the ghost's opacity (ground, terrain
 * blocks, road surface) under its footprint outline, the bodies it places as see-through sprites
 * over that, and the body of a turned placement swinging into place.
 */
import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE, gridOffsetPx } from '../../geometry/world';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { objectSpritePose } from '../../draw/object-sprite';
import { poseSprite } from '../../draw/sprite-fit';
import { materialTexture } from '../../draw/road-surface';
import { iconTexture } from '../../draw/icon-texture';
import { cellKey } from '../../../../core/grid/rect';
import { TerrainType, type Corners, type GridState, type PlacedObject } from '../../../../core/model/types';
import type { GhostBlock, GhostPrior, GhostGround, PlacementPaint, TrimmedCell, FlipAxes } from '../../../../tools/pointer/runtime';
import { edgeInsideSide, ghostPlan, trimmedOutline } from '../../../shared/overlay/ghost-geometry';
import { boundaryEdges, groupByGrid, mergeCellSpans, type EdgeSegment } from '../../../../core/grid/cell-spans';
import type { OverlayHost } from './host';
import { cellRect, spanRect, type Shift } from './paint';
import { ghostEdges, ghostFootprint, paintTrimmedCell, strokeEdges, type DrawnGhost } from './ghost-paint';
import { getCell } from '../../../../core/model/grid-model';
import { gridSize } from '../../../../core/grid/grid-convert';
import { GHOST_LOOK, GHOST_LOSS, ghostColor, ghostTint } from '../../../shared/viewport/view-constants';
import { lerpColor } from '../../../../core/base/color';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../../core/game/profile';
import { SQUARE_CORNERS } from '../../../../core/model/corners';
import { getTerrainColor, getZoneColor } from '../../draw/terrain-color';
import { animConfig } from '../../../shared/motion/anim-config';
import { flipScale, groupEase } from '../../../shared/motion/group-arc';
import { isMotionReduced } from '../../../../platform/channels/motion-state';
import { RoadSurfaces } from '../road-surfaces';
import { RoadGhostFrame } from '../../../shared/road/region-cache';
import type { RoadLookup } from '../../../../core/domain/edge-cut/road-lookup';
import { timedBeat } from '../../../shared/viewport/frame-loop';
import { roadLookup } from '../../../../state/objects/object-index';

/** Point a sprite at one object's picture, posed as the object layer poses it (`objectSpritePose`):
 *  the hover-preview ghost, each member of the group drag ghost and a flagged object. Returns false
 *  (and hides `g`) when the object draws no picture (a road, whose surface draws it). `repaint` runs
 *  when the texture loads. */
export function paintItemSprite(g: PIXI.Sprite, obj: PlacedObject, valid: boolean, repaint: () => void): boolean {
  const pose = objectSpritePose(obj, getCatalogItem(obj.catalogId));
  if (!pose) { g.visible = false; return false; }
  const tex = pose.art.kind === 'icon' ? iconTexture(pose.art.icon) : materialTexture(pose.art.pattern, repaint);
  poseSprite(g, pose, tex, { x: obj.position.x * TILE_SIZE, y: obj.position.y * TILE_SIZE }, repaint);
  g.tint = ghostTint(valid);
  return true;
}

/** One road surface layer over the ghost map: its slot, the mask that cuts it and its surfaces. */
interface RoadLayer { slot: PIXI.Container; mask: PIXI.Graphics; surfaces: RoadSurfaces | null }

const roadLayer = (): RoadLayer => ({ slot: new PIXI.Container(), mask: new PIXI.Graphics(), surfaces: null });

export class PlacementGhost {
  /** `map` is the map the overlay stands over, which a road ghost lays its tiles on. */
  constructor(private readonly host: OverlayHost, private readonly map: () => GridState | null) {
    const { own, beside } = this.roadLayers;
    this.laySlot.addChild(beside.slot, own.slot, beside.mask, own.mask, this.blockGraphics);
  }

  /** The host's render request as a value, for callbacks that fire later. */
  private repaint = (): void => this.host.requestRender();

  /** Holds the placement ghost sprite and, above it, the group drag ghost's sprites. */
  readonly placementSlot = new PIXI.Container();
  readonly groupSlot = new PIXI.Container();
  /** What a placement lays, under its outline: the road surface and, over it, the terrain blocks,
   *  the slot carrying the ghost's opacity so overlapping parts never stack it. */
  readonly laySlot = new PIXI.Container();
  private readonly blockGraphics = new PIXI.Graphics();
  /** The road tiles a ghost lays, on the live map's cells in the ghost's frame, for the road surfaces to draw. */
  private roadGhost: GridState | null = null;
  private readonly roadFrame = new RoadGhostFrame();
  /** Where the road ghost's frame stands on the map, in cells. */
  private roadOrigin = { x: 0, y: 0 };
  /** Each road ghost's own object version, so no cache keyed on one mistakes it for another map. */
  private roadGhostVersion = 0;
  /** The lookup the road ghost's surface reads. */
  private roadLookup: RoadLookup | null = null;
  /** Two road surface layers over the same ghost map: the ghost's own, and the tiles it joins. */
  private readonly roadLayers = { own: roadLayer(), beside: roadLayer() };

  private bodySprite: PIXI.Sprite | null = null;

  /** The object's own picture, see-through and tinted when refused: placement previews and object
   *  drags show the thing itself. An object without a picture shows only its footprint. */
  showBody(obj: PlacedObject, valid: boolean): void {
    if (!this.bodySprite) {
      this.bodySprite = new PIXI.Sprite();
      this.bodySprite.alpha = GHOST_LOOK.opacity;
      this.placementSlot.addChild(this.bodySprite);
    }
    paintItemSprite(this.bodySprite, obj, valid, this.repaint);
    this.host.requestRender();
  }

  /** Pool of sprites for the group drag ghost — one per member, reused across pointer moves
   *  (a 40-member drag would otherwise create/destroy 40 sprites on every sample). */
  private groupSprites: PIXI.Sprite[] = [];

  showGroup(members: readonly PlacedObject[], valid: boolean): void {
    while (this.groupSprites.length > members.length) {
      const s = this.groupSprites.pop()!;
      this.groupSlot.removeChild(s);
      s.destroy();
    }
    while (this.groupSprites.length < members.length) {
      const s = new PIXI.Sprite();
      s.alpha = GHOST_LOOK.opacity;
      this.groupSlot.addChild(s);
      this.groupSprites.push(s);
    }
    for (let i = 0; i < members.length; i++) {
      paintItemSprite(this.groupSprites[i]!, members[i]!, valid, this.repaint);
    }
    this.host.requestRender();
  }

  /** Takes the lone body and the group's bodies down. */
  hideBodies(): void {
    if (this.bodySprite) {
      this.bodySprite.visible = false;
      this.host.requestRender();
    }
    if (this.groupSprites.length === 0) return;
    for (const s of this.groupSprites) { this.groupSlot.removeChild(s); s.destroy(); }
    this.groupSprites = [];
    this.host.requestRender();
  }

  /** Takes down what the last placement laid: its blocks and its road surfaces. */
  clearLay(): void {
    this.blockGraphics.clear();
    this.roadLayers.own.slot.visible = false;
    this.roadLayers.beside.slot.visible = false;
  }

  /**
   * Paints the placement of ghost `p`: what it lays drawn as the real thing at the ghost's opacity,
   * and into `g` its footprint washed in the loss red when refused and its outline (a thin light
   * line when valid, the loss red when refused). Bodies arrive separately, as sprites over all of this.
   */
  paint(g: PIXI.Graphics, p: DrawnGhost, paint: PlacementPaint): void {
    const { own, across, trim, spans } = ghostFootprint(p);
    if (paint.ground?.length) this.paintGround(paint.ground, paint.valid);
    if (paint.blocks?.length) this.paintBlocks(paint.blocks, paint.valid);
    if (paint.tiles?.length) this.paintRoads(paint.tiles, paint.valid);
    this.laySlot.alpha = GHOST_LOOK.opacity;
    const shift = gridOffsetPx(p.grid);
    const scale = gridSize(p.grid);
    if (!paint.valid) {
      g.beginFill(GHOST_LOSS, GHOST_LOOK.refusedWash);
      for (const sp of spans) spanRect(g, sp);
      g.endFill();
      for (const t of trim) paintTrimmedCell(g, t, shift, { color: GHOST_LOSS, alpha: GHOST_LOOK.refusedWash });
      for (const [grid, cells] of groupByGrid(across, p.grid)) {
        g.beginFill(GHOST_LOSS, GHOST_LOOK.refusedWash);
        for (const sp of mergeCellSpans(cells.map(({ x, y }) => ({ x, y, grid })))) spanRect(g, sp);
        g.endFill();
      }
    }
    strokePlacementEdges(g, ghostEdges(p, own, trim), shift, scale, paint.valid);
    for (const [grid, cells] of groupByGrid(across, p.grid)) {
      strokePlacementEdges(g, boundaryEdges(cells), gridOffsetPx(grid), gridSize(grid), paint.valid);
    }
  }

  /** Ground a placement turns, in its zone's colour, on the grid zones lie on, under the blocks. */
  private paintGround(ground: readonly GhostGround[], valid: boolean): void {
    const g = this.blockGraphics;
    const byZone = new Map<number, GhostGround[]>();
    for (const c of ground) {
      const group = byZone.get(c.zone);
      if (group) group.push(c); else byZone.set(c.zone, [c]);
    }
    for (const [zone, cells] of byZone) {
      g.beginFill(ghostColor(getZoneColor(zone), valid), 1);
      for (const sp of mergeCellSpans(cells.map(({ x, y }) => ({ x, y, grid: PLACEMENT_GRID })))) spanRect(g, sp);
      g.endFill();
    }
  }

  /** Terrain blocks in their own colours and cuts, square ones merged into spans per colour; a
   *  mountain tier's edge darkened so a first layer reads against the grass. */
  private paintBlocks(blocks: readonly GhostBlock[], valid: boolean, g: PIXI.Graphics = this.blockGraphics): void {
    const shift = gridOffsetPx(TERRAIN_GRID);
    const trimOf = (b: GhostBlock): TrimmedCell | null => (b.terrain.patchOnly || b.terrain.corners?.some((c) => c !== 'square')
      ? ghostPlan([], TERRAIN_GRID, [{ x: b.x, y: b.y, corners: [...b.terrain.corners ?? SQUARE_CORNERS] as Corners, patch: !!b.terrain.patchOnly }]).trim[0]!
      : null);
    const byColor = new Map<number, GhostBlock[]>();
    for (const b of blocks) {
      const color = getTerrainColor(b.terrain.type, b.terrain.elevation);
      const group = byColor.get(color);
      if (group) group.push(b); else byColor.set(color, [b]);
    }
    for (const [color, group] of byColor) {
      const fill = ghostColor(color, valid);
      const square = group.filter((b) => !trimOf(b));
      g.beginFill(fill, 1);
      for (const sp of mergeCellSpans(square.map(({ x, y }) => ({ x, y, grid: TERRAIN_GRID })))) spanRect(g, sp);
      g.endFill();
      for (const b of group) {
        const t = trimOf(b);
        if (t) paintTrimmedCell(g, t, shift, { color: fill, alpha: 1 });
      }
    }
    // Each mountain tier's own rim: the outline of everything at its layer and above, drawn where
    // the cell inside stands at that layer, so a tier's step shows and a hole for a higher one does not.
    const mountains = blocks.filter((b) => b.terrain.type === TerrainType.Mountain);
    const tierAt = new Map(mountains.map((b) => [cellKey(b.x, b.y), b.terrain.elevation]));
    for (const tier of new Set(mountains.map((b) => b.terrain.elevation))) {
      const atLeast = mountains.filter((b) => b.terrain.elevation >= tier);
      const trim = atLeast.map(trimOf).filter((t): t is TrimmedCell => t !== null);
      const edges = trim.length === 0 ? boundaryEdges(atLeast) : trimmedOutline(atLeast, trim);
      const color = ghostColor(getTerrainColor(TerrainType.Mountain, tier), valid);
      g.lineStyle(GHOST_LOOK.blockEdge.width * TILE_SIZE, lerpColor(color, 0x000000, GHOST_LOOK.blockEdge.darken), 1);
      for (const e of edges) insetEdge(g, e, shift, (x, y) => tierAt.get(cellKey(x, y)) === tier);
      g.lineStyle(0);
    }
  }

  /** The turning body of a placement turned a quarter: `blocks`, as the map now holds them, drawn
   *  as the ghost draws terrain and swung in from the pose before the turn on the group rotation's
   *  clock, about `pivot` in placement-grid cells; a flipped one opens out from its mirror across
   *  `flip`'s axes on the flip's clock. Reduced motion draws nothing. */
  readonly turnSlot = new PIXI.Container();
  private stopTurn: (() => void) | null = null;

  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: { x: number; y: number }, sweepDeg: number, flip?: FlipAxes): void {
    if (this.host.disposed || isMotionReduced() || blocks.length === 0) return;
    this.endTurn();
    // The landed cells stand as they were before the placement under the body, which brings the landing with it.
    const under = new PIXI.Graphics();
    this.paintPrior(prior, under);
    this.turnSlot.addChild(under);
    const body = new PIXI.Graphics();
    this.paintBlocks(blocks, true, body);
    const shift = gridOffsetPx(PLACEMENT_GRID);
    const at = { x: pivot.x * TILE_SIZE + shift.x, y: pivot.y * TILE_SIZE + shift.y };
    body.pivot.set(at.x, at.y);
    body.position.set(at.x, at.y);
    this.turnSlot.addChild(body);
    const sweepRad = (sweepDeg * Math.PI) / 180;
    let ended = false;
    const stop = this.host.play(timedBeat(animConfig.groupRotation.durationMs, (t) => {
      if (flip) {
        // Terrain is mirrored for real, so the body takes the signed scale, mirrored back at the start.
        const k = flipScale(groupEase(t));
        body.scale.set(flip.x ? k : 1, flip.y ? k : 1);
      } else {
        body.rotation = -sweepRad * (1 - groupEase(t));
      }
      if (t >= 1) { ended = true; this.endTurn(); }
    }));
    if (!ended) this.stopTurn = stop;
  }

  /** Cells as they stood before a placement, at full strength: terrain through the block paint, bare
   *  ground in its zone's colour. */
  private paintPrior(prior: readonly GhostPrior[], g: PIXI.Graphics): void {
    const terrain = prior.filter((p): p is GhostPrior & GhostBlock => p.terrain !== null);
    for (const p of prior) {
      if (p.terrain) continue;
      const zone = getCell(this.map()?.cells ?? [], p.x, p.y)?.zone;
      g.beginFill(zone === undefined ? 0 : getZoneColor(zone), 1);
      cellRect(g, p.x, p.y, TERRAIN_GRID);
      g.endFill();
    }
    if (terrain.length) this.paintBlocks(terrain, true, g);
  }

  private endTurn(): void {
    this.stopTurn?.();
    this.stopTurn = null;
    for (const child of this.turnSlot.removeChildren()) child.destroy();
    this.repaint();
  }

  /** Road tiles through the road surfaces the map draws, over a copy of the map holding only them. */
  private paintRoads(tiles: readonly PlacedObject[], valid: boolean): void {
    const live = this.map();
    if (!live) return;
    const ghost = this.roadFrame.ghost(live, tiles, --this.roadGhostVersion);
    this.roadGhost = ghost.state;
    this.roadLookup = ghost.roads;
    this.roadOrigin = ghost.origin;
    // A refused ghost is cut to its own tiles to take the tint; the tiles it joins draw again, cut
    // to their cells, in their own colours.
    const cut = !valid && ghost.beside.length > 0;
    this.drawRoadLayer(this.roadLayers.own, ghostTint(valid), cut ? tiles : null);
    this.roadLayers.beside.slot.visible = false;
    if (cut) this.drawRoadLayer(this.roadLayers.beside, ghostTint(true), ghost.beside);
  }

  /** One road layer's surfaces, worn in `tint`, cut to `cells` (the whole surface for null). */
  private drawRoadLayer(layer: RoadLayer, tint: number, cells: readonly PlacedObject[] | null): void {
    layer.surfaces ??= new RoadSurfaces({
      container: () => layer.slot,
      requestRender: this.repaint,
      surfaceContainerFor: () => layer.slot,
      state: () => this.roadGhost,
      roads: (state) => this.roadLookup ?? roadLookup(state),
      origin: () => this.roadOrigin,
    });
    layer.surfaces.flush();
    layer.slot.position.set(this.roadOrigin.x * TILE_SIZE, this.roadOrigin.y * TILE_SIZE);
    // The surfaces' drawings are cached across moves, so the tint is set on every flush.
    const wear = (node: PIXI.DisplayObject): void => {
      if (node instanceof PIXI.Graphics || node instanceof PIXI.Sprite) node.tint = tint;
      if (node instanceof PIXI.Container) for (const child of node.children) wear(child);
    };
    wear(layer.slot);
    layer.mask.clear();
    if (cells) {
      layer.mask.beginFill(0xffffff, 1);
      for (const o of cells) layer.mask.drawRect(o.position.x * TILE_SIZE, o.position.y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      layer.mask.endFill();
    }
    layer.slot.mask = cells ? layer.mask : null;
    layer.slot.visible = true;
  }

  dispose(): void {
    this.stopTurn?.();
    this.stopTurn = null;
  }
}

/** One block edge, inset by half its width into the side `inside` holds, so the footprint outline
 *  drawn over the boundary leaves it showing; skipped when neither side is inside, centred when
 *  both are (a cut corner's diagonal, inside its own cell). */
function insetEdge(g: PIXI.Graphics, e: EdgeSegment, shift: Shift, inside: (x: number, y: number) => boolean): void {
  const half = GHOST_LOOK.blockEdge.width / 2;
  const { nx, ny, ahead, behind } = edgeInsideSide(e, inside);
  if (!ahead && !behind) return;
  const k = ahead === behind ? 0 : ahead ? half : -half;
  g.moveTo((e.ax + nx * k) * TILE_SIZE + shift.x, (e.ay + ny * k) * TILE_SIZE + shift.y);
  g.lineTo((e.bx + nx * k) * TILE_SIZE + shift.x, (e.by + ny * k) * TILE_SIZE + shift.y);
}

/** A placement's outline: a dark halo under a thin light line when valid, the loss red when
 *  refused. `scale` is the side of the edges' grid cells in map cells. */
function strokePlacementEdges(g: PIXI.Graphics, edges: readonly EdgeSegment[], shift: Shift, scale: number, valid: boolean): void {
  const { outline } = GHOST_LOOK;
  const strokes: ReadonlyArray<readonly [number, number, number]> = valid
    ? [[outline.halo, 0x000000, 0.35], [outline.valid, 0xffffff, 0.9]]
    : [[outline.refused, GHOST_LOSS, 1]];
  for (const [width, color, alpha] of strokes) strokeEdges(g, edges, shift, scale, { width: width * TILE_SIZE, color, alpha });
  g.lineStyle(0);
}
