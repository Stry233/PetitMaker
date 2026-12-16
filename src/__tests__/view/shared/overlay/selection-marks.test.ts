// @vitest-environment jsdom
/**
 * What a map view shows for the selection is what the selection gives it, and nothing else,
 * whatever was selected before: after any run of selecting, re-selecting, picking, clearing, turning
 * and changing view, each view draws exactly what a view just opened on that selection draws, and
 * the view that left the screen draws nothing.
 */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import * as THREE from 'three';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { spec } from '../../../_support/spec';
import { runs, steps } from '../../../_support/property';
import { armedEditMode, resetStore, setStoreState } from '../../../_support/store';
import { rect, world, TerrainType, type SpecWorld } from '../../../spec/_world';
import type { MacroCoord } from '../../../../core/model/types';
import { useEditorStore } from '../../../../state/store';
import { ToolType } from '../../../../state/editing/vocabulary';
import { layerNumbersDrawn } from '../../../../state/map/layer-utils';
import type { BlockRef } from '../../../../state/selection/selection';
import { NO_SELECTION_MARKS, selectionMarks, type SelectionMarks } from '../../../../state/selection/selection-marks';
import { selectedGroupFrame } from '../../../../state/selection/placed-groups';
import type { ActiveView } from '../../../../tools/pointer/runtime';
import { setActiveView } from '../../../../view/active-view';
import { OverlayLayer } from '../../../../view/map2d/layers/overlay-layer';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { installSelectionViewSync } from '../../../../view/shared/overlay/selection-view-sync';
import { spinMarks } from '../../../../view/shared/overlay/turn-marks';

type Overlay = OverlayLayer | OverlayLayer3D;

/** Two trees, a stall and a road on open ground beside a mountain cell and a water cell. */
function garden(): { w: SpecWorld; objects: BlockRef[]; cells: BlockRef[]; open: MacroCoord[] } {
  const w = world();
  const at = w.openGround(12, 8);
  const put = (item: string, x: number, y: number): BlockRef => {
    const out = w.place(item, at.x + x, at.y + y);
    if (!out.ok) throw new Error(`${item} refused: ${out.refusedBy.join(', ')}`);
    return { kind: 'object', id: out.id! };
  };
  const objects = [put('tree-apple', 1, 1), put('tree-apple', 4, 1), put('other-medium-trading-rack', 1, 4), put('path-flower-meadow', 4, 5)];
  const hill = { x: at.x + 8, y: at.y + 2 }, pond = { x: at.x + 8, y: at.y + 6 };
  expect(w.stroke(rect(hill, 1, 1), TerrainType.Mountain, 1).ok).toBe(true);
  expect(w.stroke(rect(pond, 1, 1), TerrainType.Water, 0).ok).toBe(true);
  return {
    w, objects, cells: [{ kind: 'terrain', ...hill }, { kind: 'terrain', ...pond }],
    open: [{ x: at.x + 10, y: at.y + 1 }, { x: at.x + 10, y: at.y + 5 }],
  };
}

const overlay2d = (): OverlayLayer => new OverlayLayer(() => {});
const overlay3d = (w: SpecWorld): OverlayLayer3D => new OverlayLayer3D({ state: () => w.state, requestRender: () => {} });

/** Everything `overlay` draws, as the frame after its last request holds it: each shape and line of
 *  the 2D layer with its caption, each mesh and line of the 3D group. */
function drawing(overlay: Overlay): string[] {
  const out: string[] = [];
  if (overlay instanceof OverlayLayer3D) {
    overlay.flush();
    overlay.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!o.visible || !(mesh.isMesh || (o as THREE.LineSegments).isLineSegments)) return;
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      out.push(`${o.type} ${position ? Array.from(position.array as ArrayLike<number>, (n) => n.toFixed(3)).join(',') : ''}`);
    });
    return out.sort();
  }
  const visit = (node: PIXI.DisplayObject): void => {
    if (node instanceof PIXI.Text) out.push(`text ${node.text} ${node.x},${node.y}`);
    else if (node instanceof PIXI.Graphics) {
      for (const data of node.geometry.graphicsData) out.push(`shape ${JSON.stringify(data.shape)} ${data.lineStyle.width} ${data.lineStyle.color}`);
    }
    if (node instanceof PIXI.Container) node.children.forEach(visit);
  };
  visit(overlay.container);
  return out;
}

/** What a view of `overlay`'s kind, just opened, draws for `marks`. */
function drawnFresh(w: SpecWorld, overlay: Overlay, marks: SelectionMarks): string[] {
  const fresh = overlay instanceof OverlayLayer3D ? overlay3d(w) : overlay2d();
  fresh.setSelectionMarks(marks);
  const out = drawing(fresh);
  fresh.dispose();
  return out;
}

