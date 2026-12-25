// @vitest-environment jsdom
import { captureImageAttribution } from '../../../../../io/save/sections/image-attribution';
vi.mock('../../../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { runCommand } from '../../../../../editor/commands/run';
import { SECTION_LABELS } from '../../../../../io/save/facts';
import { ShareWindow } from '../../../../../ui/chrome/modals/export/ShareWindow';
import { useEditorStore } from '../../../../../state/store';
import { makeState } from '../../../../_support/map-state';
import { stubCanvasContext } from '../../../../_support/canvas-context';
import { TerrainType } from '../../../../../core/model/types';
import { createDefaultRegistry } from '../../../../../rules';
import { I18nProvider, translateFor } from '../../../../../i18n/context';

vi.mock('../../../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

vi.mock('../../../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: async () => true, notice: null }),
}));

vi.mock('../../../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../../../io/export/download')>()), downloadJSON: vi.fn(), downloadBlob: vi.fn() }));
import { downloadBlob, downloadJSON } from '../../../../../io/export/download';
import { reviewText } from '../../../../../pipelines/moderation/text/run/reviewer';
import { setStoreState, resetStore } from '../../../../_support/store';
import { createExecutor } from '../../../../../state/executor';

beforeEach(resetStore);

function mount() {
  const s = makeState(8, 8);
  const e = createExecutor(s, createDefaultRegistry());
  setStoreState({ gridState: s, commandExecutor: e, locale: 'en' });
  useEditorStore.getState().openShare('keep');
  return s;
}
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

