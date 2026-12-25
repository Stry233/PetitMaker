// @vitest-environment jsdom
/** Length readouts: a zone's own width and height are read by the rulers a measurement is read by. */
import '../../_support/pixi-env';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { Text, type Container } from 'pixi.js-legacy';
import { spec } from '../../_support/spec';
import { AnnotationLayer } from '../../../view/map2d/layers/annotation-layer';
import { cellEdges, edgeRulers, rulerBadge, rulerCountPx, rulerPoint, type CellEdges } from '../../../core/model/annotation/dimensions';
import type { AnnotationsState, ZoneNote } from '../../../core/model/annotation/annotations';
import { HALF_GRID } from '../../../core/game/profile';
import { __resetMotionState, setReducedMotion } from '../../../platform/channels/motion-state';
import { annotationInkScale } from '../../../core/model/annotation/text-metrics';
import { rulerCellPixels } from '../../../view/shared/annotation/annotation-line';
import { TILE_SIZE } from '../../../view/map2d/geometry/world';

/** Every lettered text the layer shows. */
function texts(node: Container): string[] {
  return node.children.flatMap((child) => (child instanceof Text ? [child.text] : texts(child as Container)));
}

/** A zone 6 cells wide and 3 tall, with no number or tag, so its only lettering is its readouts. */
const zone: ZoneNote = {
  kind: 'zone', id: 'z', color: '#38BDF8', tag: null, num: 0,
  cells: Array.from({ length: 18 }, (_, i) => ({ x: 10 + (i % 6), y: 20 + Math.floor(i / 6) })),
};
const notes = (): AnnotationsState => ({ items: [zone], visible: true, locked: false });

describe('a zone reads its own size', () => {
  beforeEach(() => setReducedMotion(true));
  afterEach(() => __resetMotionState());

  spec('EDIT-106', 'a selected zone shows its width and height in cells, and an unselected one neither', () => {
    const layer = new AnnotationLayer(() => {});
    const draw = (selectionIds: string[]) => layer.draw(notes(), { draft: null, selectionIds, inkScale: 1, tagLabel: () => '' });
    draw([]);
    expect(texts(layer.container)).toEqual([]);
    draw(['z']);
    expect(texts(layer.container).sort()).toEqual(['3', '6']);
    layer.destroy();
  });

  spec('EDIT-106', 'a zone on half cells reads half cells', () => {
    const half = Array.from({ length: 5 }, (_, i) => ({ x: 20 + i, y: 40 }));
    const [width, height] = edgeRulers(cellEdges(half, HALF_GRID)!);
    expect([width.value, height.value]).toEqual([2.5, 0.5]);
  });

  spec('EDIT-106', 'a readout badge that would cover the caption of a zone smaller than it stands past the caption', () => {
    // A caption twice the zone's width and twice its height, centred on the zone, at 12.5 px a cell.
    const box = cellEdges(zone.cells)!;
    const caption: CellEdges = { left: box.left - 3, right: box.right + 3, top: box.top - 1.5, bottom: box.bottom + 1.5 };
    const covers = (b: { at: { x: number; y: number }; w: number; h: number }): boolean =>
      b.at.x + b.w / 2 > caption.left && b.at.x - b.w / 2 < caption.right && b.at.y + b.h / 2 > caption.top && b.at.y - b.h / 2 < caption.bottom;
    for (const span of edgeRulers(box)) {
      expect(covers(rulerBadge(span, 12.5, rulerCountPx(span.value))), 'where it stands with no caption').toBe(true);
      expect(covers(rulerBadge(span, 12.5, rulerCountPx(span.value), caption)), 'with the caption').toBe(false);
    }
  });

  spec('EDIT-106', 'the rulers that read a zone stand clear of the zone, their bars and their badges alike, at every size', () => {
    const box = cellEdges(zone.cells)!;
    const inside = (p: { x: number; y: number }, reach = 0): boolean =>
      p.x + reach > box.left && p.x - reach < box.right && p.y + reach > box.top && p.y - reach < box.bottom;
    for (const cellPixels of [4, 12.5, 64]) {
      for (const span of edgeRulers(box)) {
        const badge = rulerBadge(span, cellPixels, rulerCountPx(span.value));
        expect(inside(badge.at, Math.max(badge.w, badge.h) / 2), `the badge at ${cellPixels} px a cell`).toBe(false);
        expect(inside(rulerPoint(span, 0, 0, cellPixels)), `a bar's foot at ${cellPixels} px a cell`).toBe(false);
        expect(inside(rulerPoint(span, span.cells, 0, cellPixels)), `the other bar's foot at ${cellPixels} px a cell`).toBe(false);
      }
    }
  });
});

describe('a ruler in a picture that ends near it', () => {
  beforeEach(() => setReducedMotion(true));
  afterEach(() => __resetMotionState());

  spec('EDIT-106', 'a badge that would stand past the edge of its picture stands inside it', () => {
    // Three cells over row 10 on a large map: in a picture the badge makes way to about five cells
    // under the row, and the picture ends one cell under it.
    const inkScale = annotationInkScale({ width: 169, height: 140 });
    const frame: CellEdges = { left: 0, top: 0, right: 30, bottom: 12 };
    const layer = new AnnotationLayer(() => {});
    const data: AnnotationsState = {
      visible: true, locked: false,
      items: [{ kind: 'measure', id: 'm', points: [{ x: 10, y: 10 }, { x: 12, y: 10 }], color: '#FF8A7A' }],
    };
    layer.draw(data, { draft: null, selectionIds: [], inkScale, tagLabel: () => '' });
    layer.setPictureCellPixels(TILE_SIZE, frame);
    const count = ((): Text => {
      const find = (node: Container): Text | null => {
        for (const child of node.children) {
          if (child instanceof Text) return child;
          const inner = find(child as Container);
          if (inner) return inner;
        }
        return null;
      };
      return find(layer.container)!;
    })();
    const half = rulerBadge(edgeRulers(frame)[0], rulerCellPixels(TILE_SIZE, { inkScale }), rulerCountPx(3)).h / 2;
    expect(count.y / TILE_SIZE + half).toBeLessThanOrEqual(frame.bottom + 1e-6);
    expect(count.y / TILE_SIZE - half).toBeGreaterThanOrEqual(frame.top);
    layer.destroy();
  });

  spec('EDIT-106', 'the badge of a measurement the picture does not hold stays out of the picture', () => {
    const frame: CellEdges = { left: 0, top: 0, right: 30, bottom: 12 };
    const [width] = edgeRulers({ left: 40, top: 20, right: 43, bottom: 21 });
    const free = rulerBadge(width, 5, rulerCountPx(3));
    expect(rulerBadge(width, 5, rulerCountPx(3), null, frame).at).toEqual(free.at);
  });
});
