// @vitest-environment jsdom
/** Saving a framed region as a blueprint: what the record keeps, the author offered next time, the
 *  original author a frame holding another author's placement names, and the Blueprint bar's commands run by id. */
import { beforeEach, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { armBlueprint, importBlueprintFile, lastBlueprintAuthor, originFor, placeArmedAt, saveBlueprint, unfoldBlueprintLibrary } from '../../../editor/editing/blueprint';
import { runCommand } from '../../../editor/commands/run';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { explorerUnfolded } from '../../../state/slices/blueprint';
import { useEditorStore } from '../../../state/store';
import { createGridState } from '../../../core/model/planet/template';
import { getMapTemplate } from '../../../config/maps';
import { createDefaultRegistry } from '../../../rules';
import { writePref } from '../../../platform/storage/prefs';
import { APP_VERSION } from '../../../platform/build/build-info';
import { open, scene, blueprintEditor, type Scene } from './_blueprints';
import { BLUEPRINT_NAME_MAX, encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { BLUEPRINT_MAX_SIDE } from '../../../tools/blueprint';

const review = vi.hoisted(() => ({ refused: new Set<string>() }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async (parts: readonly { text: string }[]) => ({ allowed: !parts.some((p) => review.refused.has(p.text)) })),
}));

const editor = blueprintEditor();
const store = () => useEditorStore.getState();

const ran = async (id: string, args: Record<string, unknown> = {}): Promise<string> => {
  const outcome = await runCommand(id, args);
  if (!outcome.ok) throw new Error(`${id} was refused: ${outcome.reason}`);
  return outcome.result;
};
const refused = async (id: string, args: Record<string, unknown> = {}): Promise<void> => {
  expect(await runCommand(id, args), `${id} ${JSON.stringify(args)}`).toMatchObject({ ok: false });
};

/** The save step standing on the scene's frame, reached as the controls reach it. */
async function atSaveStep(sc: Scene): Promise<void> {
  await ran('blueprints.frame');
  store().setRegion(terrainCellsUnder(sc.frame), 'blueprint');
  await ran('blueprints.frame_done');
}

beforeEach(() => {
  review.refused.clear();
});

async function save(draft: Parameters<typeof saveBlueprint>[0]): Promise<BlueprintRecord> {
  const out = await saveBlueprint(draft);
  if (typeof out === 'string') throw new Error(`refused: ${out}`);
  return out;
}

spec('BLUE-05', 'saves a frame with its name, author and folder', async () => {
  const sc = scene();
  open(sc.w);
  const before = Date.now();
  const record = await save({ frame: sc.frame, name: 'Terrace', author: 'Mei', folder: 'Gardens' });
  expect(record).toMatchObject({ name: 'Terrace', author: 'Mei', folder: 'Gardens', origin: null, appVersion: APP_VERSION });
  expect(record.savedAt).toBeGreaterThanOrEqual(before);
  expect(record.body).toMatchObject({ w: 4, h: 5 });
  expect(record.body.objects).toHaveLength(2);
  expect(editor.lib().records().map((r) => r.id)).toEqual([record.id]);
  expect(editor.lib().folders()).toContain('Gardens');

  const again = await save({ frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null });
  expect(again.id).not.toBe(record.id);

  expect(await saveBlueprint({ frame: { ...sc.frame, w: BLUEPRINT_MAX_SIDE + 8 }, name: 'Wide', author: 'Mei', folder: null })).toBe('too-big');
  expect(editor.lib().records()).toHaveLength(2);
});

spec('BLUE-05', 'the last author used is offered next time', async () => {
  const sc = scene();
  open(sc.w);
  expect(lastBlueprintAuthor()).toBeNull();
  await save({ frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null });
  expect(lastBlueprintAuthor()).toBe('Mei');
  await save({ frame: sc.frame, name: 'Terrace', author: null, folder: null });
  expect(lastBlueprintAuthor()).toBeNull();
});

spec('BLUE-12', 'a frame holding another author\'s placement names them as its original author, and an adaptation keeps the first original', async () => {
  const sc = scene();
  open(sc.w);
  const anns = await save({ frame: sc.frame, name: 'Terrace', author: 'Ann', folder: null });

  // Mei places Ann's blueprint and saves a frame around it.
  writePref('blueprintAuthor', 'Mei');
  armBlueprint(anns.id);
  placeArmedAt(sc.free);
  const around = { x: sc.free.x - 1, y: sc.free.y, w: 6, h: 6 };
  expect(originFor(around)).toBe('Ann');
  expect(originFor({ x: sc.free.x + 10, y: sc.free.y, w: 4, h: 4 })).toBeNull();
  const meis = await save({ frame: around, name: 'Terrace and path', author: 'Mei', folder: null });
  expect(meis).toMatchObject({ author: 'Mei', origin: 'Ann' });

  // Kai places Mei's adaptation: the original stays Ann.
  writePref('blueprintAuthor', 'Kai');
  armBlueprint(meis.id);
  const kaiAt = { x: sc.free.x + 7, y: sc.free.y };
  placeArmedAt(kaiAt);
  expect(originFor({ ...kaiAt, w: 6, h: 6 })).toBe('Ann');
});

