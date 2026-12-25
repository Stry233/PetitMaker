// @vitest-environment jsdom
/** Everything the export window says of the share code stands in its footer, over the buttons: what a
 *  built code brings with it, or why none could be built, which stops the export. */
vi.mock('../../../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
vi.mock('../../../../../editor/export/picture/share-code', async (orig) => {
  const actual = await orig<typeof import('../../../../../editor/export/picture/share-code')>();
  return {
    ...actual,
    createShareCodeBand: () => ({
      request: (r: ShareCodeRequest | null) => { if (r) asked.push(r); },
      release: () => {},
      subscribe: () => () => {},
      snapshot: () => standing,
    }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { ShareWindow } from '../../../../../ui/chrome/modals/export/ShareWindow';
import { useEditorStore } from '../../../../../state/store';
import { stubCanvasContext } from '../../../../_support/canvas-context';
import { createDefaultRegistry } from '../../../../../rules';
import { I18nProvider, translate } from '../../../../../i18n/context';
import { setStoreState, resetStore } from '../../../../_support/store';
import { createExecutor } from '../../../../../state/executor';
import { world } from '../../../../spec/_world';
import type { ShareCodeRequest, ShareCodeState } from '../../../../../editor/export/picture/share-code';

const asked: ShareCodeRequest[] = [];
let standing: ShareCodeState = { asset: null, pending: false, issue: null };
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

beforeEach(() => { resetStore(); asked.length = 0; standing = { asset: null, pending: false, issue: null }; });

async function opened(): Promise<{ restore: () => void }> {
  const context = stubCanvasContext({ fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(), setLineDash: vi.fn(), drawImage: vi.fn(),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 10 }) });
  const state = world().state;
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  useEditorStore.getState().openShare('friend');
  render(<ShareWindow />, { wrapper: W });
  await waitFor(() => expect(asked.length).toBeGreaterThan(0));
  return { restore: () => context.mockRestore() };
}

const exportButton = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: translate('export.btn_export') });

describe('what the export window says of the share code', () => {
  it('[FILE-24] says what a built code brings in the footer, not as an alert and not under the preview, and still exports', async () => {
    standing = {
      asset: { canvas: document.createElement('canvas'), createdAt: '2026-12-21T00:00:00.000Z', builtKey: 'k', notices: ['export.notes_omitted'] },
      pending: false, issue: null,
    };
    const { restore } = await opened();
    try {
      for (const key of ['export.notes_omitted'] as const) {
        const note = screen.getByText(translate(key));
        expect(note.closest('[role="alert"]')).toBeNull();
        expect(within(screen.getByTestId('export-preview')).queryByText(translate(key))).toBeNull();
        // The note and the button that exports stand in one footer.
        expect(note.compareDocumentPosition(exportButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      expect(exportButton().disabled).toBe(false);
    } finally {
      restore();
    }
  });

  it('[FILE-24] says why no code could be built as an alert over the buttons, and stops the export', async () => {
    standing = { asset: null, pending: false, issue: 'export.code_failed' };
    const { restore } = await opened();
    try {
      const alert = screen.getByRole('alert');
      expect(within(alert).getByText(translate('export.code_failed'))).toBeTruthy();
      expect(within(screen.getByTestId('export-preview')).queryByText(translate('export.code_failed'))).toBeNull();
      expect(exportButton().disabled).toBe(true);
    } finally {
      restore();
    }
  });

  it('asks for a band planned for the page the picture lays out', async () => {
    const { restore } = await opened();
    try {
      await waitFor(() => expect(asked.at(-1)?.page).toBeTruthy());
      const page = asked.at(-1)!.page!;
      // The Standard size is 1600 px wide, and a page holds more than its code.
      expect(page.width).toBe(1600);
      expect(page.rest).toBeGreaterThan(0);
    } finally {
      restore();
    }
  });
});