describe('ExportJsonModal', () => {
  it('[FILE-43] offers Excel Terrain as a preset and downloads the workbook for a valid range', async () => {
    const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
    const context = stubCanvasContext({ fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(), setLineDash: vi.fn(),
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() });
    try {
      const state = mount();
      state.cells[0]![0]!.terrain = { type: TerrainType.Water, elevation: 0 };
      render(<ShareWindow />, { wrapper: W });
      fireEvent.click(screen.getByRole('button', { name: en('share.tab_friend') }));
      fireEvent.click(screen.getByRole('button', { name: en('export.excel_title') }));
      expect(screen.getByRole('img', { name: en('export.excel_title') })).toBeTruthy();
      const button = screen.getByRole('button', { name: en('export.excel_button') }) as HTMLButtonElement;
      fireEvent.click(screen.getByRole('button', { name: en('export.range_part') }));
      fireEvent.change(screen.getByLabelText(en('export.excel_from')), { target: { value: 'Z9' } });
      expect(button.disabled).toBe(true);
      expect(screen.getByRole('alert').textContent).toBe(en('export.excel_invalid'));
      fireEvent.change(screen.getByLabelText(en('export.excel_from')), { target: { value: 'a1' } });
      fireEvent.click(button);
      await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'petitmaker-Test-map.xlsx',
      ));
    } finally {
      context.mockRestore();
    }
  });

  it('preserves original image notes and explains each locked field', async () => {
    const state = mount();
    state.notes = { title: 'Garden', description: 'A riverside walk' };
    state.imageAttribution = captureImageAttribution(state);
    render(<ShareWindow />, { wrapper: W });
    expect((screen.getByLabelText('Title') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).disabled).toBe(true);
    const toggle = screen.getByRole('switch', { name: 'Title and description' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Help' })[0]!);
    expect(screen.getByText(translateFor('en', 'export.attribution_locked'))).toBeTruthy();
  });
  it('renders all section rows with size chips; generation disabled without a recipe', async () => {
    mount();
    render(<ShareWindow />, { wrapper: W });
    const optional = ['annotations', 'notes', 'generation', 'history', 'session', 'stats', 'catalog'] as const;
    for (const key of ['export.json_core', ...optional.map((section) => SECTION_LABELS[section])] as const) {
      expect(screen.getByText(translateFor('en', key), { exact: true })).toBeTruthy();
    }
    await waitFor(() => expect(screen.getAllByText(/KB|B$/).length).toBeGreaterThan(0));
    const gen = screen.getByRole('switch', { name: /generation/i });
    expect(gen.getAttribute('aria-disabled')).toBe('true');
  });
  it.each([true, false])('exports annotations according to their switch (%s)', async (include) => {
    vi.mocked(downloadJSON).mockClear();
    const state = mount();
    state.annotations = { items: [{ kind: 'chip', id: 'garden', tag: 'garden', x: 2, y: 3, size: 'm', color: '#B4D8A2' }], visible: false, locked: true };
    const { unmount } = render(<ShareWindow />, { wrapper: W });
    const toggle = screen.getByRole('switch', { name: 'Planning annotations' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    if (!include) fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloadJSON).toHaveBeenCalledOnce());
    const saved = JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]);
    expect(saved.annotations).toEqual(include ? state.annotations : undefined);
    expect(state.annotations.items).toHaveLength(1);
    unmount();
    vi.mocked(downloadJSON).mockClear();
  });
  it('[FILE-03] opens with the title and description left out for a map that has neither', async () => {
    vi.mocked(downloadJSON).mockClear();
    mount();
    render(<ShareWindow />, { wrapper: W });
    expect(screen.getByRole('switch', { name: 'Title and description' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalledOnce());
    expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]!).notes).toBeUndefined();
  });

  it('[FILE-03] carries a title written while the window stands open, unless the switch was turned by hand', async () => {
    mount();
    render(<ShareWindow />, { wrapper: W });
    const notes = () => screen.getByRole('switch', { name: 'Title and description' }).getAttribute('aria-checked');
    expect(notes()).toBe('false');
    // As the Title field of For a friend writes it.
    act(() => { useEditorStore.getState().setMapNotes({ title: 'Typed for the picture' }); });
    await waitFor(() => expect(notes()).toBe('true'));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Typed for the picture');
    // Cleared again, the fields stay: nothing folds under a hand that is retyping a title.
    act(() => { useEditorStore.getState().setMapNotes({ title: '' }); });
    await waitFor(() => expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe(''));
    expect(notes()).toBe('true');
    // Turned off by hand, the switch stays off whatever is written afterwards.
    fireEvent.click(screen.getByRole('switch', { name: 'Title and description' }));
    expect(notes()).toBe('false');
    act(() => { useEditorStore.getState().setMapNotes({ title: 'Written after the switch was turned' }); });
    await act(async () => { await Promise.resolve(); });
    expect(notes()).toBe('false');
  });

  it('[FILE-03] opens carrying the title and description of a map that has them, which it edits, offers no author field, and writes them only while Notes is on', async () => {
    vi.mocked(downloadJSON).mockClear();
    const s = mount();
    s.notes = { title: 'River garden' };
    render(<ShareWindow />, { wrapper: W });
    expect(screen.getByRole('switch', { name: 'Title and description' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByLabelText(/author/i)).toBeNull();
    const title = screen.getByLabelText('Title') as HTMLInputElement;
    expect(title.value).toBe('River garden');
    expect(title.maxLength).toBe(48);
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).maxLength).toBe(200);
    fireEvent.change(title, { target: { value: 'River garden, revised' } });
    expect(s.notes).toEqual({ title: 'River garden, revised' });
    const button = screen.getByRole('button', { name: 'Export' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalled());
    const calls = vi.mocked(downloadJSON).mock.calls;
    const json = JSON.parse(calls[calls.length - 1]![0]!);
    expect(json.notes).toEqual({ title: 'River garden, revised' });
    vi.mocked(downloadJSON).mockClear();
    fireEvent.click(screen.getByRole('switch', { name: 'Title and description' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalled());
    expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]!).notes).toBeUndefined();
  });

  it('[FILE-56] names the map file after the title its own check approved, and after the planet for a map without one', async () => {
    vi.mocked(downloadJSON).mockClear();
    const s = mount();
    render(<ShareWindow />, { wrapper: W });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadJSON).mock.calls[0]![1]).toMatch(new RegExp(`^petitmaker-${s.template.id}-\\d+\\.json$`));
    vi.mocked(downloadJSON).mockClear();
    // The export closed the window; it opens again on the same map, whose title field stands once the switch is on.
    act(() => { useEditorStore.getState().openShare('keep'); });
    fireEvent.click(await screen.findByRole('switch', { name: 'Title and description' }));
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Harbour town: east/west' } });
    const button = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadJSON).mock.calls[0]![1]).toBe('petitmaker-Harbour-town-east-west.json');
  });

  it('[UI-17] holds the map file while the text check refuses its title, until the title is left out of the file or changed', async () => {
    vi.mocked(downloadJSON).mockClear();
    vi.mocked(reviewText).mockImplementation(async (parts) => (
      parts.some((part) => part.text.includes('.example.com')) ? { allowed: false, reason: 'website', fields: ['title'] } : { allowed: true }
    ));
    try {
      const s = mount();
      s.notes = { title: 'garden.example.com' };
      render(<ShareWindow />, { wrapper: W });
      const file = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
      const refusal = await screen.findByRole('alert');
      expect(file.disabled).toBe(true);
      expect(refusal.id).not.toBe('');
      expect(file.getAttribute('aria-describedby')).toBe(refusal.id);
      // Left out of the file, the refused title holds nothing.
      fireEvent.click(screen.getByRole('switch', { name: 'Title and description' }));
      await waitFor(() => expect(file.disabled).toBe(false));
      expect(file.getAttribute('aria-describedby')).toBeNull();
      fireEvent.click(file);
      await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalledOnce());
      expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]!).notes).toBeUndefined();
      vi.mocked(downloadJSON).mockClear();
      // The export closed the window; opened again it carries the title, which is still refused, until it is changed.
      act(() => { useEditorStore.getState().openShare('keep'); });
      const again = await screen.findByRole('button', { name: 'Export' }) as HTMLButtonElement;
      await screen.findByRole('alert');
      expect(again.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Garden' } });
      await waitFor(() => expect(again.disabled).toBe(false));
      fireEvent.click(again);
      await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalledOnce());
      expect(JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]!).notes).toEqual({ title: 'Garden' });
    } finally {
      vi.mocked(reviewText).mockImplementation(async () => ({ allowed: true }));
      vi.mocked(downloadJSON).mockClear();
    }
  });

  it('exports only the chosen sections', async () => {
    mount();
    render(<ShareWindow />, { wrapper: W });
    fireEvent.click(screen.getByRole('switch', { name: /statistics/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalled());
    const json = JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]!);
    expect(json.stats).toBeTruthy();
    expect(json.history).toBeUndefined();
    expect(json.manifest.appVersion).toBeTruthy();
  });
  it('shows section choices prepared outside the window, before it opens and while it stands open', async () => {
    const statistics = () => screen.getByRole('switch', { name: translateFor('en', SECTION_LABELS.stats) }).getAttribute('aria-checked');
    const annotations = () => screen.getByRole('switch', { name: translateFor('en', SECTION_LABELS.annotations) }).getAttribute('aria-checked');
    mount();
    useEditorStore.getState().setModal('share', false);
    await act(() => runCommand('app.export_json', { stats: true }));
    render(<ShareWindow />, { wrapper: W });
    await waitFor(() => expect(statistics()).toBe('true'));
    expect(annotations()).toBe('true');
    await act(() => runCommand('app.export_json', { annotations: false }));
    await waitFor(() => expect(annotations()).toBe('false'));
    expect(statistics()).toBe('true');
  });
});
