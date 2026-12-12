import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../../../../state/store';
import { createDefaultRegistry } from '../../../../rules';
import { makeTemplate } from '../../../_support/map-state';
import { agentSessionPort } from '../../../../agent/exec/session-port';
import { makeToolDeps } from '../../../../agent/exec/tool-deps';
import { executeToolCall } from '../../../../agent/tools';
import type { AgentToolDeps } from '../../../../agent/tools';
import { serialize } from '../../../../io/save/json-codec';
import { deserialize } from '../../../_support/save-file';
import { CellZone } from '../../../../core/game/zones';
import { TOOL_LIMITS } from '../../../../agent/tools/defaults';

const s = () => useEditorStore.getState();
let deps: AgentToolDeps;
const run = (name: string, input: Record<string, unknown> = {}) => executeToolCall({ id: 'call', name, input }, deps);
const zone = { kind: 'zone', tag: null, cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }] };

beforeEach(() => {
  s().initMap(makeTemplate(20, 20), createDefaultRegistry());
  s().setRegion([], 'agent');
  deps = makeToolDeps({ vision: false, session: agentSessionPort });
});

describe('assistant annotation tools', () => {

  it('creates, reads, updates and removes notes through reversible editor history', async () => {
    const created = await run('set_annotation', zone);
    expect(created.isError).toBe(false);
    const note = s().gridState!.annotations!.items[0]!;
    expect(created.content).toContain(`id=${note.id}: 2 cells`);
    expect(JSON.parse((await run('get_annotations', { id: note.id })).content)).toEqual(note);
    expect((await run('set_annotation', { id: note.id, tag: 'garden' })).isError).toBe(false);
    expect(s().gridState!.annotations!.items[0]).toMatchObject({ id: note.id, tag: 'garden', cells: zone.cells });
    s().undoAnnotation(); expect(s().gridState!.annotations!.items[0]).toMatchObject({ tag: null });
    s().redoAnnotation(); expect(s().gridState!.annotations!.items[0]).toMatchObject({ tag: 'garden' });
    expect((await run('remove_annotation', { id: note.id })).isError).toBe(false);
    expect(s().gridState!.annotations!.items).toEqual([]);
    s().undoAnnotation(); expect(s().gridState!.annotations!.items).toHaveLength(1);
    expect(s().commandExecutor!.historyDepth()).toBe(0);
  });

  it.each([
    { kind: 'chip', tag: 'homes', x: 3.5, y: 4 },
    { kind: 'route', points: [{ x: 3.5, y: 4 }, { x: 6, y: 8 }], dashed: false },
    { kind: 'measure', points: [{ x: 3, y: 4 }, { x: 6, y: 4 }], flipped: true },
  ])('creates a $kind annotation', async (input) => {
    expect((await run('set_annotation', input)).isError).toBe(false);
    expect(s().gridState!.annotations!.items[0]).toMatchObject(input);
  });

  it.each([
    { kind: 'zone', cells: [] },
    { ...zone, cells: [{ x: 1.5, y: 2 }] },
    { ...zone, tag: 'arbitrary text' },
    { kind: 'chip', tag: null, x: 2, y: 2 },
    { kind: 'chip', tag: 'homes', x: Infinity, y: 2 },
    { kind: 'measure', points: [{ x: 2, y: 2 }, { x: 4, y: 4 }] },
    { kind: 'route', points: [{ x: 2, y: 2 }, { x: 25, y: 2 }] },
  ])('refuses invalid geometry or vocabulary without editing history', async (input) => {
    expect((await run('set_annotation', input)).isError).toBe(true);
    expect(s().annotationUndoLane).toEqual([]);
  });

  it('respects layer locks, visibility, map identity and the user draft', async () => {
    s().setAnnotationDraft({ ...zone, kind: 'zone', id: 'draft', color: '#FF8A7A', num: 1 });
    const draft = structuredClone(s().annotationDraft);
    s().setAnnotationsLocked(true);
    expect((await run('set_annotation', zone)).isError).toBe(true);
    s().setAnnotationsLocked(false); s().setAnnotationsVisible(false);
    expect((await run('set_annotation', zone)).isError).toBe(true);
    s().setAnnotationsVisible(true);
    expect((await run('set_annotation', zone)).isError).toBe(false);
    expect(s().annotationDraft).toEqual(draft);
    expect((await run('remove_annotation', { id: 'draft' })).isError).toBe(true);
    s().initMap(makeTemplate(10, 10), createDefaultRegistry());
    expect((await run('set_annotation', zone)).isError).toBe(true);
    expect(s().gridState!.annotations?.items ?? []).toEqual([]);
  });

  it('creates a note when a provider fills the id and the custom tag with empty text', async () => {
    const made = await run('set_annotation', { id: '', kind: 'chip', tag: 'homes', customTag: '', x: 3, y: 4 });
    expect(made.isError).toBe(false);
    expect(s().gridState!.annotations!.items).toMatchObject([{ kind: 'chip', tag: 'homes', x: 3, y: 4 }]);
    const drawn = await run('set_annotation', { id: ' ', kind: 'zone', tag: 'garden', customTag: '', shapes: [{ type: 'rect', x1: 6, y1: 6, x2: 8, y2: 8 }] });
    expect(drawn.isError).toBe(false);
    expect(s().gridState!.annotations!.items).toHaveLength(2);
    expect(s().gridState!.annotations!.customTags ?? []).toEqual([]);
  });

  it('gives notes that name no colour different colours, and a note sharing a tag the colour that tag already wears', async () => {
    const rect = (x1: number): Record<string, unknown> => ({ type: 'rect', x1, y1: 2, x2: x1 + 2, y2: 4 });
    for (const [i, tag] of (['homes', 'garden', 'farm'] as const).entries()) {
      expect((await run('set_annotation', { kind: 'zone', tag, shapes: [rect(2 + i * 4)] })).isError).toBe(false);
    }
    expect((await run('set_annotation', { kind: 'chip', customTag: 'Fish market', x: 3, y: 10 })).isError).toBe(false);
    const colours = (): string[] => s().gridState!.annotations!.items.map((n) => n.color);
    expect(new Set(colours()).size).toBe(4);

    expect((await run('set_annotation', { kind: 'zone', tag: 'garden', shapes: [rect(14)] })).isError).toBe(false);
    expect(colours()[4]).toBe(colours()[1]);

    // A colour the call names is kept, and an update keeps the note's own.
    const first = s().gridState!.annotations!.items[0]!;
    expect((await run('set_annotation', { id: first.id, size: 'l' })).isError).toBe(false);
    expect(colours()[0]).toBe(first.color);
  });

  it('draws the one zone a call asks for when every argument arrives filled, as a model on a route that sends them all wrote it', async () => {
    const sent = {
      id: '', kind: 'zone', customTag: 'Fountain garden', color: '#38BDF8', size: 'm',
      shapes: [{ type: 'rect', x1: 4, y1: 5, x2: 9, y2: 8, points: [{ x: 4, y: 5 }, { x: 9, y: 8 }], width: 1, x: 4, y: 5, cut: false }],
      clip: 'none', mode: 'replace', split: 2, axis: 'x', cells: [{ x: 4, y: 5 }], points: [{ x: 4, y: 5 }, { x: 9, y: 8 }], x: 4, y: 5, dashed: true, flipped: false,
    };
    const refused = await run('set_annotation', sent);
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/send split 1 or leave it out/);
    expect(s().gridState!.annotations?.items ?? []).toEqual([]);
    const made = await run('set_annotation', { ...sent, split: 1 });
    expect(made.isError).toBe(false);
    expect(made.content).toContain('Fountain garden');
    expect(s().gridState!.annotations!.items).toMatchObject([{ kind: 'zone', num: 1 }]);
    expect(s().gridState!.annotations!.items[0]).toMatchObject({ cells: expect.arrayContaining([{ x: 4, y: 5 }, { x: 9, y: 8 }]) });
    expect((s().gridState!.annotations!.items[0] as { cells: unknown[] }).cells).toHaveLength(24);
    const listed = await run('get_annotations', { id: '' });
    expect(listed.isError).toBe(false);
    expect(listed.content).toContain('Zones 1');
  });

  it('answers an edit that names no note with the notes that exist and how to create one', async () => {
    await run('set_annotation', { ...zone, customTag: 'Orchard' });
    const note = s().gridState!.annotations!.items[0]!;
    const lane = s().annotationUndoLane.length;
    for (const id of ['new', '#1', 'zone-new-1']) {
      const refused = await run('set_annotation', { id, kind: 'zone', tag: 'garden', cells: [{ x: 5, y: 5 }] });
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain(`"${id}"`);
      expect(refused.content).toContain(`"Orchard" id=${note.id}`);
      expect(refused.content).toMatch(/leave id out/);
    }
    const kept = await run('remove_annotation', { id: 'Orchard' });
    expect(kept.isError).toBe(true);
    expect(kept.content).toContain(`"Orchard" id=${note.id}`);
    expect((await run('get_annotations', { id: '#1' })).content).toContain(`"Orchard" id=${note.id}`);
    expect(s().gridState!.annotations!.items).toEqual([note]);
    expect(s().annotationUndoLane).toHaveLength(lane);
    await run('remove_annotation', { id: note.id });
    expect((await run('remove_annotation', { id: note.id })).content).toMatch(/holds no annotations/);
  });

  it.each([
    { kind: 'route', size: 'none', points: [{ x: 3, y: 4 }, { x: 6, y: 8 }] },
    { kind: 'measure', size: 'none', points: [{ x: 3, y: 4 }, { x: 6, y: 4 }] },
    { kind: 'chip', size: 'none', tag: 'homes', x: 3, y: 4 },
  ])('draws a $kind sent with the caption size of a zone that shows none', async (input) => {
    expect((await run('set_annotation', input)).isError).toBe(false);
    expect(s().gridState!.annotations!.items).toMatchObject([{ kind: input.kind }]);
  });

  it('checks both existing and replacement footprints against a selected region', async () => {
    await run('set_annotation', zone);
    const created = s().gridState!.annotations!.items[0]!;
    s().setRegion([{ x: 2, y: 2 }], 'agent'); deps = makeToolDeps({ vision: false, session: agentSessionPort });
    expect((await run('remove_annotation', { id: created.id })).isError).toBe(true);
    expect((await run('set_annotation', { id: created.id, cells: [{ x: 2, y: 2 }] })).isError).toBe(true);
    s().setRegion(zone.cells, 'agent'); deps = makeToolDeps({ vision: false, session: agentSessionPort });
    expect((await run('set_annotation', { id: created.id, cells: [{ x: 6, y: 2 }] })).isError).toBe(true);
    expect((await run('remove_annotation', { id: created.id })).isError).toBe(false);
  });

  it('accepts a route when its full path lies inside the selected region', async () => {
    s().setRegion(Array.from({ length: 5 }, (_, i) => ({ x: i + 2, y: 2 })), 'agent');
    deps = makeToolDeps({ vision: false, session: agentSessionPort });
    expect((await run('set_annotation', { kind: 'route', points: [{ x: 2, y: 2 }, { x: 6, y: 2 }] })).isError).toBe(false);
  });

  it('checks the space between route endpoints instead of only the endpoints', async () => {
    s().setRegion([{ x: 2, y: 2 }, { x: 6, y: 2 }], 'agent'); deps = makeToolDeps({ vision: false, session: agentSessionPort });
    expect((await run('set_annotation', { kind: 'route', points: [{ x: 2, y: 2 }, { x: 6, y: 2 }] })).isError).toBe(true);
  });

  const ids = () => s().gridState!.annotations!.items.map((n) => n.id);
  const zoneCells = (i: number) => {
    const n = s().gridState!.annotations!.items[i]!;
    return n.kind === 'zone' ? n.cells.map((c) => `${c.x},${c.y}`).sort() : [];
  };

  it('draws a zone from shapes, a cut shape subtracting, and summarizes it instead of echoing cells', async () => {
    const result = await run('set_annotation', { tag: 'homes', shapes: [
      { type: 'rect', x1: 2, y1: 2, x2: 9, y2: 7 },
      { type: 'band', points: [{ x: 2, y: 4 }, { x: 9, y: 4 }], width: 1, cut: true },
    ] });
    expect(result.isError).toBe(false);
    expect(result.content).toMatch(/#1 homes .*: 40 cells \(2,2\)-\(9,7\), 2 pieces/);
    expect(result.content).not.toContain('"x"');
    expect(zoneCells(0)).not.toContain('5,4');
  });

  it.each([
    [{ type: 'ellipse', x1: 2, y1: 2, x2: 10, y2: 6 }, (c: string[]) => c.includes('6,4') && !c.includes('2,2')],
    [{ type: 'ring', x1: 2, y1: 2, x2: 12, y2: 12, width: 2 }, (c: string[]) => c.includes('7,2') && !c.includes('7,7')],
    [{ type: 'polygon', points: [{ x: 2, y: 2 }, { x: 10, y: 2 }, { x: 2, y: 10 }] }, (c: string[]) => c.includes('3,3') && !c.includes('9,9')],
  ])('draws a %o shape', async (shape, holds) => {
    expect((await run('set_annotation', { tag: 'garden', shapes: [shape] })).isError).toBe(false);
    expect(holds(zoneCells(0))).toBe(true);
  });

  it('leaves cells other zones hold by default, overlaps them on clip ground, and fills only unclaimed ground', async () => {
    await run('set_annotation', { tag: 'entrance', shapes: [{ type: 'rect', x1: 0, y1: 9, x2: 19, y2: 10 }] });
    const blocks = await run('set_annotation', { tag: 'homes', shapes: [{ type: 'rect', x1: 0, y1: 0, x2: 19, y2: 19 }] });
    expect(blocks.content).toContain('Clipped 40 already in other zones');
    expect(zoneCells(1)).not.toContain('5,9');
    await run('set_annotation', { tag: 'water', clip: 'ground', shapes: [{ type: 'rect', x1: 4, y1: 8, x2: 6, y2: 11 }] });
    expect(zoneCells(2)).toContain('5,9');
    await run('remove_annotation', { id: ids()[1]! });
    expect((await run('set_annotation', { tag: 'forest', shapes: [{ type: 'fill', x: 1, y: 1 }] })).isError).toBe(false);
    const fill = zoneCells(2);
    expect(fill).toContain('19,0');
    expect(fill.some((c) => c.endsWith(',9') || c.endsWith(',15'))).toBe(false);
  });

  it('grows and carves an existing zone in place', async () => {
    await run('set_annotation', { tag: 'farm', shapes: [{ type: 'rect', x1: 2, y1: 2, x2: 4, y2: 4 }] });
    const id = ids()[0]!;
    await run('set_annotation', { id, mode: 'add', shapes: [{ type: 'rect', x1: 5, y1: 2, x2: 6, y2: 4 }] });
    expect(zoneCells(0)).toHaveLength(15);
    await run('set_annotation', { id, mode: 'cut', shapes: [{ type: 'rect', x1: 2, y1: 2, x2: 2, y2: 4 }] });
    expect(zoneCells(0)).toHaveLength(12);
  });

  it('creates a custom tag once and reuses it by its text', async () => {
    await run('set_annotation', { customTag: '咖啡馆', shapes: [{ type: 'rect', x1: 1, y1: 1, x2: 3, y2: 3 }] });
    await run('set_annotation', { kind: 'chip', customTag: '咖啡馆', x: 10, y: 10 });
    const notes = s().gridState!.annotations!;
    expect(notes.customTags).toEqual([{ id: expect.stringMatching(/^custom:/), text: '咖啡馆' }]);
    expect(notes.items.map((n) => (n as { tag?: string }).tag)).toEqual([notes.customTags![0]!.id, notes.customTags![0]!.id]);
    expect((await run('get_annotations')).content).toContain('#1 "咖啡馆"');
    s().undoAnnotation(); s().undoAnnotation();
    expect(s().gridState!.annotations!.customTags ?? []).toEqual([]);
  });

  it('[FILE-01] keeps every custom tag it names, emoji included, through a save and a reopen', async () => {
    // Two names alike up to a pair split by the save's limit, the second ending in another emoji.
    const blossoms = `a${'🌸'.repeat(23)}`;
    const daisy = `a${'🌸'.repeat(22)}🌼`;
    await run('set_annotation', { kind: 'chip', customTag: blossoms, x: 4, y: 4 });
    await run('set_annotation', { kind: 'chip', customTag: daisy, x: 8, y: 8 });
    await run('set_annotation', { kind: 'chip', customTag: '🌸 tea', x: 12, y: 12 });
    const live = s().gridState!;
    const back = deserialize(serialize(live), live.template).annotations!;
    expect(back.customTags).toEqual(live.annotations!.customTags);
    expect(back.items).toEqual(live.annotations!.items);
    expect(live.annotations!.customTags!.map((t) => t.text)).toContain('🌸 tea');
  });

  it('refuses shapes that leave no open ground', async () => {
    await run('set_annotation', { tag: 'homes', shapes: [{ type: 'rect', x1: 0, y1: 0, x2: 19, y2: 19 }] });
    const refused = await run('set_annotation', { tag: 'garden', shapes: [{ type: 'rect', x1: 2, y1: 2, x2: 4, y2: 4 }] });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('leave no cells');
  });

  it('refuses a zone larger than a save keeps', async () => {
    s().initMap(makeTemplate(80, 80), createDefaultRegistry());
    deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const refused = await run('set_annotation', { tag: 'farm', shapes: [{ type: 'rect', x1: 0, y1: 0, x2: 79, y2: 79 }] });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('at most 5000');
  });
  it('splits the open ground into districts within the side limit, edge to edge, around the plaza and the route', async () => {
    const W = 150, H = 100;
    // Unbuildable ground round the island and a locked landmark in its middle.
    const template = makeTemplate(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 4 || y < 3 || x >= W - 4 || y >= H - 3) template.zones[y]![x] = CellZone.Void;
    s().initMap(template, createDefaultRegistry());
    deps = makeToolDeps({ vision: false, session: agentSessionPort });
    s().gridState!.objects.set('anchor', { id: 'anchor', catalogId: '__plaza__', position: { x: 70, y: 40 }, rotation: 0, elevation: 0, width: 10, height: 14, locked: true });
    await run('set_annotation', { tag: 'entrance', size: 'none', shapes: [{ type: 'band', points: [{ x: 75, y: 3 }, { x: 75, y: 96 }], width: 3 }] });
    const result = await run('set_annotation', { kind: 'zone', split: 5 });
    expect(result.isError).toBe(false);
    const notes = s().gridState!.annotations!.items.filter((n) => n.kind === 'zone').slice(1);
    expect(notes).toHaveLength(5);
    expect(new Set(notes.map((n) => n.kind === 'zone' && n.color)).size).toBe(5);
    const owner = new Map<string, number>();
    for (const [k, n] of notes.entries()) {
      if (n.kind !== 'zone') continue;
      const xs = n.cells.map((c) => c.x), ys = n.cells.map((c) => c.y);
      expect(Math.max(...xs) - Math.min(...xs) + 1).toBeLessThanOrEqual(TOOL_LIMITS.districtSide);
      expect(Math.max(...ys) - Math.min(...ys) + 1).toBeLessThanOrEqual(TOOL_LIMITS.districtSide);
      for (const c of n.cells) {
        expect(owner.has(`${c.x},${c.y}`)).toBe(false);
        owner.set(`${c.x},${c.y}`, k);
      }
    }
    // Every open cell off the route and the landmark lies in one district, and none under them.
    for (let y = 3; y < H - 3; y++) for (let x = 4; x < W - 4; x++) {
      const underLandmark = x >= 70 && x < 80 && y >= 40 && y < 54, onRoute = x >= 74 && x <= 76;
      expect(owner.has(`${x},${y}`)).toBe(!underLandmark && !onRoute);
    }
    expect(result.content.split('\n').filter((l) => /^#\d+ .*\(\d+,\d+\)-\(\d+,\d+\) \d+x\d+/.test(l))).toHaveLength(5);
    // One undo step takes every district back.
    s().undoAnnotation();
    expect(s().gridState!.annotations!.items).toHaveLength(1);
  });

  it('refuses too few districts for the ground, naming how many it needs', async () => {
    s().initMap(makeTemplate(200, 100), createDefaultRegistry());
    deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const refused = await run('set_annotation', { kind: 'zone', split: 2 });
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/at least \d+ districts/);
    expect(s().gridState!.annotations?.items ?? []).toHaveLength(0);
  });
});
