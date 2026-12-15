import { describe, expect, it } from 'vitest';
import { beadPlanFile, beadPlanFilename, readBeadPlanFile } from '../../io/bead-plans';

const pink = { catalogId: 'path-pink-board', rgb: 0xdb7f96 };
const design = { width: 2, height: 1, cells: [pink, null] };

describe('bead plan files', () => {
  it('uses the plan name directly for both downloads, preserving spaces and non-Latin letters', () => {
    expect(beadPlanFilename('海边 小路 🌸', 'json')).toBe('拼豆-海边 小路 🌸.json');
    expect(beadPlanFilename('海边/小路', 'png')).toBe('拼豆-海边-小路.png');
    expect(beadPlanFilename('CON', 'json')).toBe('拼豆-CON.json');
  });
  it('round-trips only the named chart and restores its materials from the road palette', () => {
    const file = beadPlanFile('图案', design);
    expect(file).toEqual({ format: 'petitmaker-beads', version: 1, name: '图案', width: 2, height: 1, cells: ['path-pink-board', null] });
    expect(readBeadPlanFile(JSON.parse(JSON.stringify(file)), [pink])).toEqual({ name: '图案', design });
  });

  it('rejects another file version, a mismatched cell count, and materials outside the road palette', () => {
    const file = beadPlanFile('图案', design);
    expect(readBeadPlanFile({ ...file, version: 3 }, [pink])).toBeNull();
    expect(readBeadPlanFile({ ...file, width: 3 }, [pink])).toBeNull();
    expect(readBeadPlanFile({ ...file, cells: ['print-field-line', null] }, [pink])).toBeNull();
  });
});
