import { describe, expect, it } from 'vitest';
import { createExecutor as createJobExecutor } from '../../../agent/exec/executor';
import { newFileMap, openFileMap, type FileMap } from '../../../agent/exec/file-host';
import type { AgentToolDeps } from '../../../agent/tools';
import { jobCells } from '../../../agent/tools/cells';
import { drawShortlist } from '../../../agent/tools/reading/shortlist';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import type { GridState } from '../../../core/model/types';
import { inspectImportFile } from '../../../io/import/file';
import { canonicalize } from '../../../io/save/canonical';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { shownCustomTags, textVerdict } from '../../../state/text-check/text-verdicts';
import { TOOLS } from '../../../agent/tools';
import type { ToolSpec } from '../../../agent/tools/spec';
import { exportableState } from '../../../io/export/exportable';
import { carrying, writeSaveFileAsRead } from '../../../io/save/sections';
import { TEST_NAMING } from '../../_support/exportable';
import { planetFixture } from '../../_support/planet';

const PLANET = 'hexia';

/** The map a save file's text holds, read through the app's import. */
async function imported(text: string): Promise<GridState> {
  const read = await inspectImportFile(new Blob([text], { type: 'application/json' }), 'map.json');
  if (read.status !== 'ready') throw new Error(`the import refused the file: ${JSON.stringify(read)}`);
  expect(read.preview.warnings).toEqual([]);
  return read.preview.state;
}

const saved = (map: FileMap): string => {
  const file = map.save();
  if ('refused' in file) throw new Error('the save was refused');
  return file.text;
};

/** A new id reads `seq` and a counter under the suite's sequential ids; each run numbers its own from one. */
function withoutIds(text: string): string {
  const seen = new Map<string, string>();
  return text.replace(/\bseq[0-9a-z]+\b/g, (id) => seen.get(id) ?? (seen.set(id, `#${seen.size + 1}`), seen.get(id)!));
}

/** A map file with two custom tags, a zone and a chip that use them and a zone under a preset tag. */
function TAGGED(): string {
  const base = JSON.parse(saved(newFileMap(PLANET)!)) as Record<string, unknown>;
  const cells = [{ x: 40, y: 40 }, { x: 41, y: 40 }];
  return JSON.stringify({
    ...base,
    manifest: undefined,
    annotations: {
      visible: true, locked: false,
      customTags: [{ id: 'custom:a', text: 'orchard' }, { id: 'custom:b', text: 'market' }],
      items: [
        { kind: 'zone', id: 'n1', cells, color: '#4c9a52', tag: 'custom:a', num: 1 },
        { kind: 'chip', id: 'n2', x: 50, y: 44, tag: 'custom:b', size: 'm', color: '#4c9a52' },
        { kind: 'zone', id: 'n3', cells: [{ x: 60, y: 40 }], color: '#4c9a52', tag: 'homes', num: 2 },
      ],
    },
  });
}

