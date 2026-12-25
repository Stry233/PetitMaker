/** Measurements: what a press on a measurement as the 2D view draws it selects, and the size its ruler is drawn for on screen and in a picture. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import type { MacroCoord } from '../../../core/model/types';
import { ToolType } from '../../../state/editing/vocabulary';
import type { MeasureNote } from '../../../core/model/annotation/annotations';
import { rulerBeadStep, rulerLabelAway, rulerSpan } from '../../../core/model/annotation/dimensions';
import { annotationInkScale } from '../../../core/model/annotation/text-metrics';
import { rulerCellPixels } from '../../../view/shared/annotation/annotation-line';

/** A measurement ten cells long over row 10, cells 10 to 19, its ruler under the row unless flipped;
 *  the notes tool armed to select. A sandbox cell stands 16 pixels on screen. */
function measured(flipped = false) {
  const w = world().sandbox;
  const note: MeasureNote = { kind: 'measure', id: 'm', points: [{ x: 10, y: 10 }, { x: 19, y: 10 }], color: '#FF8A7A', ...(flipped ? { flipped } : {}) };
  w.addNote(note);
  w.pick({ tool: ToolType.Annotate, annotationTool: 'none' });
  const pressed = (p: MacroCoord): readonly string[] => {
    w.click({ x: 0.5, y: 0.5 });
    w.click(p);
    return w.annotationSelection;
  };
  return { pressed };
}

describe('pressing a measurement', () => {
  spec('EDIT-106', 'a press on the badge, the ruler or the measured cells selects the measurement', () => {
    const { pressed } = measured();
    expect(pressed({ x: 15, y: 12.1 }), 'the badge, past the ruler line').toEqual(['m']);
    expect(pressed({ x: 12.5, y: 11.3 }), 'the ruler').toEqual(['m']);
    expect(pressed({ x: 13.5, y: 10.5 }), 'a measured cell').toEqual(['m']);
  });

  spec('EDIT-106', 'a press a few cells clear of the ruler selects nothing', () => {
    const { pressed } = measured();
    expect(pressed({ x: 15, y: 15.25 })).toEqual([]);
    expect(pressed({ x: 15, y: 8 })).toEqual([]);
  });

  spec('EDIT-106', 'a flipped measurement is selected by its badge on the other side', () => {
    const { pressed } = measured(true);
    expect(pressed({ x: 15, y: 8.9 })).toEqual(['m']);
    expect(pressed({ x: 15, y: 12.1 })).toEqual([]);
  });
});

/** A measurement two cells long over row 10, cells 10 and 11. At the sandbox's 16 pixels a cell its
 *  badge is longer than half of it, so the badge stands outside the line, under the row. */
function shortMeasured() {
  const w = world().sandbox;
  w.addNote({ kind: 'measure', id: 'm', points: [{ x: 10, y: 10 }, { x: 11, y: 10 }], color: '#FF8A7A' });
  w.pick({ tool: ToolType.Annotate, annotationTool: 'none' });
  const pressed = (p: MacroCoord): readonly string[] => {
    w.click({ x: 0.5, y: 0.5 });
    w.click(p);
    return w.annotationSelection;
  };
  return { w, pressed };
}

describe('pressing a measurement whose badge stands off its line', () => {
  spec('EDIT-106', 'a press on the badge outside the line selects the measurement, and so does a press on the line', () => {
    const { pressed } = shortMeasured();
    expect(pressed({ x: 11, y: 12.6 }), 'the badge, outside the line').toEqual(['m']);
    expect(pressed({ x: 10.4, y: 11.4 }), 'the line').toEqual(['m']);
    expect(pressed({ x: 11, y: 14 }), 'past the badge').toEqual([]);
  });

  spec('EDIT-106', 'a measurement selected by its badge flips, and the badge is pressed on the other side', () => {
    const { w, pressed } = shortMeasured();
    expect(pressed({ x: 11, y: 12.6 })).toEqual(['m']);
    w.flipNotes(w.annotationSelection);
    expect(pressed({ x: 11, y: 12.6 }), 'where the badge stood').toEqual([]);
    expect(pressed({ x: 11, y: 8.4 }), 'the badge on the other side').toEqual(['m']);
  });

  spec('EDIT-106', 'an end of a measurement selected by its badge drags to a new length', () => {
    const { w, pressed } = shortMeasured();
    expect(pressed({ x: 11, y: 12.6 })).toEqual(['m']);
    w.dragMeasureEnd('m', 1, { x: 19.5, y: 10.5 }, true);
    expect(pressed({ x: 15, y: 11.4 }), 'the longer ruler, where no line stood').toEqual(['m']);
  });
});

describe('a measurement in a picture', () => {
  const planet = annotationInkScale({ width: 169, height: 169 });
  const small = annotationInkScale({ width: 36, height: 36 });

  spec('EDIT-106', 'the screen sizes a ruler by its zoom and a picture by the map', () => {
    expect(rulerCellPixels(4, null)).toBe(4);
    expect(rulerCellPixels(64, null)).toBe(64);
    expect(rulerCellPixels(64, { inkScale: planet }), 'one map pictured large and small').toBe(rulerCellPixels(4, { inkScale: planet }));
    expect(rulerCellPixels(64, { inkScale: 2 }) * 2, 'a map twice the ink scale').toBeCloseTo(rulerCellPixels(64, { inkScale: 1 }));
  });

  spec('EDIT-106', 'a badge stands on the line of a measurement it takes at most half of and off a shorter one, by one rule on screen and in a picture', () => {
    const cells = (count: number) => rulerSpan([{ x: 10, y: 10 }, { x: 9 + count, y: 10 }]);
    expect(rulerLabelAway(cells(10), 16), 'ten cells at 16 px a cell').toBe(false);
    expect(rulerLabelAway(cells(2), 16), 'two cells at 16 px a cell').toBe(true);
    expect(rulerLabelAway(cells(2), 64), 'two cells at 64 px a cell').toBe(false);
    const pictured = rulerCellPixels(64, { inkScale: planet });
    expect(rulerLabelAway(cells(10), pictured), 'ten cells in a picture of a large map').toBe(true);
    expect(rulerLabelAway(cells(40), pictured), 'forty cells in a picture of a large map').toBe(false);
    expect(rulerLabelAway(cells(10), rulerCellPixels(4, { inkScale: small })), 'ten cells in a picture of a small map').toBe(false);
  });

  spec('EDIT-106', 'a picture keeps every bead or only the fifths by the size its ruler is drawn for', () => {
    expect(rulerBeadStep(rulerCellPixels(64, { inkScale: planet })), 'a large map at 64 px a cell').toBe(5);
    expect(rulerBeadStep(rulerCellPixels(4, { inkScale: small })), 'a small map at 4 px a cell').toBe(1);
    expect(rulerBeadStep(rulerCellPixels(4, null)), 'the screen at 4 px a cell').toBe(5);
    expect(rulerBeadStep(rulerCellPixels(64, null)), 'the screen at 64 px a cell').toBe(1);
  });
});
