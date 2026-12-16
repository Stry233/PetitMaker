/*
 * Where a Paint stroke lays its items (EDIT-65, EDIT-66, EDIT-69): the spots along a path or over an
 * area, each holding the next picked item in turn, with at least the spacing's empty cells between
 * neighbouring footprints, or for a joining fence one piece on each cell of the shape's trace.
 * Geometry only: which spots the rules take is the placement's to answer, so a refused spot is
 * skipped where it stands and never moves the spots after it.
 */
import type { CatalogItem, MacroCoord, Rotation } from '../../core/model/types';
import { getRotatedSize } from '../../core/grid/footprint';
import { cellKey } from '../../core/grid/rect';
import { tracePath, type CellLink } from '../../core/grid/shapes';
import { placementGrab } from '../../state/objects/object-geometry';

/** One spot of a stroke: the item it holds, its top-left anchor and its turn. */
export interface BatchSlot {
  item: CatalogItem;
  anchor: MacroCoord;
  rotation: Rotation;
}

/** How a stroke lays its spots: along a path, each held by its footprint's centre as a placement is;
 *  over an area, each footprint wholly inside it and growing away from the corner `from`; or joined,
 *  one piece anchored on each cell with no spacing, along a path traced as `link` asks or on the
 *  cells of an outline as given. */
export type BatchLayout =
  | { kind: 'path' }
  | { kind: 'area'; from: MacroCoord }
  | { kind: 'joined'; link: CellLink; outline: boolean };

/**
 * The spots one stroke has laid so far. A freehand stroke adds the cells it sweeps as it goes; a
 * figure adds its whole cell list once, then `flush`es. `kinds` cycle in order, one per spot;
 * `spacing` empty cells stand between any two footprints.
 *
 * A joined path holds back its newest cell until the next arrives or the stroke flushes, since
 * tracing may drop it and its turn reads the cells on both sides of it.
 */
export class BatchSlots {
  /** Cells no later footprint may take: every footprint so far grown by the spacing. */
  private readonly reserved = new Set<string>();
  private count = 0;
  /** A joined path's cells so far, none the same as the one before it, and how many cells of its
   *  trace have been laid. */
  private readonly path: MacroCoord[] = [];
  private traced = 0;

  constructor(
    private readonly kinds: readonly CatalogItem[],
    private readonly spacing: number,
    private readonly rotation: Rotation,
    private readonly layout: BatchLayout,
  ) {}

  /** The spots `cells` add, in the order the stroke reaches them. An area's cells may come in any
   *  order: they are walked row by row from its starting corner. */
  add(cells: readonly MacroCoord[]): BatchSlot[] {
    if (this.kinds.length === 0 || cells.length === 0) return [];
    const { layout } = this;
    if (layout.kind === 'joined') return layout.outline ? this.join(cells, cells) : this.extend(cells, layout.link, false);
    const area = layout.kind === 'area' ? layout.from : null;
    const inside = area ? new Set(cells.map((c) => cellKey(c.x, c.y))) : null;
    const sx = area && cells.some((c) => c.x < area.x) ? -1 : 1;
    const sy = area && cells.some((c) => c.y < area.y) ? -1 : 1;
    const walk = area ? [...cells].sort((a, b) => sy * (a.y - b.y) || sx * (a.x - b.x)) : cells;
    const out: BatchSlot[] = [];
    for (const cell of walk) {
      const item = this.kinds[this.count % this.kinds.length]!;
      const rotation: Rotation = item.rotatable ? this.rotation : 0;
      const { w, h } = getRotatedSize(item, rotation);
      const grab = placementGrab(item, rotation);
      const anchor = area
        ? { x: sx > 0 ? cell.x : cell.x - w + 1, y: sy > 0 ? cell.y : cell.y - h + 1 }
        : { x: cell.x + grab.x, y: cell.y + grab.y };
      if (!this.fits(anchor, w, h, inside)) continue;
      this.reserve(anchor, w, h, this.spacing);
      this.count++;
      out.push({ item, anchor, rotation });
    }
    return out;
  }

  /** The spots a joined path still holds back; nothing for any other layout. */
  flush(): BatchSlot[] {
    const { layout } = this;
    return layout.kind === 'joined' && !layout.outline && this.kinds.length > 0 ? this.extend([], layout.link, true) : [];
  }

  /** A joined path grown by `cells`: the spots of its trace now fixed, or with `last` all of them. */
  private extend(cells: readonly MacroCoord[], link: CellLink, last: boolean): BatchSlot[] {
    for (const c of cells) {
      const prev = this.path[this.path.length - 1];
      if (!prev || prev.x !== c.x || prev.y !== c.y) this.path.push(c);
    }
    const trace = tracePath(this.path, link);
    const fixed = trace.slice(this.traced, Math.max(this.traced, last ? trace.length : trace.length - 1));
    this.traced += fixed.length;
    return this.join(fixed, trace);
  }

  /** One piece anchored on each of `cells` not taken yet, turned by the side neighbours it has among
   *  `shape`: at the stroke's turn where one lies along that turn or none lies on a side, else a
   *  quarter turn on, so an end piece runs into the run it ends (EDIT-94). */
  private join(cells: readonly MacroCoord[], shape: readonly MacroCoord[]): BatchSlot[] {
    const on = new Set(shape.map((c) => cellKey(c.x, c.y)));
    const out: BatchSlot[] = [];
    for (const cell of cells) {
      const item = this.kinds[this.count % this.kinds.length]!;
      const alongX = on.has(cellKey(cell.x - 1, cell.y)) || on.has(cellKey(cell.x + 1, cell.y));
      const alongY = on.has(cellKey(cell.x, cell.y - 1)) || on.has(cellKey(cell.x, cell.y + 1));
      const kept = this.rotation % 180 === 0 ? alongX || !alongY : alongY || !alongX;
      const rotation: Rotation = !item.rotatable ? 0 : kept ? this.rotation : ((this.rotation + 90) % 360) as Rotation;
      const { w, h } = getRotatedSize(item, rotation);
      if (!this.fits(cell, w, h, null)) continue;
      this.reserve(cell, w, h, 0);
      this.count++;
      out.push({ item, anchor: { x: cell.x, y: cell.y }, rotation });
    }
    return out;
  }

  private fits(anchor: MacroCoord, w: number, h: number, inside: ReadonlySet<string> | null): boolean {
    for (let y = anchor.y; y < anchor.y + h; y++) {
      for (let x = anchor.x; x < anchor.x + w; x++) {
        const key = cellKey(x, y);
        if (this.reserved.has(key) || (inside && !inside.has(key))) return false;
      }
    }
    return true;
  }

  private reserve(anchor: MacroCoord, w: number, h: number, s: number): void {
    for (let y = anchor.y - s; y < anchor.y + h + s; y++) {
      for (let x = anchor.x - s; x < anchor.x + w + s; x++) this.reserved.add(cellKey(x, y));
    }
  }
}