/** The same numbers on every call of a new one, so two maps draw the same materials. */
function seeded(): () => number {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A small build with a refusal, a script, a step back and a step forward, then readings of it. */
const STEPS: readonly { name: string; args: Record<string, unknown> }[] = [
  { name: 'paint_terrain', args: { shape: 'rect', x1: 100, y1: 70, x2: 103, y2: 72, terrain: 'mountain', elevation: 1 } },
  { name: 'place_object', args: { catalogId: 'flower-protea', x: 106, y: 71 } },
  { name: 'place_object', args: { catalogId: 'flower-protea', x: 106, y: 71 } },
  { name: 'paint_terrain', args: { shape: 'rect', x1: 100, y1: 70, x2: 103, y2: 72, terrain: 'mountain' } },
  { name: 'run_script', args: { code: 'const r = R(105, 73, 122, 84);\ncourt(r.right(11), { open: [\'west\'] });\npond(r.left(6).inset(1));\nprint(look(r).text);' } },
  { name: 'place_object', args: { catalogId: 'flower-protea', x: 108, y: 71 } },
  { name: 'undo', args: { steps: 2 } },
  { name: 'redo', args: { steps: 1 } },
  { name: 'remove_object', args: { objectId: 'no-such-object' } },
  { name: 'inspect_region', args: { x1: 98, y1: 68, x2: 124, y2: 86 } },
  { name: 'get_objects', args: { x1: 98, y1: 68, x2: 124, y2: 86 } },
];

describe('the file host', () => {
  it('[ASST-102] answers each step as the in-app assistant\'s executor does on the same map, and leaves the same map', async () => {
    // The seam a job's loop calls: the job executor over the tool door, on the editor's executor over a detached map.
    const state = createGridState(getMapTemplate(PLANET));
    const executor = createExecutor(state, createDefaultRegistry());
    // A job's materials are drawn by the runner as its order is filed; the file host draws its map's the same way.
    const shortlist = drawShortlist(seeded(), jobCells(state, []));
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => executor, getRegion: () => [], shortlist };
    const job = createJobExecutor(deps);
    const inApp: { content: string; isError: boolean }[] = [];
    for (const [i, step] of STEPS.entries()) {
      const { content, isError } = await job.execute({ callId: `t${i}`, name: step.name, args: step.args });
      inApp.push({ content, isError });
    }

    const map = newFileMap(PLANET, 'flat', seeded())!;
    const outside: { content: string; isError: boolean }[] = [];
    for (const step of STEPS) outside.push(await map.host.call(step.name, step.args));

    expect(outside.map((a) => a.isError)).toEqual(inApp.map((a) => a.isError));
    expect(outside.map((a) => withoutIds(a.content))).toEqual(inApp.map((a) => withoutIds(a.content)));
    // The sequence holds what it is meant to: edits that land, a rule's refusal, an argument's refusal and a script.
    expect(inApp.map((a) => a.isError)).toEqual([false, false, true, true, false, false, false, false, true, false, false]);
    expect(inApp[2]!.content).toContain('V-PLACE-OVERLAP');
    expect(canonicalize(await imported(saved(map)))).toEqual(canonicalize(state));
    expect(state.objects.size).toBeGreaterThan(10);
  });

  it('[ASST-106] saves a file the app\'s import opens to the same map, and knows whether it has unsaved edits', async () => {
    const map = newFileMap(PLANET, 'original')!;
    expect(map.changed()).toBe(false);
    await map.host.call('paint_terrain', { shape: 'rect', x1: 100, y1: 70, x2: 103, y2: 72, terrain: 'mountain', elevation: 1 });
    await map.host.call('place_object', { catalogId: 'flower-protea', x: 106, y: 71 });
    expect(map.changed()).toBe(true);
    const text = saved(map);
    expect(map.changed()).toBe(false);

    const again = await openFileMap(text, 'map.json');
    if ('status' in again) throw new Error(`refused: ${JSON.stringify(again)}`);
    expect(again.warnings).toEqual([]);
    expect(again.map.planet.id).toBe(PLANET);
    expect(canonicalize(await imported(saved(again.map)))).toEqual(canonicalize(await imported(text)));
    expect((await again.map.host.call('get_objects', { x1: 100, y1: 68, x2: 110, y2: 74 })).content).toContain('flower-protea');
  });

  it('[ASST-105] refuses what the app\'s import refuses, for the same reason', async () => {
    const map = newFileMap(PLANET)!;
    await map.host.call('place_object', { catalogId: 'flower-protea', x: 106, y: 71 });
    const good = saved(map);
    const file = JSON.parse(good) as Record<string, unknown>;
    const cases: Record<string, string> = {
      'text that is not JSON': '{ "format": ',
      'a newer version': JSON.stringify({ ...file, version: 9999 }),
      'another planet': JSON.stringify({ ...file, templateId: 'no-such-planet' }),
      'objects that are no list': JSON.stringify({ ...file, objects: 'none' }),
    };
    for (const [what, text] of Object.entries(cases)) {
      const refusal = await openFileMap(text, 'map.json');
      const theirs = await inspectImportFile(new Blob([text]), 'map.json');
      expect(theirs.status, what).toBe('failed');
      expect(refusal, what).toEqual(theirs);
    }
    expect(await openFileMap('not a map', 'notes.txt')).toEqual(await inspectImportFile(new Blob(['not a map']), 'notes.txt'));
    expect(await openFileMap('not a map', 'notes.txt')).toEqual({ status: 'unsupported' });
  });

  it('[ASST-105] passes over an object whose item this version does not have, as the app\'s import does, so no tool repeats its id', async () => {
    const map = newFileMap(PLANET)!;
    await map.host.call('place_object', { catalogId: 'flower-protea', x: 106, y: 71 });
    await map.host.call('place_object', { catalogId: 'flower-sunflower', x: 110, y: 71 });
    const text = saved(map).replaceAll('flower-protea', 'no-such-item');
    const opened = await openFileMap(text, 'map.json');
    if ('status' in opened) throw new Error(`refused: ${JSON.stringify(opened)}`);
    const theirs = await inspectImportFile(new Blob([text]), 'map.json');
    if (theirs.status !== 'ready') throw new Error('the import refused the file');
    expect(canonicalize(await imported(saved(opened.map)))).toEqual(canonicalize(theirs.preview.state));
    const listed = (await opened.map.host.call('get_objects', { x1: 100, y1: 66, x2: 114, y2: 76 })).content;
    expect(listed).toContain('flower-sunflower');
    expect(listed).not.toContain('no-such-item');
    expect(await opened.map.host.read('petitmaker://map')).not.toContain('no-such-item');
  });

  it('[ASST-105] undoes only the steps of the session on an opened map', async () => {
    const first = newFileMap(PLANET)!;
    await first.host.call('place_object', { catalogId: 'flower-protea', x: 106, y: 71 });
    const opened = await openFileMap(saved(first), 'map.json');
    if ('status' in opened) throw new Error('refused');
    const { host } = opened.map;
    expect((await host.call('undo', { steps: 3 })).content).toBe('Undid 0 step(s).');
    await host.call('place_object', { catalogId: 'flower-protea', x: 110, y: 71 });
    expect((await host.call('undo', { steps: 3 })).content).toBe('Undid 1 step(s).');
    expect((await host.call('get_objects', { x1: 104, y1: 68, x2: 112, y2: 74 })).content).toMatch(/flower-protea[^\n]*\(106,71\)/);
    expect((await host.call('redo', {})).content).toBe('Redid 1 step(s).');
    expect(opened.map.changed()).toBe(true);
  });

  it('[ASST-106] keeps every custom tag and every note that uses one as the opened file held them, with the session\'s edits', async () => {
    const opened = await openFileMap(TAGGED(), 'map.json');
    if ('status' in opened) throw new Error(`refused: ${JSON.stringify(opened)}`);
    expect((await opened.map.host.call('paint_terrain', { shape: 'rect', x1: 100, y1: 70, x2: 103, y2: 72, terrain: 'mountain', elevation: 1 })).isError).toBe(false);
    const again = await imported(saved(opened.map));
    const source = await imported(TAGGED());

    expect(again.annotations).toEqual(source.annotations);
    expect(again.annotations?.customTags).toEqual([{ id: 'custom:a', text: 'orchard' }, { id: 'custom:b', text: 'market' }]);
    expect(again.annotations?.items.map((note) => ('tag' in note ? note.tag : null))).toEqual(['custom:a', 'custom:b', 'homes']);
    expect(canonicalize(again).cells).not.toBe(canonicalize(source).cells);
    // In the app the file's texts stand as any imported file's do: unchecked, so no surface shows one and no export carries one.
    expect(again.annotations!.customTags!.map((tag) => textVerdict(tag.text))).toEqual(['unchecked', 'unchecked']);
    expect(shownCustomTags(again)).toEqual([]);
    expect(exportableState(again, TEST_NAMING).annotations?.customTags).toBeUndefined();
  });

  it('[ASST-106] offers no tool that adds or changes a text, directly or from a script', async () => {
    const offered = await newFileMap(PLANET)!.host.tools();
    const writers = Object.entries(TOOLS as Record<string, ToolSpec>).filter(([, spec]) => spec.annotates || spec.sketches).map(([name]) => name);
    expect(writers).toEqual(['set_annotation', 'remove_annotation']);
    expect(offered.map((tool) => tool.name).filter((name) => writers.includes(name))).toEqual([]);

    const opened = await openFileMap(TAGGED(), 'map.json');
    if ('status' in opened) throw new Error(`refused: ${JSON.stringify(opened)}`);
    const { host } = opened.map;
    const zone = { kind: 'zone', customTag: 'a new text', shapes: [{ type: 'rect', x1: 60, y1: 60, x2: 64, y2: 64 }] };
    const retag = { id: 'n1', customTag: 'another text' };
    for (const [name, args] of [['set_annotation', zone], ['set_annotation', retag], ['remove_annotation', { id: 'n1' }]] as const) {
      expect((await host.call(name, args)).content, name).toBe(`Unknown tool "${name}".`);
    }
    const script = await host.call('run_script', {
      code: [zone, retag].map((args) => `print((await tools.set_annotation(${JSON.stringify(args)})).text);`).join('\n')
        + '\nprint((await tools.remove_annotation({ id: "n1" })).text);',
    });
    expect(script.content.match(/Annotation editing is unavailable in this editor\./g)).toHaveLength(3);
    expect((await imported(saved(opened.map))).annotations).toEqual((await imported(TAGGED())).annotations);
  });

  it('[ASST-106] keeps a custom planet\'s name as the opened file held it', async () => {
    const template = { ...planetFixture(), name: { en: 'Bay' } };
    const source = writeSaveFileAsRead(createGridState(template), { carry: carrying('annotations', 'notes'), pretty: false });
    if ('refused' in source) throw new Error('refused');
    const opened = await openFileMap(source.text, 'map.json');
    if ('status' in opened) throw new Error(`refused: ${JSON.stringify(opened)}`);
    expect(opened.map.planet.id).toBe(template.id);
    const again = await imported(saved(opened.map));
    expect(again.template.name).toEqual({ en: 'Bay' });
    expect(again.template.id).toBe(template.id);
  });
});
