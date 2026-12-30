import { getCatalogItem } from '../../../../state/catalog/catalog';
import { isRamp, isBridge } from '../../../../core/model/catalog/traits';
import * as THREE from 'three';
import { TerrainType, type GridState, type MacroCoord, type PlacedObject } from '../../../../core/model/types';
import type { GhostBlock, GhostCell, GhostPrior, GhostGround, GhostRequest, PlacementGhost, PlacementPaint, TrimmedCell, FlipAxes } from '../../../../tools/pointer/runtime';
import { edgeInsideSide, GHOST_ID, ghostObject, ghostOutline } from '../../../shared/overlay/ghost-geometry';
import { DECAL_LIFT, type DecalMesh } from '../../geometry/overlay/overlay-decals';
import { surfaceHeightAt } from '../../geometry/terrain/pick';
import { GROUND_SLAB_Y, cellCornerWorld, surfaceY, waterSurfaceY } from '../../geometry/coords';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../../core/game/profile';
import { emptyMesh, quad } from '../../geometry/mesh-emit';
import { zoneColor } from '../../draw/palette';
import type { MeshData, ArchetypeKey } from '../../geometry/types';
import { boundaryEdges, spanMembership, type EdgeSegment } from '../../../../core/grid/cell-spans';
import type { GridId } from '../../../../core/grid/grids';
import { objectInstance } from '../../geometry/objects/object-meshes';
import { joinPreviewOf, type JoinPreview } from '../../../../state/objects/fence-joins';
import { groupModelGeometry } from '../../models/build-model';
import { loadModels, missingModels } from '../../models/registry';
import { archetypeGeometry } from '../../models/object-archetypes';
import type { OverlayHost3D } from './host';
import { toGeometry, toPlainGeometry } from '../../draw/mesh-upload';
import { GHOST_LOOK, GHOST_LOSS, ghostTint } from '../../../shared/viewport/view-constants';
import { getCell, scratchWithTerrain } from '../../../../core/model/grid-model';
import { buildCellBlocks } from '../../geometry/terrain/terrain-geometry';
import { animConfig } from '../../../shared/motion/anim-config';
import { flipScale, groupEase } from '../../../shared/motion/group-arc';
import { isMotionReduced } from '../../../../platform/channels/motion-state';
import { ribbonStrips } from '../../geometry/overlay/ink-path';
import { RoadSurfaces3D } from '../road-surfaces';
import { RoadGhostFrame } from '../../../shared/road/region-cache';
import { clipMeshToRects, type GroundRect } from '../../geometry/overlay/mesh-clip';
import type { RoadLookup } from '../../../../core/domain/edge-cut/road-lookup';
import { roadLookup } from '../../../../state/objects/object-index';

/** Ghost depth and colour occupy orders 1 and 2. Ordinary decals stay at 0 so the
 *  pre-pass cannot erase them. Move previews use the solid scene instances. */
const GHOST_DEPTH_ORDER = 1;
const GHOST_COLOR_ORDER = 2;

/** A placement ghost's materials, one per state, kept for the overlay's life: a ghost repaints on
 *  every pointer move, and a material made per move is a program link per move. */
function ghostMaterial(color: number, vertexColors: boolean): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    vertexColors, flatShading: true, side: THREE.DoubleSide, transparent: true, opacity: GHOST_LOOK.opacity, depthWrite: false,
  });
  mat.color.setHex(color).convertSRGBToLinear();
  return mat;
}

/** How far a water block's ghost rises from the recessed waterline the mesher draws it at to the
 *  ground the water fills, which the map still holds and would hide it under. */
const WATER_GHOST_RISE = surfaceY(0) - waterSurfaceY(0) + DECAL_LIFT;

/** The terrain mesher's block layers a ghost draws, in lay-mesh slot order. */
const BLOCK_LAYERS = ['solid', 'water', 'fall'] as const;
/** The lay-mesh slot of turned ground, after the block layers. */
const GROUND_SLOT = BLOCK_LAYERS.length;

