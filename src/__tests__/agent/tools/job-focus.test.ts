import { describe, expect, it } from 'vitest';
import { jobFocus, jobFootprint, type CellBox } from '../../../agent/tools/geometry';

const box = (x: number, y: number, width: number, height: number): CellBox => ({ origin: { x, y }, width, height });
const job = (...boxes: CellBox[]) => ({ ops: boxes.map((changed) => ({ changed })) });

describe('the part of a job\'s place its picture frames', () => {
  it('frames the whole place of a compact district', () => {
    const district = job(box(60, 40, 22, 16), box(62, 42, 8, 6), box(72, 44, 8, 8));
    expect(jobFocus(district)).toEqual(jobFootprint(district));
  });

  it('frames the district alone where one lane runs far from it', () => {
    const yard = box(60, 40, 22, 16);
    const reach = job(yard, box(62, 42, 8, 6), box(72, 44, 8, 8), box(72, 56, 1, 52));
    expect(jobFocus(reach)).toEqual(yard);
  });

  it('keeps two far-apart sites of like weight as one place', () => {
    const twins = job(box(30, 28, 14, 12), box(118, 84, 14, 12));
    expect(jobFocus(twins)).toEqual(jobFootprint(twins));
  });

  it('frames the whole place of a single call', () => {
    const one = job(box(10, 10, 4, 90));
    expect(jobFocus(one)).toEqual(jobFootprint(one));
  });
});
