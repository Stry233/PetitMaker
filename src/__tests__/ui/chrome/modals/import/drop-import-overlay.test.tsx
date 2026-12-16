// @vitest-environment jsdom
// Window-level drag-and-drop import, driven by plain Events carrying a hand-built `dataTransfer`:
// jsdom has no DragEvent, and the component reads only `.types` and `.files`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import { makeState, setTerrain } from '../../../../_support/map-state';
import { TerrainType } from '../../../../../core/model/types';
import { ModalShell } from '../../../../../ui/primitives/window/ModalShell';

const inspectMock = vi.fn();
const commitMock = vi.fn();
vi.mock('../../../../../io/import/file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../io/import/file')>();
  return { ...actual, inspectImportFile: (...args: unknown[]) => inspectMock(...args) };
});
/** A decoded file waiting for the user's word, as `inspectImportFile` hands it over. */
function ready(notes?: { title?: string; description?: string }) {
  return { status: 'ready', preview: { source: 'json', state: makeState(), warnings: [], ...(notes ? { notes } : {}) }, commit: commitMock };
}

import { DropImportOverlay } from '../../../../../ui/chrome/modals/import/DropImportOverlay';
import { setStoreState, setStoreModal } from '../../../../_support/store';

function Wrapper({ children }: { children: React.ReactNode }) {
  // Reduced motion, as the app sets it, so exit animations do not race the assertions.
  return <MotionConfig reducedMotion="always"><I18nProvider>{children}</I18nProvider></MotionConfig>;
}

/** An Event with a bare `dataTransfer`; jsdom cannot construct DataTransfer. */
function dragEvent(type: string, { types = ['Files'], files = [] as unknown[] } = {}): Event {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
  e.dataTransfer = { types, files };
  return e;
}

function fireWindow(e: Event) {
  act(() => { window.dispatchEvent(e); });
}

/** The overlay's drop zone has nothing to pick, so it renders the click-free copy. */
const HINT = 'Drop a map or blueprint here';

