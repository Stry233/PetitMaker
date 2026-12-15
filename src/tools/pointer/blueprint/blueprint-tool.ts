/*
 * The pointer tool for an armed blueprint: its ghost under the pointer, held by the frame's centre
 * cell as the placer holds a footprint, and a press laying it there at its turn and flip on the surface
 * under it.
 * With nothing armed it stands down as the Hand tool does.
 */
import type { Stroke } from '../../../core/commands/command-executor';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { placeObjectCommand } from '../../../core/model/command-build';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';
import { bodyCells } from '../../../core/grid/footprint';
import { gridCell, mixedCellSet, type GridCell, type GridCellRef, type MapPoint } from '../../../core/grid/grids';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../core/game/profile';
import { objectRect } from '../../../state/object-geometry';
import { ToolType } from '../../../state/editing/vocabulary';
import type { ToolArming } from '../../../state/editing/arming';
import type { CursorId } from '../../../assets/cursors/cursor-spec';
import { placeBlueprint, previewBlueprint, type BlueprintPlacement, type BlueprintPreview } from '../../blueprint/place';
import type { Tool, ToolContext } from '../runtime/types';
import type { ToolOverlay } from '../runtime/view-seam';
import type { BlueprintChannel } from './channel';
import { ghostParts } from '../runtime/placement-ghost';
import { HoverMemo } from '../runtime/hover-memo';
import type { TrimmedCell } from '../../trim/trim-preview';
import { SQUARE_CORNERS, isSquareCorners } from '../../../core/model/corners';
import type { BeadDesign } from '../../../core/model/bead-design';
import { piece, writable } from '../../generation/stencil/stencil-lay';

type BlueprintContext = ToolContext & BlueprintChannel;

/** Blueprints and bead charts use the same centre-cell grip. */
function anchoredAt(cell: MacroCoord, w: number, h: number): MacroCoord {
  return { x: cell.x - Math.floor((w - 1) / 2), y: cell.y - Math.floor((h - 1) / 2) };
}

/** The placement a pointer at `cell` asks for under `arming`: the frame's top-left set so its centre
 *  cell (left of or above the middle on an even side) is `cell`; null with nothing armed. */
function placementAt(cell: MacroCoord, arming: ToolArming): BlueprintPlacement | null {
  const { body, quarters, mirror } = arming.blueprint;
  if (!body) return null;
  const [w, h] = quarters % 2 === 0 ? [body.w, body.h] : [body.h, body.w];
  return { at: anchoredAt(cell, w, h), quarters, ...(mirror ? { mirror } : null) };
}

/** Each bead is one independent road placement. Keep the catalog material and check the same
 * ground and command rules as the live placement, without writing to the map on hover. */
function previewBeads(ctx: BlueprintContext, design: BeadDesign, origin: MacroCoord, base: number): BlueprintPreview {
  const objects: PlacedObject[] = [], skippedObjects: PlacedObject[] = [];
  design.cells.forEach((bead, i) => {
    if (!bead) return;
    const at = { x: origin.x + i % design.width, y: origin.y + Math.floor(i / design.width) };
    const object = piece(ctx.state, undefined, bead.catalogId, at, `bead-ghost-${i}`);
    const accepted = writable(ctx.state, at.x, at.y) && ctx.validateCommand(placeObjectCommand(object)).length === 0;
    (accepted ? objects : skippedObjects).push(object);
  });
  return { cells: [], terrain: [], blocked: [], objects, skippedObjects, base };
}

/** Draws what `preview` would lay: its terrain as blocks on the terrain grid, outlined in the shape
 *  each cell lands in; the cells it will skip in the loss tint; its road tiles as their surface and
 *  its other objects as bodies standing on that terrain over their footprints. Where it would lay
 *  nothing, all of its objects stand refused. The armed tool's ghost and a placed group's drag share it. */
export function showBlueprintGhost(overlay: Pick<ToolOverlay, 'showGhost' | 'showGroupPlacementGhost'>, preview: BlueprintPreview, showSkippedObjects = false): void {
  const valid = lands(preview);
  const { cells, terrain, blocked } = preview;
  const objects = valid ? preview.objects : preview.skippedObjects;
  const footprints: GridCellRef[] = objects.flatMap((obj) => bodyCells(objectRect(obj)).map((c) => ({ grid: PLACEMENT_GRID, ...c })));
  const skipped = blocked.map((c) => gridCell(TERRAIN_GRID, c));
  const losses: GridCellRef[] = showSkippedObjects ? preview.skippedObjects.map((obj) => ({ grid: PLACEMENT_GRID, ...obj.position })) : [];
  const blocks = cells.map((c, i) => ({ x: c.x, y: c.y, terrain: terrain[i]! }));
  // The cells landing with a cut or as a patch, so the outline follows the shape they land in.
  const trim: TrimmedCell[] = blocks.filter((b) => b.terrain.patchOnly || (b.terrain.corners && !isSquareCorners(b.terrain.corners)))
    .map((b) => ({ x: b.x, y: b.y, corners: b.terrain.corners ?? [...SQUARE_CORNERS], patch: !!b.terrain.patchOnly, terrain: b.terrain }));
  const { tiles, members } = ghostParts(objects);
  overlay.showGhost(mixedCellSet(TERRAIN_GRID, [...cells, ...footprints]), { placement: true, valid, blocks, tiles }, trim, [...skipped, ...losses]);
  overlay.showGroupPlacementGhost(members, valid, blocks.length > 0, preview.moves);
}