/** Holds the geometry of a lay mesh that is down; never drawn, so never uploaded or disposed. */
const NO_GEOMETRY = new THREE.BufferGeometry();
const NO_LAYERS: ReadonlySet<number> = new Set();

/**
 * Placement ghosts: what a placement lays drawn as the real thing at the ghost's opacity (terrain
 * blocks through the terrain mesher, road tiles through the road surfaces, item models standing
 * over their footprints), a refused one tinted and washed in the loss red, each outlined round its
 * footprint; and the turning body of a placement turned a quarter.
 */
export class PlacementGhost3D {
  constructor(private readonly host: OverlayHost3D) {}

  /** A refused placement's wash over its footprint, in the overlay's shared fill material. */
  private refusedWash: THREE.Mesh | null = null;

  /* ── item bodies ─────────────────────────────────────────────────────────── */

  private placementGhost: THREE.Mesh | null = null;
  /** Pool of bodies for the group ghost — one per member, reused across pointer moves so a
   *  40-member drag doesn't allocate/dispose 40 meshes per sample. */
  private groupGhosts: THREE.Mesh[] = [];
  /** Repaints the bodies last shown, once a model they waited for arrives; null when none show. */
  private shownBodies: (() => void) | null = null;
  /** The models a body waits for, each asked for once while it is on its way. */
  private readonly awaiting = new Set<string>();
  /** Whether the placed fences show as the bodies shown would leave them. */
  private joinsShown = false;

  /** The hovered item's own model, translucent and tinted when refused, standing at the hover cell
   *  over the footprint outline. */
  showPlacementGhost(ghost: PlacementGhost, valid: boolean): void {
    this.shownBodies = () => this.showPlacementGhost(ghost, valid);
    this.placementGhost ??= this.makeGhostBody();
    const obj = ghostObject(ghost, GHOST_ID);
    const preview = this.showJoins([obj], valid);
    if (!this.paintGhostMesh(this.placementGhost, obj, preview, valid)) {
      this.dropPlacementGhost();
    }
    this.host.requestRender();
  }

  showGroupPlacementGhost(members: readonly PlacementGhost[], valid: boolean, onBuilt = false, moves?: readonly string[]): void {
    this.shownBodies = () => this.showGroupPlacementGhost(members, valid, onBuilt, moves);
    while (this.groupGhosts.length > members.length) {
      this.host.group.remove(this.groupGhosts.pop()!);
    }
    while (this.groupGhosts.length < members.length) {
      this.groupGhosts.push(this.makeGhostBody());
    }
    // Each member under its own id, so the members join each other as well as the map's fences; the
    // objects it moves are gone from where they stand.
    const objs = members.map((mem, i) => ghostObject(mem, `${GHOST_ID}${i}`));
    const preview = this.showJoins(objs, valid, moves);
    objs.forEach((obj, i) => { this.groupGhosts[i]!.visible = this.paintGhostMesh(this.groupGhosts[i]!, obj, preview, valid, onBuilt); });
    this.host.requestRender();
  }

  /** Hide the placement and group ghost bodies, and show the placed fences as they stand. */
  hideBodies(): void {
    this.shownBodies = null;
    this.dropPlacementGhost();
    this.clearGroupPlacementGhost();
    this.showJoins([], false);
  }

  /** Shows the placed fences as placing `objs` and taking up `moves` would leave them when the
   *  placement is `valid` (a refused one gives them nothing), and returns the preview for the bodies'
   *  own shapes either way. */
  private showJoins(objs: readonly PlacedObject[], valid: boolean, moves: readonly string[] = []): JoinPreview | undefined {
    const preview = objs.length || moves.length ? joinPreviewOf(this.host.liveState(), objs, moves) : null;
    const shown = valid ? preview : null;
    // Only a preview this ghost showed is taken back: a move preview, which hides the bodies on
    // every frame, owns the placed fences while it runs.
    if (shown || this.joinsShown) this.host.previewJoins(shown);
    this.joinsShown = !!shown;
    return preview ?? undefined;
  }

