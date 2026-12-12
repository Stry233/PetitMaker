// @vitest-environment jsdom
import { captureImageAttribution } from '../../../../../io/save/image-attribution';
vi.mock('../../../../../ui/chrome/modals/export/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { runCommand } from '../../../../../editor/commands/run';
import { SECTION_LABELS } from '../../../../../io/save/facts';
import { ShareWindow } from '../../../../../ui/chrome/modals/export/ShareWindow';
import { useEditorStore } from '../../../../../state/store';
import { makeState } from '../../../../_support/map-state';
import { createDefaultRegistry } from '../../../../../rules';
import { I18nProvider, translateFor } from '../../../../../i18n/context';

vi.mock('../../../../../pipelines/moderation/text/reviewer', async (original) => ({
  ...await original<typeof import('../../../../../pipelines/moderation/text/reviewer')>(),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

vi.mock('../../../../../ui/chrome/modals/export/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: async () => true, notice: null }),
}));

vi.mock('../../../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../../../io/export/download')>()), downloadJSON: vi.fn() }));
import { downloadJSON } from '../../../../../io/export/download';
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
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    await waitFor(() => expect(downloadJSON).toHaveBeenCalledOnce());
    const saved = JSON.parse(vi.mocked(downloadJSON).mock.calls[0]![0]);
    expect(saved.annotations).toEqual(include ? state.annotations : undefined);
    expect(state.annotations.items).toHaveLength(1);
    unmount();
    vi.mocked(downloadJSON).mockClear();
  });
  it('edits the map\'s own title and description, offers no author field, and writes them only while Notes is on', async () => {
    const s = mount();
    s.notes = { title: 'River garden' };
    render(<ShareWindow />, { wrapper: W });
    fireEvent.click(screen.getByRole('switch', { name: 'Title and description' }));
    expect(screen.queryByLabelText(/author/i)).toBeNull();
    const title = screen.getByLabelText('Title') as HTMLInputElement;
    expect(title.value).toBe('River garden');
    expect(title.maxLength).toBe(48);
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).maxLength).toBe(200);
    fireEvent.change(title, { target: { value: 'River garden, revised' } });
    expect(s.notes).toEqual({ title: 'River garden, revised' });
    const button = screen.getByRole('button', { name: /export/i });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(vi.mocked(downloadJSON)).toHaveBeenCalled());
    const calls = vi.mocked(downloadJSON).mock.calls;
    const json = JSON.parse(calls[calls.length - 1]![0]!);
    expect(json.notes).toEqual({ title: 'River garden, revised' });
  });

  it('exports only the chosen sections', async () => {
    mount();
    render(<ShareWindow />, { wrapper: W });
    fireEvent.click(screen.getByRole('switch', { name: /statistics/i }));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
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