/** Whether a press would lay anything at all. */
const lands = (plan: BlueprintPreview): boolean => plan.cells.length > 0 || plan.objects.length > 0;

export class BlueprintTool implements Tool<typeof PLACEMENT_GRID, BlueprintContext> {
  readonly id = ToolType.Blueprint;
  grid(): typeof PLACEMENT_GRID { return PLACEMENT_GRID; }
  selectMode(arming: ToolArming): boolean { return !arming.beadPlacement && arming.blueprint.body === null; }
  armedPlacement(arming: ToolArming): string | null { return arming.beadPlacement?.id ?? arming.blueprint.armed; }
  cursor(ctx: BlueprintContext): CursorId { return this.selectMode(ctx.arming) ? 'move' : 'place'; }

  /** The press in progress: its placement commits on the way down, so a cancelled press rolls it back. */
  private press: Stroke | null = null;

  /** The last preview worked out, which the ghost, the cursor's verdict and moves within one cell share. */
  private readonly kept = new HoverMemo<BlueprintPreview>();

  private preview(cell: MacroCoord, ctx: BlueprintContext): BlueprintPreview | null {
    const bead = ctx.arming.beadPlacement;
    if (bead) {
      const at = anchoredAt(cell, bead.design.width, bead.design.height);
      const base = surfaceElevation(ctx.state.cells[cell.y]?.[cell.x]?.terrain);
      return this.kept.get(ctx, [bead.design, at.x, at.y], () => previewBeads(ctx, bead.design, at, base));
    }
    const p = placementAt(cell, ctx.arming);
    const body = ctx.arming.blueprint.body;
    if (!p || !body) return null;
    return this.kept.get(ctx, [body, p.at.x, p.at.y, p.quarters, !!p.mirror], () => previewBlueprint(ctx, body, p));
  }

  /** False only where a press would lay nothing; true with nothing armed, where a press is no refusal. */
  canActAt(cell: GridCell<typeof PLACEMENT_GRID>, ctx: BlueprintContext): boolean {
    const preview = this.preview(cell, ctx);
    return preview === null || lands(preview);
  }

  onPointerDown(cell: GridCell<typeof PLACEMENT_GRID>, _point: MapPoint, ctx: BlueprintContext): void {
    const bead = ctx.arming.beadPlacement;
    if (bead) {
      ctx.overlay.clearGhost();
      this.kept.clear();
      this.press = ctx.beginStroke();
      ctx.beadPlaced?.(bead.design, anchoredAt(cell, bead.design.width, bead.design.height));
      return;
    }
    const p = placementAt(cell, ctx.arming);
    const body = ctx.arming.blueprint.body;
    if (!p || !body) return;
    ctx.overlay.clearGhost();
    this.kept.clear();
    this.press = ctx.beginStroke();
    const { seed, flip } = ctx.arming.blueprint;
    ctx.blueprintPlaced(p, placeBlueprint(ctx, body, p, seed ? { ...seed, flip } : undefined));
  }

  /** The ghost: the terrain the body lays as blocks on the terrain grid, the cells it will skip in
   *  the loss tint, and its objects as bodies standing on that terrain over their footprints. The
   *  layer panel highlights the surface the body stands on. A press holds the ghost down. */
  onPointerMove(cell: GridCell<typeof PLACEMENT_GRID>, _point: MapPoint, ctx: BlueprintContext): void {
    if (this.press) return;
    const preview = this.preview(cell, ctx);
    if (!preview) { ctx.overlay.clearGhost(); ctx.setDisplayLayer(null); return; }
    ctx.setDisplayLayer(preview.base);
    showBlueprintGhost(ctx.overlay, preview, !!ctx.arming.beadPlacement);
  }

  /** The press is over: the ghost comes back where the pointer is while a blueprint is still armed. */
  onPointerUp(cell: GridCell<typeof PLACEMENT_GRID>, point: MapPoint, ctx: BlueprintContext): void {
    this.press = null;
    this.onPointerMove(cell, point, ctx);
  }

  /** The press never happened: what it laid is taken back without a redo step. */
  onPointerCancel(): void {
    this.press?.rollback();
    this.press = null;
    this.kept.clear();
  }

  onActivate(): void {}

  onDeactivate(ctx: BlueprintContext): void {
    this.press = null;
    this.kept.clear();
    ctx.overlay.clearGhost();
    ctx.setDisplayLayer(null);
  }
}