spec('BLUE-12', 'an undone placement names no one, and redoing it names its original author again', async () => {
  const sc = scene();
  open(sc.w);
  const anns = await save({ frame: sc.frame, name: 'Terrace', author: 'Ann', folder: null });
  writePref('blueprintAuthor', 'Mei');
  armBlueprint(anns.id);
  placeArmedAt(sc.free);
  const spot = { x: sc.free.x, y: sc.free.y, w: 4, h: 5 };
  expect(originFor(spot)).toBe('Ann');
  sc.w.undo();
  expect(originFor(spot)).toBeNull();
  sc.w.redo();
  expect(originFor(spot)).toBe('Ann');
});

spec('BLUE-12', 'one\'s own and anonymous placements, and placements on another map, name no one', async () => {
  const sc = scene();
  open(sc.w);
  const own = await save({ frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null });
  const anonymous = await save({ frame: sc.frame, name: 'Terrace', author: null, folder: null });
  writePref('blueprintAuthor', 'Mei');
  armBlueprint(own.id);
  placeArmedAt(sc.free);
  armBlueprint(anonymous.id);
  placeArmedAt({ x: sc.free.x + 6, y: sc.free.y });
  expect(originFor({ x: sc.free.x, y: sc.free.y, w: 12, h: 6 })).toBeNull();

  writePref('blueprintAuthor', 'Kai');
  armBlueprint(own.id);
  placeArmedAt({ x: sc.free.x + 12, y: sc.free.y });
  expect(originFor({ x: sc.free.x + 12, y: sc.free.y, w: 4, h: 5 })).toBe('Mei');
  useEditorStore.getState().loadMap(createGridState(getMapTemplate(undefined)), createDefaultRegistry());
  expect(originFor({ x: sc.free.x + 12, y: sc.free.y, w: 4, h: 5 })).toBeNull();
});

spec('BLUE-11', 'an exported file imports into its folder, and a blueprint already held is skipped with a toast', async () => {
  const sc = scene();
  open(sc.w);
  const record = await save({ frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null });
  const text = encodeBlueprints([{ ...record, folder: 'Shared' }]);
  await importBlueprintFile(text);
  expect(editor.lib().records()).toHaveLength(1);
  expect(editor.toasts()).toEqual(['1 blueprint is already in the library and was skipped']);

  await editor.lib().remove([record.id]);
  await importBlueprintFile(text);
  expect(editor.lib().records().map((r) => [r.id, r.folder])).toEqual([[record.id, 'Shared']]);
  expect(editor.toasts().at(-1)).toBe('1 blueprint imported');

  await importBlueprintFile('{"format":"something-else"}');
  expect(editor.toasts().at(-1)).toMatch(/not a .* blueprint file/);
});

spec('BLUE-02', 'blueprints.arm arms a card as a press on it does, folds an open explorer as taking a card does, and disarms with no blueprint named', async () => {
  const sc = scene();
  open(sc.w);
  const terrace = await save({ frame: sc.frame, name: 'Terrace', author: null, folder: null });
  await ran('blueprints.arm', { blueprint: terrace.id });
  expect(store().blueprint.armed).toBe(terrace.id);
  await ran('blueprints.arm');
  expect(store().blueprint.armed).toBeNull();

  unfoldBlueprintLibrary(true);
  await ran('blueprints.arm', { blueprint: terrace.id });
  expect(explorerUnfolded(store().blueprintStep)).toBe(false);
  expect(store().blueprint.armed).toBe(terrace.id);

  // An unknown blueprint, another mode and a frame being drawn arm nothing.
  await ran('blueprints.arm');
  await refused('blueprints.arm', { blueprint: 'missing' });
  await refused('blueprints.arm', { blueprint: 7 });
  store().setEditMode({ mode: 'object' });
  await refused('blueprints.arm', { blueprint: terrace.id });
  store().setEditMode({ mode: 'blueprint' });
  await ran('blueprints.frame');
  await refused('blueprints.arm', { blueprint: terrace.id });
  expect(store().blueprint.armed).toBeNull();
});

spec('BLUE-05', 'blueprints.save refuses a refused, blank or overlong text and an unknown folder, and leaves the save step open with nothing saved', async () => {
  const sc = scene();
  open(sc.w);
  await atSaveStep(sc);
  review.refused.add('Refused name');
  review.refused.add('Refused author');
  await refused('blueprints.save', { name: 'Refused name' });
  await refused('blueprints.save', { name: 'Terrace', author: 'Refused author' });
  await refused('blueprints.save', { name: 'Terrace', author: '  ' });
  await refused('blueprints.save', { name: 'x'.repeat(BLUEPRINT_NAME_MAX + 1) });
  await refused('blueprints.save', { name: 'Terrace', author: 'x'.repeat(BLUEPRINT_NAME_MAX + 1) });
  await refused('blueprints.save', { name: 'Terrace', folder: 'Never made' });
  await refused('blueprints.save', { name: 7 });
  expect(editor.lib().records()).toHaveLength(0);
  expect(store().blueprintStep).toMatchObject({ at: 'save', pending: false });
});
