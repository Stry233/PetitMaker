// @vitest-environment jsdom
/** Save and share's Title field takes any title and holds no export for it: once the title settles, at
 *  an export or as the window closes, another stored map that holds it is renamed to a free numbered title. */
vi.mock('../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({ useExportNotice: () => ({ request: async () => true, notice: null }) }));
vi.mock('../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../io/export/download')>()), downloadJSON: vi.fn(), downloadBlob: vi.fn() }));
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { makeState } from '../../_support/map-state';
import { resetStore, setStoreState } from '../../_support/store';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { useEditorStore } from '../../../state/store';
import { createExecutor } from '../../../state/executor';
import { createDefaultRegistry } from '../../../rules';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { __resetMapsShown } from '../../../editor/opening/map-library';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { downloadJSON } from '../../../io/export/download';

const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const titleField = () => screen.getByLabelText(en('export.field_title')) as HTMLInputElement;
let library: MapLibrary;
const storedTitles = async () => (await library.list()).map((entry) => entry.title).sort();

/** The browser keeps maps titled `others` beside the open map, which is titled `title` and stored nowhere yet. */
async function keepBeside(others: readonly string[], title: string): Promise<void> {
  library = createMapLibrary(memoryMapBackend());
  for (const taken of others) {
    const other = workingMap(taken);
    expect((await library.create(storedSave(other), mapFacts(other))).how).toBe('stored');
  }
  __setLiveMaps(library, tabWorld().open().ports);
  __resetMapsShown();
  const state = makeState(8, 8);
  state.notes = { title };
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
}

beforeEach(() => { resetStore(); vi.mocked(downloadJSON).mockClear(); });
afterEach(() => { __setLiveMaps(); __resetMapsShown(); });

describe('Save and share\'s title', () => {
  spec('FILE-54', 'exports a title another stored map holds and renames that map to a free numbered title', async () => {
    await keepBeside(['Harbour town', 'Harbour town 2'], 'Fresh field');
    act(() => { useEditorStore.getState().openShare('keep'); });
    render(<ShareWindow />, { wrapper: W });
    const save = screen.getByRole('button', { name: en('export.json_btn_export') }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));

    // Typed, the title is the map's at once; nothing is said and nothing waits.
    fireEvent.change(titleField(), { target: { value: 'Harbour town ' } });
    expect(useEditorStore.getState().gridState?.notes?.title).toBe('Harbour town ');
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(screen.queryByText(en('maps.title_taken'))).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(downloadJSON).toHaveBeenCalledOnce());
    expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]).notes.title.trim()).toBe('Harbour town');
    await waitFor(async () => expect(await storedTitles()).toEqual(['Harbour town 2', 'Harbour town 3']));
    expect(useEditorStore.getState().gridState?.notes?.title).toBe('Harbour town ');
  });

  spec('FILE-54', 'renames the other map as the window closes on the title, and leaves it for a title typed past it', async () => {
    await keepBeside(['Harbour town', 'harbour'], 'Fresh field');
    act(() => { useEditorStore.getState().openShare('friend'); });
    const { rerender } = render(<ShareWindow />, { wrapper: W });

    // A title that matched another map's only on the way to the one typed renames nothing; nor does another case.
    fireEvent.change(titleField(), { target: { value: 'Harbour' } });
    fireEvent.change(titleField(), { target: { value: 'Harbour town' } });
    act(() => { useEditorStore.getState().setModal('share', false); });
    rerender(<ShareWindow />);
    await waitFor(async () => expect(await storedTitles()).toEqual(['Harbour town 2', 'harbour']));
    expect(useEditorStore.getState().gridState?.notes?.title).toBe('Harbour town');
  });
});