  /** Whether `catalogId`'s model is in; if not, its fetch starts and the bodies shown then repaint
   *  when it lands, standing over the footprint outline until then. */
  private modelIn(catalogId: string): boolean {
    if (missingModels([catalogId]).length === 0) return true;
    if (!this.awaiting.has(catalogId)) {
      this.awaiting.add(catalogId);
      const landed = (): void => { this.awaiting.delete(catalogId); };
      void loadModels([catalogId]).then(() => { landed(); this.shownBodies?.(); }, landed);
    }
    return false;
  }

  /** A body's colour pass: a model's own vertex colours, or an archetype's colour, as `valid` draws them. */
  private bodyMaterial(valid: boolean, rgb: readonly [number, number, number] | null): THREE.MeshLambertMaterial {
    if (!rgb) return this.host.mats.cached(`model:${valid}`, () => ghostMaterial(ghostTint(valid), true));
    const hex = new THREE.Color(rgb[0], rgb[1], rgb[2]).getHex();
    return this.host.mats.cached(`body:${hex}:${valid}`, () => {
      const mat = ghostMaterial(0xffffff, false);
      mat.color.setRGB(rgb[0], rgb[1], rgb[2]).lerp(new THREE.Color().setHex(GHOST_LOSS).convertSRGBToLinear(), valid ? 0 : GHOST_LOOK.refusedTint);
      return mat;
    });
  }

  /** The pre-pass material: writes depth, no colour. `transparent` keeps it in the transparent
   *  queue, where renderOrder decides its place rather than the opaque queue's front-to-back z —
   *  the opaque queue runs before every decal and would punch the wash out from under a body. */
  private ghostDepthMaterial(): THREE.MeshBasicMaterial {
    return this.host.mats.cached('ghost-depth', () => new THREE.MeshBasicMaterial({
      transparent: true, colorWrite: false, depthWrite: true, side: THREE.DoubleSide,
    }));
  }

  /** One ghost body, added to the overlay group. */
  private makeGhostBody(): THREE.Mesh {
    const mesh = bodyMesh(new THREE.BufferGeometry(), this.bodyMaterial(true, null), this.ghostDepthMaterial());
    this.host.group.add(mesh);
    return mesh;
  }

  /** Resolve `obj`'s body onto ghost body `m`, a fence in the shape `preview` gives it. Returns false
   *  (and hides `m`) when the item has no instanced/modeled body — the caller then falls back to
   *  just the footprint. Shared by the single hover ghost and each member of the group ghost. */
  private paintGhostMesh(m: THREE.Mesh, obj: PlacedObject, preview: JoinPreview | undefined, valid: boolean, onBuilt = false): boolean {
    const { catalogId, elevation } = obj;
    if (!this.modelIn(catalogId)) return false;
    const resolved = objectInstance(this.host.state(), obj, { on: this.host.liveState(), preview });
    if (!resolved) return false;
    const isModel = resolved.groupKey.startsWith('m:');
    const geo = isModel ? groupModelGeometry(resolved.groupKey, this.host.modelQuality()) : archetypeGeometry(resolved.groupKey.slice(2) as ArchetypeKey);
    if (!geo) return false;
    setBodyGeometry(m, geo); // shared caches own the geometry — never disposed here
    const item = getCatalogItem(catalogId);
    const inst = resolved.inst;
    m.material = this.bodyMaterial(valid, isModel ? null : inst.color);
    // A body on terrain the same ghost builds stands on that terrain, which the map does not hold yet;
    // a ramp or a bridge already stands at its own elevation.
    const standsAt = onBuilt && !isRamp(item) && !isBridge(item) ? surfaceY(elevation) : inst.y;
    m.position.set(inst.x, standsAt, inst.z);
    m.rotation.set(0, inst.rotationY, 0);
    m.scale.set(inst.scaleX, inst.scaleY, inst.scaleZ);
    m.visible = true;
    return true;
  }

  private dropPlacementGhost(): void {
    if (!this.placementGhost) return;
    this.placementGhost.visible = false;
    this.host.requestRender();
  }