describe('DropImportOverlay', () => {
  beforeEach(() => {
    setStoreState({ locale: 'en', gridState: makeState() });
    setStoreModal('import', false);
    inspectMock.mockReset(); commitMock.mockReset();
    inspectMock.mockResolvedValue(ready({ title: 'River garden', description: 'Three homes by the bend.' }));
    commitMock.mockReturnValue({ status: 'imported', source: 'json', warnings: [] });
  });
  afterEach(() => vi.clearAllMocks());

  it('renders nothing before any drag', () => {
    const { container } = render(<DropImportOverlay />, { wrapper: Wrapper });
    expect(container.textContent).toBe('');
  });

  it('ignores a drag that carries no Files (e.g. dragging selected text)', () => {
    render(<DropImportOverlay />, { wrapper: Wrapper });
    fireWindow(dragEvent('dragenter', { types: ['text/plain'] }));
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('shows the hint on a file drag and hides it once every enter is matched by a leave (depth counter)', async () => {
    render(<DropImportOverlay />, { wrapper: Wrapper });
    fireWindow(dragEvent('dragenter'));
    expect(screen.getByText(HINT)).toBeTruthy();

    // Crossing into a nested child fires dragenter (depth 2) before the outer dragleave (depth 1).
    fireWindow(dragEvent('dragenter'));
    fireWindow(dragEvent('dragleave'));
    expect(screen.getByText(HINT)).toBeTruthy(); // net depth 1

    fireWindow(dragEvent('dragleave'));
    // Net depth 0. AnimatePresence unmounts a tick after the state flip.
    await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
  });

  it('drops on an EMPTY map decode the file, then ask before importing, without a replace warning', async () => {
    setStoreState({ gridState: makeState() }); // no terrain, no non-locked objects
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const file = { name: 'map.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('dragenter'));
    fireWindow(dragEvent('drop', { files: [file] }));
    await waitFor(() => expect(inspectMock).toHaveBeenCalledTimes(1));
    expect(inspectMock.mock.calls[0]?.[0]).toBe(file);
    await waitFor(() => expect(screen.getByText('Import this map?')).toBeTruthy());
    expect(screen.getByText('River garden')).toBeTruthy();
    expect(screen.getByText('Three homes by the bend.')).toBeTruthy();
    expect(screen.queryByText("It replaces the map you're working on.")).toBeNull();
    expect(commitMock).not.toHaveBeenCalled();
    await act(async () => { screen.getByText('Import').click(); });
    expect(commitMock).toHaveBeenCalledTimes(1);
  });

  it('reads every file of a drop of several, and asks to replace the map for none of them', async () => {
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const files = [new File(['x'], 'one.png', { type: 'image/png' }), new File(['y'], 'two.png', { type: 'image/png' })];
    fireWindow(dragEvent('drop', { files }));
    await waitFor(() => expect(inspectMock).toHaveBeenCalledTimes(2));
    expect(inspectMock.mock.calls.map((c) => c[0])).toEqual(files);
    expect(screen.queryByText('Import this map?')).toBeNull();
    expect(commitMock).not.toHaveBeenCalled();
  });

  it('drops on a map WITH content warn that the import replaces it', async () => {
    const withContent = makeState();
    setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
    setStoreState({ gridState: withContent });
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('dragenter'));
    fireWindow(dragEvent('drop', { files: [file] }));
    await waitFor(() => expect(screen.getByText(translateFor('en', 'import.confirm_replace'))).toBeTruthy());
    expect(commitMock).not.toHaveBeenCalled();
    expect(screen.getByText('Replace')).toBeTruthy();
  });

  it('the confirm Replace button installs the decoded map exactly once', async () => {
    const withContent = makeState();
    setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
    setStoreState({ gridState: withContent });
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('drop', { files: [file] }));
    const replaceBtn = await screen.findByText('Replace');
    await act(async () => { replaceBtn.click(); });
    expect(commitMock).toHaveBeenCalledTimes(1);
  });

  it('cancel dismisses the confirm without importing', async () => {
    const withContent = makeState();
    setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
    setStoreState({ gridState: withContent });
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('drop', { files: [file] }));
    const cancel = await screen.findByText('Cancel');
    act(() => { cancel.click(); });
    expect(commitMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('Import this map?')).toBeNull());
  });

  it('a file that fails to decode shows no confirmation and leaves the page alone', async () => {
    inspectMock.mockResolvedValue({ status: 'failed', code: 'no-payload' });
    render(<DropImportOverlay />, { wrapper: Wrapper });
    fireWindow(dragEvent('drop', { files: [{ name: 'photo.jpg', type: 'image/jpeg' }] }));
    await waitFor(() => expect(inspectMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(translateFor('en', 'import.busy'))).toBeNull());
    expect(screen.queryByText('Import this map?')).toBeNull();
    expect(commitMock).not.toHaveBeenCalled();
  });

  it('does not show the hint or import while the ImportModal already owns the drop (avoids a double import)', () => {
    setStoreModal('import');
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const file = { name: 'map.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('dragenter'));
    expect(screen.queryByText(HINT)).toBeNull();
    fireWindow(dragEvent('drop', { files: [file] }));
    expect(inspectMock).not.toHaveBeenCalled();
  });

  it('dragover always preventDefault()s a file-carrying drag, modal open or not (stops the browser navigating away)', () => {
    setStoreModal('import');
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const e = dragEvent('dragover');
    fireWindow(e);
    expect(e.defaultPrevented).toBe(true);
  });

  // A second drop or click while an import runs or a decision is pending must not start a second
  // import, or whichever resolved last would win the grid.
  describe('reentrancy guard', () => {
    it('a second drop landing while the first is still decoding is ignored, not run concurrently', async () => {
      let resolveFirst!: (v: unknown) => void;
      inspectMock.mockImplementation(() => new Promise((resolve) => { resolveFirst = resolve; }));
      setStoreState({ gridState: makeState() });
      render(<DropImportOverlay />, { wrapper: Wrapper });

      const fileA = { name: 'a.json', type: 'application/json', text: async () => '{}' };
      const fileB = { name: 'b.json', type: 'application/json', text: async () => '{}' };
      fireWindow(dragEvent('dragenter'));
      fireWindow(dragEvent('drop', { files: [fileA] }));
      await waitFor(() => expect(inspectMock).toHaveBeenCalledTimes(1));

      fireWindow(dragEvent('dragenter'));
      fireWindow(dragEvent('drop', { files: [fileB] }));
      expect(inspectMock).toHaveBeenCalledTimes(1);
      expect(inspectMock.mock.calls[0]?.[0]).toBe(fileA);

      await act(async () => { resolveFirst(ready()); });
      await waitFor(() => expect(screen.getByText('Import this map?')).toBeTruthy());
    });

    it('a fast double-click on Replace installs the map exactly once', async () => {
      const withContent = makeState();
      setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
      setStoreState({ gridState: withContent });
      render(<DropImportOverlay />, { wrapper: Wrapper });

      const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
      fireWindow(dragEvent('drop', { files: [file] }));
      const replaceBtn = await screen.findByText('Replace');
      // Both clicks land in one task, before React can re-render the buttons away.
      act(() => { replaceBtn.click(); replaceBtn.click(); });
      expect(commitMock).toHaveBeenCalledTimes(1);
    });
  });

  // A drag can leave the viewport without a matching `dragleave` (over OS chrome, another
  // application or a second monitor).
  describe('stuck-overlay reset', () => {
    it('window blur force-clears a stuck hover hint and its depth counter', async () => {
      render(<DropImportOverlay />, { wrapper: Wrapper });
      fireWindow(dragEvent('dragenter'));
      fireWindow(dragEvent('dragenter')); // depth 2, as if the drag wandered over nested chrome
      expect(screen.getByText(HINT)).toBeTruthy();

      act(() => { window.dispatchEvent(new Event('blur')); });
      await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());

      // The counter reset to 0, so one dragenter shows the hint again.
      fireWindow(dragEvent('dragenter'));
      expect(screen.getByText(HINT)).toBeTruthy();
    });

    it('the tab going hidden force-clears a stuck hover hint', async () => {
      render(<DropImportOverlay />, { wrapper: Wrapper });
      fireWindow(dragEvent('dragenter'));
      expect(screen.getByText(HINT)).toBeTruthy();

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });

    it('does not dismiss a pending confirm on window blur', async () => {
      const withContent = makeState();
      setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
      setStoreState({ gridState: withContent });
      render(<DropImportOverlay />, { wrapper: Wrapper });
      const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
      fireWindow(dragEvent('drop', { files: [file] }));
      await screen.findByText('Import this map?');

      act(() => { window.dispatchEvent(new Event('blur')); });
      expect(screen.getByText('Import this map?')).toBeTruthy();
    });

    it('does not interrupt a decode in flight on window blur', async () => {
      let resolveInspect!: (v: unknown) => void;
      inspectMock.mockImplementation(() => new Promise((resolve) => { resolveInspect = resolve; }));
      setStoreState({ gridState: makeState() });
      render(<DropImportOverlay />, { wrapper: Wrapper });
      const file = { name: 'map.json', type: 'application/json', text: async () => '{}' };
      fireWindow(dragEvent('drop', { files: [file] }));
      expect(screen.getByText(translateFor('en', 'import.busy'))).toBeTruthy();

      act(() => { window.dispatchEvent(new Event('blur')); });
      expect(screen.getByText(translateFor('en', 'import.busy'))).toBeTruthy();
      await waitFor(() => expect(inspectMock).toHaveBeenCalledTimes(1));

      await act(async () => { resolveInspect(ready()); });
    });
  });

  it('ignores a second drop while a confirm is already pending, keeping the original file', async () => {
    inspectMock.mockResolvedValue(ready()); // no title: the card names the file
    const withContent = makeState();
    setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
    setStoreState({ gridState: withContent });
    render(<DropImportOverlay />, { wrapper: Wrapper });
    const fileA = { name: 'a.json', type: 'application/json', text: async () => '{}' };
    const fileB = { name: 'b.json', type: 'application/json', text: async () => '{}' };
    fireWindow(dragEvent('drop', { files: [fileA] }));
    await waitFor(() => expect(screen.getByText('a.json')).toBeTruthy());

    fireWindow(dragEvent('dragenter'));
    fireWindow(dragEvent('drop', { files: [fileB] }));
    expect(screen.getByText('a.json')).toBeTruthy();
    expect(screen.queryByText('b.json')).toBeNull();
    expect(inspectMock).toHaveBeenCalledTimes(1);
    expect(commitMock).not.toHaveBeenCalled();
  });

  // Passive hover and importing phases stay outside shellStack so an existing modal retains Escape.
  describe('modal stacking (passive phases)', () => {
    it('does not swallow Escape for a modal stacked underneath during the passive hover phase', () => {
      const onCloseUnderlying = vi.fn();
      render(
        <div>
          <ModalShell open onClose={onCloseUnderlying} width={300}>
            <button>Underlying</button>
          </ModalShell>
          <DropImportOverlay />
        </div>,
        { wrapper: Wrapper },
      );
      fireWindow(dragEvent('dragenter'));
      expect(screen.getByText(HINT)).toBeTruthy(); // the overlay is up, in its passive hover phase

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseUnderlying).toHaveBeenCalledTimes(1);
    });

    it('the confirm phase still answers Escape itself', async () => {
      const withContent = makeState();
      setTerrain(withContent, 2, 2, TerrainType.Mountain, 1);
      setStoreState({ gridState: withContent });
      render(<DropImportOverlay />, { wrapper: Wrapper });
      const file = { name: 'my-map.json', type: 'application/json', text: async () => '{}' };
      fireWindow(dragEvent('drop', { files: [file] }));
      await screen.findByText('Import this map?');

      fireEvent.keyDown(window, { key: 'Escape' });
      // AnimatePresence unmounts a tick after the state flip.
      await waitFor(() => expect(screen.queryByText('Import this map?')).toBeNull());
    });

    it('does not restore focus after a passive hover phase closes', async () => {
      render(
        <div>
          <button>Away</button>
          <input aria-label="target" />
          <DropImportOverlay />
        </div>,
        { wrapper: Wrapper },
      );
      const away = screen.getByRole('button', { name: 'Away' });
      const target = screen.getByRole('textbox', { name: 'target' });
      act(() => away.focus());

      fireWindow(dragEvent('dragenter')); // hover starts; its backdrop is click-through (pointerEvents:'none')
      act(() => target.focus()); // the user clicks/focuses something else while the hint is up
      expect(document.activeElement).toBe(target);

      fireWindow(dragEvent('dragleave')); // hover ends
      expect(document.activeElement).toBe(target); // must not get yanked back to `away`
      await waitFor(() => expect(screen.queryByText(HINT)).toBeNull()); // let the exit-unmount settle
    });
  });
});
