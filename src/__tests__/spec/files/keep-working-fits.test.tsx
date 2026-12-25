// @vitest-environment jsdom
/**
 * Keep working in Save and share offers only what fits in a file its import opens: the step history
 * at the depths that fit, and the assistant's conversation where it fits beside that history. The
 * import limit is lowered here so a small map's history passes it.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { setStoreState, resetStore } from '../../_support/store';
import { createExecutor } from '../../../state/executor';
import { createDefaultRegistry } from '../../../rules';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import { CommandType, TerrainType } from '../../../core/model/types';
import { inspectImportFile } from '../../../io/import/file';
import { packConversation } from '../../../io/save/sections/conversation';
import { seatMapConversation } from '../../../editor/live/map-conversation';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';

/** The import limit while a test sets one; the real one at 0. */
const limit = vi.hoisted(() => ({ bytes: 0 }));
vi.mock('../../../io/save/admission/limits', async (orig) => {
  const real = await orig<typeof import('../../../io/save/admission/limits')>();
  return { ...real, get MAX_IMPORT_BYTES() { return limit.bytes || real.MAX_IMPORT_BYTES; } };
});
vi.mock('../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../io/export/download')>()), downloadJSON: vi.fn() }));
import { downloadJSON } from '../../../io/export/download';
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (orig) => ({
  ...await orig<object>(), ReviewWorkerLease: class { dispose() {} }, reviewText: async () => ({ allowed: true }),
}));
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({ useExportNotice: () => ({ request: async () => true, notice: null }) }));
vi.mock('../../../ui/chrome/modals/review/use-map-review', () => ({
  useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }),
}));

const said = (key: Parameters<typeof translateFor>[1], params?: Record<string, string | number>): string => translateFor('en', key, params);
const bytes = (text: string): number => new Blob([text]).size;
const STEPS = 140;

/** A built-in planet whose undo history holds more repaints of a patch than the last steps a file may take. */
function mapWithHistory(): void {
  const state = createGridState(getMapTemplate('hexia'));
  const executor = createExecutor(state, createDefaultRegistry());
  const cells = Array.from({ length: 10 * 10 }, (_, i) => ({ x: 40 + (i % 10), y: 100 + Math.floor(i / 10) }));
  for (let step = 0; step < STEPS; step++) {
    expect(executor.execute({ type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 1 + (step % 3) }).success).toBe(true);
  }
  setStoreState({ gridState: state, commandExecutor: executor, locale: 'en' });
}

const historyRow = () => screen.getByRole('switch', { name: said('export.json_history') });

/** Save and share at Keep working, with the step history turned on as the window opens, once its sizes stand. */
async function openKeep(): Promise<void> {
  useEditorStore.getState().openShare('keep');
  render(<MotionConfig reducedMotion="always"><I18nProvider><ShareWindow /></I18nProvider></MotionConfig>);
  fireEvent.click(historyRow());
  await waitFor(() => expect(screen.queryAllByText(/KB|MB/).length).toBeGreaterThan(0));
}

const depth = (key: 'all' | 'recent') => screen.getByRole('button', { name: key === 'all' ? said('export.json_depth_all') : said('export.json_depth_last', { n: 100 }) });

/** The file Export downloads as the window stands. */
async function exported(): Promise<string> {
  vi.mocked(downloadJSON).mockClear();
  fireEvent.click(screen.getByRole('button', { name: said('export.json_btn_export') }));
  await waitFor(() => expect(downloadJSON).toHaveBeenCalledOnce());
  return vi.mocked(downloadJSON).mock.calls[0]![0] as string;
}

/** The file with every step and the file with the last steps, as the window writes them under the real
 *  limit; Export closes the window, so each is written from a window opened anew. */
async function fileSizes(): Promise<{ all: string; recent: string }> {
  await openKeep();
  const all = await exported();
  cleanup();
  await openKeep();
  fireEvent.click(depth('recent'));
  const recent = await exported();
  cleanup();
  return { all, recent };
}

const opens = async (text: string) => (await inspectImportFile(new File([text], 'map.json', { type: 'application/json' }), 'map.json')).status;

beforeEach(() => { resetStore(); limit.bytes = 0; mapWithHistory(); });
afterEach(() => { cleanup(); limit.bytes = 0; });

describe('Keep working offers only what fits in a file its import opens', () => {
  spec('FILE-67', 'offers only the last steps where every step does not fit, says why, and writes a file that opens', async () => {
    const { all, recent } = await fileSizes();
    expect(JSON.parse(all).history.entries).toHaveLength(STEPS);
    limit.bytes = Math.floor((bytes(all) + bytes(recent)) / 2);
    await openKeep();
    await waitFor(() => expect(depth('all').getAttribute('aria-disabled')).toBe('true'));
    expect(depth('recent').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('history-depth-no-room')).toBeTruthy();
    // A press on the depth that does not fit chooses nothing.
    fireEvent.click(depth('all'));
    expect(depth('recent').getAttribute('aria-pressed')).toBe('true');
    const file = await exported();
    expect(bytes(file)).toBeLessThanOrEqual(limit.bytes);
    expect(JSON.parse(file).history.entries).toHaveLength(100);
    expect(await opens(file)).toBe('ready');
  });

  spec('FILE-67', 'leaves the step history out, its row unavailable with its reason, where no depth fits', async () => {
    const { recent } = await fileSizes();
    limit.bytes = bytes(recent) - 4096;
    await openKeep();
    await waitFor(() => expect(historyRow().getAttribute('aria-disabled')).toBe('true'));
    expect(historyRow().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(said('export.json_history_no_room', { size: 56 }))).toBeTruthy();
    const file = await exported();
    expect(JSON.parse(file).history).toBeUndefined();
    expect(await opens(file)).toBe('ready');
  });

  spec('FILE-67', 'lets the conversation give way where it and the history chosen do not fit together', async () => {
    const { all } = await fileSizes();
    // A conversation whose words barely pack, so it takes room in the file.
    let seed = 11;
    const words = Array.from({ length: 3000 }, () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed.toString(36); }).join('');
    const carried = { v: 3, nextSeq: 3, events: [{ seq: 1, at: 1, kind: 'order', text: 'a farm', mapContext: '' }, { seq: 2, at: 2, kind: 'jobEnd', outcome: 'done', summary: words }] };
    const off = seatMapConversation({
      holds: () => true, unplaced: () => false, current: () => carried,
      fits: async () => 'fits', passed: () => carried, release: () => {}, read: () => ({ jobs: 1 }), check: async () => 'allowed', bring: () => true,
    });
    try {
      limit.bytes = bytes(all) + Math.floor(bytes(JSON.stringify(packConversation(carried))) / 2);
      await openKeep();
      const row = () => screen.getByRole('switch', { name: said('export.json_conversation') });
      await waitFor(() => expect(row().getAttribute('aria-disabled')).toBe('true'));
      expect(screen.getByText(said('export.json_conversation_no_room', { size: 56 }))).toBeTruthy();
      expect(depth('all').getAttribute('aria-pressed')).toBe('true');
      // With the last steps chosen, the conversation fits beside them and can be carried.
      fireEvent.click(depth('recent'));
      await waitFor(() => expect(row().getAttribute('aria-disabled')).not.toBe('true'));
      fireEvent.click(row());
      const file = await exported();
      expect(bytes(file)).toBeLessThanOrEqual(limit.bytes);
      expect(JSON.parse(file).conversation).toBeDefined();
      expect(await opens(file)).toBe('ready');
    } finally {
      off();
    }
  });
});