  private clearGroupPlacementGhost(): void {
    if (this.groupGhosts.length === 0) return;
    for (const b of this.groupGhosts) this.host.group.remove(b);
    this.groupGhosts = [];
    this.host.requestRender();
  }

  /* ── what a placement lays ───────────────────────────────────────────────── */

  /** The lay meshes (solid, water, waterfall blocks and turned ground), reused across moves; their geometry is the
   *  ghost's own, rebuilt per flush. */
  private blockMeshes: (THREE.Mesh | undefined)[] = [];
  /** The road surfaces each road ghost look draws through (`roadSurfaces`), each with its own materials. */
  private roads: { valid?: RoadSurfaces3D; refused?: RoadSurfaces3D } = {};
  /** The outline ribbons, rebuilt per flush. */
  private outline: THREE.Mesh[] = [];
  /** Each road ghost's own object version, so no cache keyed on one mistakes it for another map. */
  private roadGhostVersion = 0;
  /** The lookup the last road ghost's surfaces read. */
  private roadLookup: RoadLookup | undefined;
  private readonly roadFrame = new RoadGhostFrame();
  /** Where the last road ghost's frame stands on the map, in cells. */
  private roadOrigin = { x: 0, y: 0 };
  /** The cells the last road ghost's surfaces are cut to, its own tiles'; null where no road of the
   *  map stands round them, so the surfaces hold nothing else. */
  private roadCells: GroundRect[] | null = null;

  /**
   * What a placement lays, as the real thing: its blocks through the terrain mesher over a scratch
   * of the map holding them, its road tiles through the road surfaces; when refused, the footprint
   * washed in the loss red; and its outline, at the height each edge's cell will stand at.
   */
  lay(
    pending: Exclude<GhostRequest, { kind: 'clear' }>, paint: PlacementPaint,
    parts: { cells: readonly MacroCoord[]; across: readonly [GridId, GhostCell[]][]; trim: readonly TrimmedCell[]; footprint: () => DecalMesh },
  ): void {
    const live = this.host.state();
    if (paint.ground?.length) this.paintGround(live, paint.ground, paint.valid);
    const built = paint.blocks?.length ? this.paintBlocks(live, paint.blocks, paint.valid) : live;
    if (paint.tiles?.length) this.paintRoads(live, paint.tiles, paint.valid);
    if (!paint.valid) {
      const data = parts.footprint();
      if (data.positions.length) {
        const mesh = new THREE.Mesh(toPlainGeometry(data), this.host.mats.fill(GHOST_LOSS, GHOST_LOOK.refusedWash));
        this.host.group.add(mesh);
        this.refusedWash = mesh;
      }
    }
    // An edge stands at the taller of the map and what the ghost builds there, read just inside it.
    const height = (wx: number, wz: number): number => Math.max(surfaceHeightAt(live, wx, wz), surfaceHeightAt(built, wx, wz));
    const own = pending.kind === 'spans'
      ? { edges: ghostOutline({ spans: pending.spans }, parts.trim), inside: spanMembership(pending.spans) }
      : { edges: ghostOutline({ cells: parts.cells }, parts.trim), inside: memberOf(parts.cells) };
    const paths = edgePaths(live, own.edges, pending.grid, own.inside, pending.grid === TERRAIN_GRID ? onFillets(built, height) : height);
    for (const [grid, part] of parts.across) paths.push(...edgePaths(live, boundaryEdges(part), grid, memberOf(part), height));
    const { outline } = GHOST_LOOK;
    const strokes: ReadonlyArray<readonly [number, number, number]> = paint.valid
      ? [[outline.halo, 0x000000, 0.35], [outline.valid, 0xffffff, 0.9]]
      : [[outline.refused, GHOST_LOSS, 1]];
    // Ahead of the bodies' depth pre-pass, so the outline shows through a translucent model; the
    // two strokes tie on order and depth, so they draw in creation order, the core over the halo.
    for (const [width, color, alpha] of strokes) {
      const ribbon = ribbonStrips(paths, width);
      if (!ribbon) continue;
      const mesh = new THREE.Mesh(toPlainGeometry(ribbon), this.host.mats.fill(color, alpha));
      this.host.group.add(mesh);
      this.outline.push(mesh);
    }
  }