/** The marks the store's selection gives a view. */
function marksNow(): SelectionMarks {
  const s = useEditorStore.getState();
  return selectionMarks(s.gridState!, s.selection, { showNumbers: layerNumbersDrawn(s), picked: s.pickedCell, frame: selectedGroupFrame(s) });
}

const asView = (overlay: Overlay): ActiveView => ({ overlay } as unknown as ActiveView);

type Step =
  | { do: 'select'; members: number[] }
  | { do: 'cell'; cell: number }
  | { do: 'pick'; cell: number }
  | { do: 'clear' }
  | { do: 'numbers' }
  | { do: 'spin'; at: number }
  | { do: 'view' };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ do: fc.constant('select' as const), members: fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }) }),
  fc.record({ do: fc.constant('cell' as const), cell: fc.integer({ min: 0, max: 1 }) }),
  fc.record({ do: fc.constant('pick' as const), cell: fc.integer({ min: 0, max: 1 }) }),
  fc.constant({ do: 'clear' as const }),
  fc.constant({ do: 'numbers' as const }),
  fc.record({ do: fc.constant('spin' as const), at: fc.constantFrom(0, 0.4, 0.9) }),
  fc.constant({ do: 'view' as const }),
);

let stopSync: (() => void) | null = null;

beforeEach(() => { resetStore(); });
afterEach(() => { stopSync?.(); stopSync = null; setActiveView(null); });

describe('the selection marks of the map views', () => {
  spec('EDIT-93', 'after any run of selections, each view draws what the selection alone gives it, and the view off screen nothing', () => {
    const { w, objects, cells, open } = garden();
    fc.assert(fc.property(steps(step, 24), (run) => {
      stopSync?.();
      setActiveView(null);
      setStoreState({
        gridState: w.state, commandExecutor: w.sandbox.executor, selection: [], pickedCell: null, showLayerNumbers: false,
        ...armedEditMode({ tool: ToolType.Hand }),
      });
      const views: Overlay[] = [overlay2d(), overlay3d(w)];
      const empty = views.map((overlay) => drawing(overlay));
      let active = 0;
      setActiveView(asView(views[active]!));
      stopSync = installSelectionViewSync();
      const store = () => useEditorStore.getState();
      for (const s of run) {
        if (s.do === 'select') store().setSelection(s.members.map((i) => objects[i]!));
        else if (s.do === 'cell') store().setSelection([cells[s.cell]!]);
        else if (s.do === 'pick') store().pickCell(open[s.cell]!);
        else if (s.do === 'clear') store().clearSelection();
        else if (s.do === 'numbers') store().setShowLayerNumbers(!store().showLayerNumbers);
        else if (s.do === 'view') { active = 1 - active; setActiveView(asView(views[active]!)); }
        else {
          // A spin of the one object selected: a frame part-way, then the frame it lands on.
          const only = store().selection[0];
          if (store().selection.length !== 1 || only?.kind !== 'object') continue;
          const overlay = views[active]!;
          const frame = spinMarks(w.state, only.id, s.at, layerNumbersDrawn(store()));
          overlay.setSelectionMarks(frame);
          expect(drawing(overlay), 'a frame of the spin').toEqual(drawnFresh(w, overlay, frame));
          overlay.setSelectionMarks(spinMarks(w.state, only.id, 1, layerNumbersDrawn(store())));
        }
        const marks = marksNow();
        const shown = views[active]!;
        expect(drawing(shown), `after ${JSON.stringify(s)}`).toEqual(drawnFresh(w, shown, marks));
        expect(shown.shownSelection(), `after ${JSON.stringify(s)}`)
          .toEqual(shown instanceof OverlayLayer3D ? marks.marks.filter((m) => m.kind === 'object' || m.exact) : marks.marks);
        expect(drawing(views[1 - active]!), 'the view off screen').toEqual(empty[1 - active]);
      }
      for (const overlay of views) overlay.dispose();
    }), runs(60));
  });

  spec('EDIT-93', 'selecting a mountain cell, a water cell or a road after objects leaves no mark of the objects in either view', () => {
    const { w, objects, cells } = garden();
    const road = objects[3]!;
    for (const overlay of [overlay2d(), overlay3d(w)]) {
      const nothing = drawing(overlay);
      for (const next of [...cells, road]) {
        const alone = selectionMarks(w.state, [next], { showNumbers: false });
        for (const before of [[objects[0]!], objects.slice(0, 3)]) {
          overlay.setSelectionMarks(selectionMarks(w.state, before, { showNumbers: false }));
          expect(drawing(overlay), 'the objects are marked').not.toEqual(nothing);
          overlay.setSelectionMarks(alone);
          expect(drawing(overlay)).toEqual(drawnFresh(w, overlay, alone));
        }
      }
      overlay.setSelectionMarks(NO_SELECTION_MARKS);
      expect(drawing(overlay)).toEqual(nothing);
      overlay.dispose();
    }
  });
});
