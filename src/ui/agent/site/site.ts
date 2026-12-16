/*
 * The place a job works on, as the window pictures it and as the map marks it: the cells its picture
 * holds, and the few shapes the pictures and the marks share.
 */
import type { CellBox, CellPicture } from '../../../agent/panel';
import type { Rect } from '../../../core/grid/rect';
import { focusFrame } from '../../../view/map2d/capture/thumbnail';
import type { CellFrame } from '../../../core/grid/capture-frame';
import type { MarkDress } from '../glyphs/HelperMark';

/** Width over height of every picture of a place: tall enough that a place of a few cells fills
 *  most of it. The job's words follow it in the same scroll. */
export const SITE_ASPECT = 1.5;

export type { CellPicture };

/** A helper at work, as its tag on the map and its mark on the live picture show it. */
export interface SiteHelper {
  id: string;
  /** Its place among the job's helpers, from 0, which picks its mark's form. */
  ordinal: number;
  state: MarkDress;
  label: string;
  /** The area it was briefed with. */
  box: CellBox;
  /** What it is doing, in words. */
  doing: string;
}

export const rectOf = (box: CellBox): Rect => ({ x: box.origin.x, y: box.origin.y, w: box.width, h: box.height });

/** A box's cells as a key, for a box rebuilt every render. */
export const boxKey = (box: CellBox | null): string => (box ? `${box.origin.x},${box.origin.y},${box.width},${box.height}` : '');

/**
 * The cells a picture of `box` holds at `aspect`: the box with air around it, centred, grown on its
 * short axis to the picture's shape. A frame wider or taller than the map shrinks to it and keeps
 * its shape, so the picture never shows past the map's edge; a box with no cells shows the whole map.
 */
export function siteFrame(box: CellBox, template: { width: number; height: number }, aspect = SITE_ASPECT): CellFrame {
  return focusFrame(box, template, aspect, { airOf: 'shorter', keepShape: true, always: true })
    ?? { x: 0, y: 0, width: template.width, height: template.height };
}

/** An edge of a picture the job's change runs on past, and where along it, as a share of the edge from its left or top end. */
export interface RunsOn { side: 'top' | 'right' | 'bottom' | 'left'; at: number }

/** The edges of `frame` that `boxes`, the changes of a job's calls, run on past: a picture of the dense part of a place says where the rest lies. */
export function runsOn(boxes: readonly CellBox[], frame: CellFrame): RunsOn[] {
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  const share = (mid: number, from: number, length: number): number => Math.min(0.9, Math.max(0.1, (mid - from) / length));
  const sides: [RunsOn['side'], (b: CellBox) => boolean, boolean][] = [
    ['top', (b) => b.origin.y < frame.y, true],
    ['right', (b) => b.origin.x + b.width > right, false],
    ['bottom', (b) => b.origin.y + b.height > bottom, true],
    ['left', (b) => b.origin.x < frame.x, false],
  ];
  return sides.flatMap(([side, past, level]): RunsOn[] => {
    const out = boxes.filter(past);
    if (out.length === 0) return [];
    const from = Math.min(...out.map((b) => (level ? b.origin.x : b.origin.y)));
    const to = Math.max(...out.map((b) => (level ? b.origin.x + b.width : b.origin.y + b.height)));
    return [{ side, at: level ? share((from + to) / 2, frame.x, frame.width) : share((from + to) / 2, frame.y, frame.height) }];
  });
}

/** Where `cells` stand inside `frame`, as CSS percentages of the frame's box. */
export function placedIn(cells: CellFrame, frame: CellFrame): { left: string; top: string; width: string; height: string } {
  const share = (n: number, of: number): string => `${(n / of) * 100}%`;
  return {
    left: share(cells.x - frame.x, frame.width), top: share(cells.y - frame.y, frame.height),
    width: share(cells.width, frame.width), height: share(cells.height, frame.height),
  };
}