  /** Take down what the last placement laid, its refused wash and its outline. */
  drop(): void {
    for (const mesh of this.blockMeshes) {
      if (!mesh?.parent) continue;
      this.host.group.remove(mesh);
      mesh.geometry.dispose();
      setBodyGeometry(mesh, NO_GEOMETRY);
    }
    for (const roads of Object.values(this.roads)) roads.clear();
    for (const mesh of this.outline) {
      this.host.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.outline = [];
    if (this.refusedWash) {
      this.host.group.remove(this.refusedWash);
      this.refusedWash.geometry.dispose();
      this.refusedWash = null;
    }
  }

  /** Terrain blocks' paint: the mesher's own colours, through a depth test that loses every tie, so
   *  a face the map already draws in the same place (a column's lower strata) keeps the map's. */
  private blockMaterial(valid: boolean): THREE.MeshLambertMaterial {
    return this.host.mats.cached(`block:${valid}`, () => {
      const mat = ghostMaterial(ghostTint(valid), true);
      mat.depthFunc = THREE.LessDepth;
      return mat;
    });
  }

  /** Terrain blocks' pre-pass: writes depth pushed back a hair, so the colour pass still draws the
   *  body's nearest surface while it loses every tie with the map's own faces (`blockMaterial`), and
   *  every face behind that surface, a back wall or a block behind another, draws nothing. */
  private blockDepthMaterial(): THREE.MeshBasicMaterial {
    return this.host.mats.cached('block-depth', () => new THREE.MeshBasicMaterial({
      transparent: true, colorWrite: false, depthWrite: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    }));
  }

  /** The blocks through the terrain mesher, read against the map with the blocks laid on a scratch
   *  of it, which it returns. */
  private paintBlocks(live: GridState, blocks: readonly GhostBlock[], valid: boolean): GridState {
    const mat = this.blockMaterial(valid);
    return layBlocks(live, blocks, (data, slot, y) => this.showLayMesh(slot, data, mat, y));
  }

  /** One of the lay meshes (solid, water, waterfall, ground), its geometry this flush's, at `y`. */
  private showLayMesh(slot: number, data: MeshData, mat: THREE.Material, y: number): void {
    if (!data.positions.length) return;
    let mesh = this.blockMeshes[slot];
    if (!mesh) {
      mesh = bodyMesh(NO_GEOMETRY, mat, this.blockDepthMaterial());
      this.blockMeshes[slot] = mesh;
    }
    setBodyGeometry(mesh, toGeometry(data, 'placement ghost'));
    mesh.material = mat;
    mesh.position.y = y;
    this.host.group.add(mesh);
  }

  /** Ground a placement turns, as the land slab in its zone's colour, on the grid zones lie on. */
  private paintGround(live: GridState, ground: readonly GhostGround[], valid: boolean): void {
    const data = emptyMesh();
    const { width, height } = live.template;
    for (const g of ground) {
      const { x, z } = cellCornerWorld(g.x, g.y, width, height, PLACEMENT_GRID);
      quad(data, [[x, GROUND_SLAB_Y, z], [x, GROUND_SLAB_Y, z + 1], [x + 1, GROUND_SLAB_Y, z + 1], [x + 1, GROUND_SLAB_Y, z]], zoneColor(g.zone));
    }
    this.showLayMesh(GROUND_SLOT, data, this.blockMaterial(valid), DECAL_LIFT);
  }

  /** The road surfaces one look draws through, cut to the ghost's own cells (`roadCells`). */
  private roadSurfaces(key: 'valid' | 'refused'): RoadSurfaces3D {
    const tint = ghostTint(key === 'valid');
    return this.roads[key] ??= new RoadSurfaces3D({
      scene: this.host.group, state: () => this.host.state(), hiddenLayers: () => NO_LAYERS,
      maxAnisotropy: () => 1, disposed: () => false, requestRender: () => this.host.requestRender(),
      rebuildOwed: () => this.host.requestRender(),
      roads: (state) => this.roadLookup ?? roadLookup(state),
      origin: () => this.roadOrigin,
      clip: (mesh: MeshData) => (this.roadCells ? clipMeshToRects(mesh, this.roadCells) : mesh),
      paint: (mat) => {
        mat.opacity = GHOST_LOOK.opacity;
        mat.color.multiply(new THREE.Color().setHex(tint).convertSRGBToLinear());
      },
    });
  }

  /** The road tiles through the road surfaces the map draws, shaped by the roads round them and
   *  cut to their own cells: those roads stay as the map draws them. */
  private paintRoads(live: GridState, tiles: readonly PlacedObject[], valid: boolean): void {
    const ghost = this.roadFrame.ghost(live, tiles, --this.roadGhostVersion);
    this.roadLookup = ghost.roads;
    this.roadOrigin = ghost.origin;
    const { width, height } = live.template;
    this.roadCells = ghost.beside.length === 0 ? null : tiles.map((o): GroundRect => {
      const { x, z } = cellCornerWorld(o.position.x, o.position.y, width, height, PLACEMENT_GRID);
      return { x0: x, z0: z, x1: x + 1, z1: z + 1 };
    });
    this.roadSurfaces(valid ? 'valid' : 'refused').rebuild(undefined, ghost.state);
  }

  /* ── a placement turned a quarter ────────────────────────────────────────── */

  private turning: { body: THREE.Group; born: number; sweepRad: number; flip: FlipAxes | undefined; release: (() => void) | undefined } | null = null;

  /** The turning body of a placement turned a quarter: `blocks`, as the map now holds them, through the
   *  terrain mesher as the ghost draws them, swung in from the pose before the turn about `pivot` (cells
   *  of the placement grid) on the group rotation's clock; a flipped one opens out from its mirror
   *  across `flip`'s axes on the flip's clock. Reduced motion draws nothing. */
  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: MacroCoord, sweepDeg: number, flip?: FlipAxes): void {
    if (isMotionReduced() || blocks.length === 0) return;
    this.endTurn();
    const live = this.host.state();
    const { width, height } = live.template;
    const centre = cellCornerWorld(pivot.x, pivot.y, width, height, PLACEMENT_GRID);
    const body = new THREE.Group();
    body.position.set(centre.x, 0, centre.z);
    const mat = this.blockMaterial(true);
    layBlocks(live, blocks, (data, _slot, y) => {
      if (!data.positions.length) return;
      const mesh = bodyMesh(toGeometry(data, 'turning body'), mat, this.blockDepthMaterial());
      mesh.position.set(-centre.x, y, -centre.z);
      body.add(mesh);
    });
    this.host.group.add(body);
    // The landed cells show as they stood before the placement until the turn ends.
    this.turning = { body, born: performance.now(), sweepRad: (sweepDeg * Math.PI) / 180, flip, release: this.host.holdTerrain(prior) };
    this.host.requestRender();
  }

