import * as THREE from 'three';
import type { GhostBlock, GhostCell, GhostPrior, GhostPaint, GhostRequest, PlacementGhost } from '../../../../tools/pointer/runtime';
import { GHOST_WASH_ALPHA, ghostPlan } from '../../../shared/overlay/ghost-geometry';
import type { TrimmedCell } from '../../../../tools/trim';
import { cellDecals, joinDecals, type DecalMesh, type DecalTrim } from '../../geometry/overlay-decals';
import { groupByGrid, spanCells, type RowSpan } from '../../../../core/grid/cell-spans';
import { cellGrid, type CellSet, type GridId, type MixedCellSet } from '../../../../core/grid/grids';
import { CURVE_FOOTPRINT, isPreviewCell } from '../../../shared/overlay/preview-cell';
import type { MacroCoord } from '../../../../core/model/types';
import type { FlipAxes } from '../../../../tools/objects';
import type { OverlayHost3D } from './host';
import { makeMat } from './paint';
import { toPlainGeometry } from '../../draw/mesh-upload';
import { GHOST_LOSS } from '../../../shared/viewport/view-constants';
import { CardGhost3D } from './card-ghost';
import { PlacementGhost3D } from './placement-ghost';

/**
 * The 3D overlay's ghosts: a request's footprint, drawn on the next frame as a placement
 * (`placement-ghost.ts`) or the draped preview card a tool shows where it acts (`card-ghost.ts`),
 * with the cells a placement would lose washed in the loss red; and the editable curve footprint.
 */
export class OverlayGhosts3D {
  private readonly card: CardGhost3D;
  private readonly placement: PlacementGhost3D;

  constructor(private readonly host: OverlayHost3D) {
    this.card = new CardGhost3D(host);
    this.placement = new PlacementGhost3D(host);
  }

  private curveFootprint: { mesh: THREE.Mesh; geo: THREE.BufferGeometry } | null = null;
  private pendingGhost: GhostRequest | null = null;
  /** The `losses` half of the ghost: its own body, disposed alongside the card and the lay. */
  private lossGhost: { mesh: THREE.Mesh; geo: THREE.BufferGeometry } | null = null;

  showGhost({ grid, cells }: MixedCellSet, paint: GhostPaint, trim?: readonly TrimmedCell[], losses?: readonly GhostCell[]): void {
    this.pendingGhost = { kind: 'cells', cells, paint, grid, trim, losses };
    this.host.requestRender();
  }

  showGhostSpans(spans: RowSpan[], paint: GhostPaint, grid: GridId, trim?: readonly TrimmedCell[]): void {
    this.pendingGhost = { kind: 'spans', spans, paint, grid, trim };
    this.host.requestRender();
  }

  showPlacementGhost(ghost: PlacementGhost, valid: boolean): void {
    this.placement.showPlacementGhost(ghost, valid);
  }

  showGroupPlacementGhost(members: readonly PlacementGhost[], valid: boolean, onBuilt = false, moves?: readonly string[]): void {
    this.placement.showGroupPlacementGhost(members, valid, onBuilt, moves);
  }

  /** Hide the placement and group ghost bodies. */
  hideBodies(): void {
    this.placement.hideBodies();
  }

  /** Drop the pending cell ghost and the bodies. */
  clearGhost(): void {
    this.pendingGhost = { kind: 'clear' };
    this.hideBodies();
  }

  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: MacroCoord, sweepDeg: number, flip?: FlipAxes): void {
    this.placement.turnBlocks(blocks, prior, pivot, sweepDeg, flip);
  }

  /** Advances the turning body; true while it runs. */
  tickTurn(): boolean {
    return this.placement.tickTurn();
  }

  /** Consume the pending ghost update — called once per rendered frame. */
  flush(): void {
    const pending = this.pendingGhost;
    if (!pending) return;
    this.pendingGhost = null;
    this.card.drop();
    this.placement.drop();
    if (this.lossGhost) {
      this.host.group.remove(this.lossGhost.mesh);
      this.lossGhost.geo.dispose();
      this.lossGhost = null;
    }
    if (pending.kind === 'clear') return;
    // Cells naming another grid drape as their own footprint; the trim and the card are the
    // ghost's own grid's, as in 2D.
    const onOwn = (c: GhostCell): boolean => cellGrid(c, pending.grid) === pending.grid;
    const plan = ghostPlan(pending.kind === 'cells' ? pending.cells : [], pending.grid, pending.trim ?? []);
    const cells = pending.kind === 'cells' ? plan.own : spanCells(pending.spans);
    const { across } = plan;
    const trim: DecalTrim[] = plan.trim.map((t) => ({ x: t.x, y: t.y, patch: t.patch, road: t.road, corners: t.corners }));
    if (pending.kind === 'cells' && pending.losses && pending.losses.length > 0) {
      const lossData = joinDecals(
        cellDecals(this.host.state(), pending.losses.filter(onOwn), pending.grid),
        ...[...groupByGrid(pending.losses.filter((c) => !onOwn(c)), pending.grid)].map(([grid, part]) => cellDecals(this.host.state(), part, grid)),
      );
      if (lossData.positions.length) {
        const geo = toPlainGeometry(lossData);
        const mesh = new THREE.Mesh(geo, this.host.mats.cached('loss', () => makeMat(GHOST_LOSS, GHOST_WASH_ALPHA.map3d)));
        this.host.group.add(mesh);
        this.lossGhost = { mesh, geo };
      }
    }
    const acrossGroups = [...groupByGrid(across, pending.grid)];
    const footprint = (): DecalMesh => joinDecals(
      cellDecals(this.host.state(), cells, pending.grid, trim), ...acrossGroups.map(([grid, part]) => cellDecals(this.host.state(), part, grid)),
    );
    if (isPreviewCell(pending.paint)) this.card.show(footprint(), cells, pending.grid, acrossGroups, pending.paint);
    else this.placement.lay(pending, pending.paint, { cells, across: acrossGroups, trim: plan.trim, footprint });
  }

  showCurveFootprint({ grid, cells }: CellSet): void {
    this.clearCurveFootprint();
    const data = cellDecals(this.host.state(), cells, grid);
    if (!data.positions.length) return;
    const geo = toPlainGeometry(data);
    const mesh = new THREE.Mesh(geo, this.host.mats.cached('curve-footprint', () => makeMat(CURVE_FOOTPRINT.color, CURVE_FOOTPRINT.alpha)));
    mesh.name = 'curve-footprint';
    this.host.group.add(mesh);
    this.curveFootprint = { mesh, geo };
    this.host.requestRender();
  }

  clearCurveFootprint(): void {
    if (!this.curveFootprint) return;
    const { mesh, geo } = this.curveFootprint;
    this.host.group.remove(mesh); geo.dispose();
    this.curveFootprint = null;
    this.host.requestRender();
  }

  /** Take down the curve footprint, the lay and the bodies' pool; materials are the overlay's (`BoxMaterials`). */
  dispose(): void {
    this.clearCurveFootprint();
    this.placement.dispose();
  }
}
