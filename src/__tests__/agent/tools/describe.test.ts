import { describe, it, expect } from 'vitest';
import { toolVerbKey, displayAgentText } from '../../../agent/tools/labels';
import { describeToolQuestion, describeToolSubject, describeWorkSubject } from '../../../agent/tools/describe';
import { workTools } from '../../../agent/core/tool-result';
import { TOOL_FACTS, TOOL_NAMES } from '../../../agent/tools';
import { writesMap } from '../../../agent/core/tool-facts';
import { translateFor } from '../../../i18n/context';
import { translations } from '../../../i18n/translations';
import type { Locale } from '../../../core/model/locale';
import type { TextKey } from '../../../i18n/keys';

// The real table, so a key the line asks for but no locale defines shows up here
// as the raw key rather than as copy.
const tr = (loc: Locale = 'en') => (k: TextKey, p?: Record<string, string | number>) => translateFor(loc, k, p);
const en = tr();
/** Text a call chose, as an English question quotes it. */
const q = (text: string): string => en('agent.dc_quoted', { text });

/** One typical input per tool the panel can describe, so a locale sweep sees the
 *  connecting words of every describer, not just the ones with no arguments. */
const CALLS: { name: string; input: Record<string, unknown> }[] = [
  { name: 'paint_terrain', input: { rect: { x1: 2, y1: 2, x2: 8, y2: 6 }, terrain: 'mountain', elevation: 3, smooth: 'round' } },
  { name: 'paint_terrain', input: { circle: { cx: 4, cy: 4, r: 3 }, terrain: 'water', elevation: 0 } },
  { name: 'paint_terrain', input: { cells: [{ x: 1, y: 1 }, { x: 2, y: 2 }], terrain: 'mountain', elevation: 1 } },
  { name: 'paint_terrain', input: { rect: { x1: 1, y1: 1, x2: 9, y2: 9 }, outline: true, terrain: 'mountain', elevation: 2 } },
  { name: 'erase_terrain', input: { line: { x1: 1, y1: 2, x2: 9, y2: 9, width: 2 } } },
  { name: 'clear_area', input: { rect: { x1: 1, y1: 1, x2: 4, y2: 4 } } },
  { name: 'place_object', input: { catalogId: 'building-myhouse', x: 3, y: 4, rotation: 90 } },
  { name: 'remove_object', input: { objectId: 'obj-7' } },
  { name: 'rotate_object', input: { objectId: 'obj-7', rotation: 180 } },
  { name: 'trim_corner', input: { x: 3, y: 4, corner: 'TL', style: 'fan' } },
  { name: 'build_road', input: { catalogId: 'path-overgrown-dirt', line: { x1: 1, y1: 1, x2: 8, y2: 1 } } },
  { name: 'scatter_objects', input: { catalogIds: ['tree-a', 'tree-b', 'tree-c'], count: 30 } },
  { name: 'scatter_objects', input: { catalogIds: ['flora-a'], count: 5, rect: { x1: 1, y1: 1, x2: 6, y2: 6 } } },
  { name: 'sculpt_terrace', input: { cx: 10, cy: 10, baseRadius: 6, tiers: 3 } },
  { name: 'carve_river', input: { points: [{ x: 1, y: 2 }, { x: 9, y: 9 }], width: 3 } },
  { name: 'copy_area', input: { x1: 2, y1: 2, x2: 6, y2: 5, copies: [{ x: 10, y: 2 }, { x: 18, y: 2 }] } },
  { name: 'place_set', input: { kind: 'dining', x1: 2, y1: 2, x2: 8, y2: 6, facing: 'south', theme: 'cafe' } },
  { name: 'sculpt_wall', input: { x1: 2, y1: 2, x2: 20, y2: 8, crest: 3, flood: true } },
  { name: 'undo', input: { steps: 2 } },
  { name: 'update_plan', input: { stages: [{ label: 'Shape the hill' }, { label: 'Lay the paths' }, { label: 'Plant' }, { label: 'Review' }] } },
];