  /** Advances the turning body; true while it runs. */
  tickTurn(): boolean {
    const turn = this.turning;
    if (!turn) return false;
    const t = Math.min((performance.now() - turn.born) / animConfig.groupRotation.durationMs, 1);
    if (turn.flip) {
      // Terrain is mirrored for real, so the body takes the signed scale (three flips the face winding of a mirrored body).
      const k = flipScale(groupEase(t));
      turn.body.scale.set(turn.flip.x ? k : 1, 1, turn.flip.y ? k : 1);
    } else {
      turn.body.rotation.y = turn.sweepRad * (1 - groupEase(t));
    }
    if (t >= 1) { this.endTurn(); return false; }
    return true;
  }

  private endTurn(): void {
    if (!this.turning) return;
    const { body, release } = this.turning;
    release?.();
    this.host.group.remove(body);
    for (const mesh of body.children) (mesh as THREE.Mesh).geometry.dispose();
    this.turning = null;
    this.host.requestRender();
  }

  dispose(): void {
    this.shownBodies = null;
    this.showJoins([], false);
    this.drop();
    if (this.placementGhost) {
      this.host.group.remove(this.placementGhost);
      this.placementGhost = null;
    }
    this.endTurn();
    for (const roads of Object.values(this.roads)) roads.dispose();
    this.roads = {};
  }
}

