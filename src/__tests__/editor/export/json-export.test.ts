// @vitest-environment jsdom
/** The save file's export through its verb: the notice, the map check, a run overtaken by a change,
 *  the words' check and the write, and the one rule both export windows grey Export by. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { makeState } from '../../_support/map-state';
import { resetStore, setStoreState } from '../../_support/store';
import { exportJson, initialSections } from '../../../editor/export/json-export';
import { exportUnavailable } from '../../../editor/export/availability';
import type { MapReview } from '../../../editor/review/map-review';
import type { ReviewResult } from '../../../editor/review/text-review';
import { CommandType, TerrainType } from '../../../core/model/types';
import { translate } from '../../../i18n/context';
import { MAX_IMPORT_BYTES } from '../../../io/save/admission/limits';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { seatMapConversation } from '../../../editor/live/map-conversation';

vi.mock('../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../io/export/download')>()), downloadJSON: vi.fn() }));
import { downloadJSON } from '../../../io/export/download';
// The writer as it is, unless a test has it refuse a file.
vi.mock('../../../io/save/sections', async (orig) => {
  const real = await orig<typeof import('../../../io/save/sections')>();
  return { ...real, writeSaveFile: vi.fn(real.writeSaveFile) };
});
import { writeSaveFile } from '../../../io/save/sections';

const available = { generation: false, provenance: false, conversation: false };
const sections = { ...initialSections(available, false), notes: true };
const notes = { title: 'Garden', description: '' };

function hooks(over: { notice?: boolean; map?: MapReview; words?: ReviewResult } = {}) {
  return {
    checkMap: vi.fn(async () => over.map ?? { status: 'clear' } as MapReview),
    cancelMapCheck: vi.fn(),
    checkText: vi.fn(async () => over.words ?? { allowed: true } as ReviewResult),
    confirmNotice: vi.fn(async () => over.notice ?? true),
    begin: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  resetStore();
  vi.mocked(downloadJSON).mockClear();
  const state = makeState(8, 8);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
});

describe('exportJson', () => {
  it('writes the file once the notice is confirmed and the map check passes, and marks the map exported', async () => {
    const h = hooks();
    const outcome = await exportJson({ sections, notes }, { ...h, signal: new AbortController().signal });
    expect(outcome.status).toBe('done');
    expect(h.checkText).toHaveBeenCalledWith([{ field: 'title', text: 'Garden' }]);
    expect(vi.mocked(downloadJSON)).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]).notes).toMatchObject({ title: 'Garden' });
    expect(useEditorStore.getState().exportedAt).not.toBeNull();
  });

  it('writes nothing when the notice is declined, the map check refuses, the words are refused or a change overtakes it', async () => {
    const declined = hooks({ notice: false });
    expect((await exportJson({ sections, notes }, { ...declined, signal: new AbortController().signal })).status).toBe('stopped');
    expect(declined.cancelMapCheck).toHaveBeenCalled();

    const blocked = hooks({ map: { status: 'blocked', kind: 'image' } });
    expect((await exportJson({ sections, notes }, { ...blocked, signal: new AbortController().signal })).status).toBe('stopped');

    const refused = hooks({ words: { allowed: false, fields: ['title'] } as ReviewResult });
    expect((await exportJson({ sections, notes }, { ...refused, signal: new AbortController().signal })).status).toBe('held');

    const run = new AbortController();
    const overtaken = hooks();
    overtaken.begin.mockImplementation(async () => { run.abort(); });
    expect((await exportJson({ sections, notes }, { ...overtaken, signal: run.signal })).status).toBe('stopped');

    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
    expect(useEditorStore.getState().exportedAt).toBeNull();
  });
});

describe('a save file past the import limit', () => {
  it('[FILE-13] is not written: the export says the file would be too large to import and downloads nothing', async () => {
    const side = 200;
    const state = makeState(side, side);
    const executor = createExecutor(state, createDefaultRegistry());
    const cells = Array.from({ length: side * side }, (_, i) => ({ x: i % side, y: Math.floor(i / side) }));
    // Each stroke repaints the whole map, so the history holds every cell once per stroke.
    for (let elevation = 1; elevation <= 4; elevation++) {
      const stroke = executor.beginStroke();
      expect(executor.execute({ type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation }).success).toBe(true);
      stroke.commit();
    }
    setStoreState({ gridState: state, commandExecutor: executor });
    const heard: string[] = [];
    const stop = setToastPresenter((text) => { heard.push(text); });
    const withHistory = { ...sections, history: true, session: false };

    const pretty = await exportJson({ sections: { ...withHistory, pretty: true }, notes }, { ...hooks(), signal: new AbortController().signal });
    expect(pretty.status).toBe('failed');
    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
    expect(heard).toEqual([translate('export.json_too_large', { size: MAX_IMPORT_BYTES / (1024 * 1024) })]);
    expect(useEditorStore.getState().exportedAt).toBeNull();

    // With the conversation in the file as well, the notice is the same.
    const carried = { v: 3, nextSeq: 3, events: [{ seq: 1, at: 1, kind: 'order', text: 'a farm', mapContext: '' }, { seq: 2, at: 2, kind: 'jobEnd', outcome: 'done' }] };
    const off = seatMapConversation({
      holds: () => true, unplaced: () => false, current: () => carried,
      fits: async () => 'fits', passed: () => carried, release: () => {}, read: () => ({ jobs: 1 }), check: async () => 'allowed', bring: () => true,
    });
    heard.length = 0;
    const withConversation = { ...withHistory, conversation: true, pretty: true };
    const carrying = await exportJson({ sections: withConversation, notes }, { ...hooks(), signal: new AbortController().signal });
    off();
    expect(carrying.status).toBe('failed');
    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
    expect(heard).toEqual([translate('export.json_too_large', { size: MAX_IMPORT_BYTES / (1024 * 1024) })]);

    const compact = await exportJson({ sections: { ...withHistory, pretty: false }, notes }, { ...hooks(), signal: new AbortController().signal });
    expect(compact.status).toBe('done');
    expect(new Blob([vi.mocked(downloadJSON).mock.calls[0]![0]]).size).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
    stop();
  });
});

describe('a save file the writer refuses', () => {
  it('[FILE-13] is not written, and each cause is told: the size, or on the row the conversation past its own', async () => {
    const carried = { v: 3, nextSeq: 3, events: [{ seq: 1, at: 1, kind: 'order', text: 'a farm', mapContext: '' }, { seq: 2, at: 2, kind: 'jobEnd', outcome: 'done' }] };
    const off = seatMapConversation({
      holds: () => true, unplaced: () => false, current: () => carried,
      fits: async () => 'fits', passed: () => carried, release: () => {}, read: () => ({ jobs: 1 }), check: async () => 'allowed', bring: () => true,
    });
    const heard: string[] = [];
    const stop = setToastPresenter((text) => { heard.push(text); });
    const press = () => exportJson({ sections: { ...sections, conversation: true }, notes }, { ...hooks(), signal: new AbortController().signal });
    vi.mocked(writeSaveFile).mockReturnValueOnce({ refused: 'too-large' });
    expect(await press()).toEqual({ status: 'failed' });
    expect(heard).toEqual([translate('export.json_too_large', { size: MAX_IMPORT_BYTES / (1024 * 1024) })]);
    // A conversation past the size one may have in a file is told on its row, not in a notice.
    vi.mocked(writeSaveFile).mockReturnValueOnce({ refused: 'conversation-too-long' });
    expect(await press()).toEqual({ status: 'stopped', conversation: 'too-long' });
    expect(heard.length).toBe(1);
    off();
    stop();
    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
    expect(useEditorStore.getState().exportedAt).toBeNull();
  });
});

describe('when Export is unavailable', () => {
  const standing = { exporting: false, composing: false, map: { pending: false, blocked: false }, words: 'approved' as const };

  it('is the same rule for both windows, apart from words the export checks itself', () => {
    expect(exportUnavailable(standing, true)).toBe(false);
    for (const over of [{ exporting: true }, { composing: true }, { map: { pending: true, blocked: false } }, { map: { pending: false, blocked: true } }, { words: 'refused' as const }]) {
      expect(exportUnavailable({ ...standing, ...over }, true), JSON.stringify(over)).toBe(true);
      expect(exportUnavailable({ ...standing, ...over }, false), JSON.stringify(over)).toBe(true);
    }
    expect(exportUnavailable({ ...standing, words: 'unsettled' }, true)).toBe(false);
    expect(exportUnavailable({ ...standing, words: 'unsettled' }, false)).toBe(true);
  });
});