/** The cells a call's shape covers, as a caller holding the map counts them. */
const cells = (input: Record<string, unknown>): number => {
  const rect = (input.rect ?? input) as Record<string, number>;
  return Array.isArray(input.cells) ? input.cells.length
    : Number.isFinite(rect.x1) ? (Math.abs(rect.x2! - rect.x1!) + 1) * (Math.abs(rect.y2! - rect.y1!) + 1) : 0;
};
const NAMES = { catalog: (id: string) => `the ${id}`, object: () => 'Oak tree', cells };
const HELPER = { name: 'delegate_task', input: { label: 'Quay houses', x1: 62, y1: 44, x2: 72, y2: 52, zone: 3 } };
const PLACES = /\(\s*-?\d+\s*,\s*-?\d+\s*\)|→|#\d/;

describe('describeToolQuestion (what an approval asks)', () => {
  it('keeps tool identifiers out of displayed prose in every locale without changing the source', () => {
    const source = 'delegate_task paint_water fill_terrian paint_terrain';
    for (const locale of Object.keys(translations) as Locale[]) {
      const shown = displayAgentText(source, tr(locale));
      expect(shown).not.toMatch(/delegate_task|paint_water|fill_terrian|paint_terrain/);
      expect(shown).not.toContain('agent.');
    }
    expect(source).toContain('delegate_task');
  });

  it('[ASST-17] never prints a coordinate, a box, an arrow or a zone number, in any locale', () => {
    for (const loc of Object.keys(translations) as Locale[]) {
      for (const call of [...CALLS, HELPER, { name: 'paint_terrain', input: { zone: 4, terrain: 'water', elevation: 0 } }]) {
        const text = describeToolQuestion(call, tr(loc), NAMES);
        expect(text, `${loc} ${call.name}: ${text}`).not.toMatch(PLACES);
        expect(text, `${loc} ${call.name}: ${text}`).not.toMatch(/agent\.|units\.|[{}"]/);
      }
    }
  });

  it('[ASST-17] says the step, what it works on by name, and how much', () => {
    const asked = (name: string, input: Record<string, unknown>) => describeToolQuestion({ name, input }, en, NAMES);
    expect(asked('place_object', { catalogId: 'building-home', x: 3, y: 4 })).toBe(`${en(toolVerbKey('place_object'))} (the building-home)`);
    expect(asked('remove_object', { objectId: 'obj-7' })).toBe(`${en(toolVerbKey('remove_object'))} (Oak tree)`);
    expect(asked('paint_terrain', { rect: { x1: 2, y1: 2, x2: 8, y2: 6 }, terrain: 'water', elevation: 0 }))
      .toBe(`${en(toolVerbKey('paint_terrain'))} (35 cells)`);
    expect(asked('scatter_objects', { catalogIds: ['tree-a', 'tree-b', 'tree-c'], count: 30 }))
      .toBe(`${en(toolVerbKey('scatter_objects'))} (the tree-a, the tree-b +1, 30 objects)`);
    expect(asked('delegate_task', HELPER.input)).toBe(`${en(toolVerbKey('delegate_task'))} (${q('Quay houses')}, 99 cells)`);
    expect(asked('redo', { steps: 2 })).toBe(`${en(toolVerbKey('redo'))} (2 steps)`);
  });

  it('[ASST-17] never emits JSON braces for any write tool with typical inputs', () => {
    for (const name of TOOL_NAMES.filter((n) => writesMap(TOOL_FACTS, n))) {
      const text = describeToolQuestion({ name, input: { x: 1, y: 2, w: 3, h: 4, catalogId: 'path-overgrown-dirt' } }, en);
      expect(text).not.toMatch(/[{}"]/);
      expect(text).toContain(en(toolVerbKey(name)));
      if (name.includes('_')) expect(text).not.toContain(name);
    }
  });

  it('names the plan being approved: stages counted, first three labels, +N tail past three', () => {
    const stages = [{ label: 'Shape the hill' }, { label: 'Lay the paths' }, { label: 'Plant' }, { label: 'Review' }];
    expect(describeToolQuestion({ name: 'update_plan', input: { stages } }, en))
      .toBe(`${en(toolVerbKey('update_plan'))} (4 stages: ${q('Shape the hill')}, ${q('Lay the paths')}, ${q('Plant')} +1)`);
    expect(describeToolQuestion({ name: 'update_plan', input: { stages: stages.slice(0, 3) } }, en))
      .toBe(`${en(toolVerbKey('update_plan'))} (3 stages: ${q('Shape the hill')}, ${q('Lay the paths')}, ${q('Plant')})`);
  });

  it('says the step alone where the call names nothing it can word', () => {
    expect(describeToolQuestion({ name: 'update_plan', input: {} }, en)).toBe(en(toolVerbKey('update_plan')));
    expect(describeToolQuestion({ name: 'update_plan', input: { stages: 'not-an-array' } }, en)).toBe(en(toolVerbKey('update_plan')));
    expect(describeToolQuestion({ name: 'delegate_task', input: { task: 'raise a hill' } }, en)).toBe(`${en(toolVerbKey('delegate_task'))} (${q('raise a hill')})`);
    expect(describeToolQuestion({ name: 'mystery_tool', input: { a: 1, b: 'x', deep: { no: 1 } } }, en)).toBe(en('agent.verb_operation'));
  });
});

describe('describeToolSubject (what a step names in the panel)', () => {
  const names = { catalog: (id: string) => `the ${id}`, object: () => undefined };

  it('[ASST-70] never prints a coordinate, a box or a zone number, whatever the call', () => {
    for (const call of [...CALLS, HELPER, { name: 'paint_terrain', input: { zone: 4, terrain: 'water', elevation: 0 } }]) {
      const said = describeToolSubject(call, en, names) ?? '';
      expect(said, `${call.name}: ${said}`).not.toMatch(PLACES);
    }
  });

  it('[ASST-70] names the item a step places and the helper a step briefs', () => {
    expect(describeToolSubject({ name: 'place_object', input: { catalogId: 'building-myhouse', x: 3, y: 4 } }, en, names)).toBe('the building-myhouse');
    expect(describeToolSubject(HELPER, en, names)).toBe('Quay houses');
    expect(describeToolSubject({ name: 'clear_area', input: { rect: { x1: 1, y1: 1, x2: 4, y2: 4 } } }, en, names)).toBeUndefined();
  });

  it('[ASST-70] names a step of several edits by the things its edits placed and by the edit that changed most', () => {
    const work = [
      { name: 'inspect_region', calls: 1, cells: 0, objects: 0 },
      { name: 'place_object', write: true as const, calls: 2, cells: 0, objects: 2, items: ['bridge-plank'] },
      { name: 'build_road', write: true as const, calls: 3, cells: 0, objects: 55, items: ['path-overgrown-dirt'] },
      { name: 'scatter_objects', write: true as const, calls: 0, cells: 0, objects: 0, items: ['tree-fir'] },
    ];
    expect(workTools(work)).toEqual(['build_road', 'place_object']);
    expect(describeWorkSubject(work, names)).toEqual(['the bridge-plank', 'the path-overgrown-dirt']);
  });

  it('[ASST-70] names a step of several calls that changed nothing by what it looked at, and one whose edits were refused by the edit', () => {
    expect(workTools([{ name: 'inspect_region', calls: 2, cells: 0, objects: 0 }, { name: 'check_build', calls: 1, cells: 0, objects: 0 }])).toEqual(['inspect_region', 'check_build']);
    expect(workTools([{ name: 'inspect_region', calls: 1, cells: 0, objects: 0 }, { name: 'place_object', write: true, calls: 0, cells: 0, objects: 0 }])).toEqual(['place_object']);
    expect(workTools(undefined)).toEqual([]);
    expect(describeWorkSubject([{ name: 'inspect_region', calls: 2, cells: 0, objects: 0 }], names)).toEqual([]);
  });
});