/** `blocks` laid on a scratch of `live`, which it returns, and meshed as a ghost draws them: each of
 *  the mesher's layers handed to `each` with its slot and the height it stands at, water risen to
 *  the ground it fills. */
function layBlocks(
  live: GridState, blocks: readonly GhostBlock[], each: (data: MeshData, slot: number, y: number) => void,
): GridState {
  const built = scratchWithTerrain(live, blocks);
  const meshes = buildCellBlocks(built, blocks);
  BLOCK_LAYERS.forEach((layer, slot) => each(meshes[layer], slot, slot === 0 ? 0 : WATER_GHOST_RISE));
  return built;
}

/** A ghost body's mesh at the colour order, with its depth pre-pass as a child sharing its
 *  geometry, so a single transform drives both and hiding the body hides its depth with it. */
function bodyMesh(geo: THREE.BufferGeometry, mat: THREE.Material, depthMat: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = GHOST_COLOR_ORDER;
  const depth = new THREE.Mesh(geo, depthMat);
  depth.renderOrder = GHOST_DEPTH_ORDER;
  mesh.add(depth);
  return mesh;
}

/** `geo` on a ghost body's mesh and on its depth pre-pass. */
function setBodyGeometry(mesh: THREE.Mesh, geo: THREE.BufferGeometry): void {
  mesh.geometry = geo;
  for (const child of mesh.children) (child as THREE.Mesh).geometry = geo;
}

/** Membership of `cells`, for an outline to find the inside of its edges. */
function memberOf(cells: readonly { x: number; y: number }[]): (x: number, y: number) => boolean {
  return spanMembership(cells.map((c) => ({ x: c.x, y: c.y, w: 1 })));
}

/** The height an outline edge stands at: the world point a quarter cell inside it, and the cell it bounds. */
type EdgeHeight = (wx: number, wz: number, cell: MacroCoord) => number;

/** `height`, but on a cell of `state` that holds a fillet the fillet's own top: a round one is thinner than a
 *  quarter cell, so a point that far inside its edge lies beside it. */
function onFillets(state: GridState, height: EdgeHeight): EdgeHeight {
  return (wx, wz, cell) => {
    const t = getCell(state.cells, cell.x, cell.y)?.terrain;
    if (!t?.patchOnly) return height(wx, wz, cell);
    return t.type === TerrainType.Water ? waterSurfaceY(t.elevation) : surfaceY(t.elevation);
  };
}

/**
 * Outline edges on `grid` as draped world paths, one per edge: each at `height` read a quarter cell
 * inside it, on whichever side `inside` holds (a cut corner's diagonal lies within one cell, so
 * either side reads it).
 */
function edgePaths(
  state: GridState, edges: readonly EdgeSegment[], grid: GridId, inside: (x: number, y: number) => boolean,
  height: EdgeHeight,
): Array<Array<[number, number, number]>> {
  const { width, height: mapH } = state.template;
  const world = (x: number, y: number) => cellCornerWorld(x, y, width, mapH, grid);
  return edges.map((e) => {
    const { nx, ny, ahead } = edgeInsideSide(e, inside);
    const toward = ahead ? 0.25 : -0.25;
    const mx = (e.ax + e.bx) / 2, my = (e.ay + e.by) / 2;
    const cut = e.ax !== e.bx && e.ay !== e.by;   // inside a cell, not along its side
    const into = cut ? 0 : toward;
    const at = world(mx + nx * toward, my + ny * toward);
    const y = height(at.x, at.z, { x: Math.floor(mx + nx * into), y: Math.floor(my + ny * into) }) + DECAL_LIFT * 2;
    const a = world(e.ax, e.ay), b = world(e.bx, e.by);
    return [[a.x, y, a.z], [b.x, y, b.z]];
  });
}
