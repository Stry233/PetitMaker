// @vitest-environment jsdom
/** The share code a picture of a range carries is built from the range's map as it stands, words typed after the range included. */
vi.mock('../../../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
vi.mock('../../../../../editor/export/picture/share-code', async (orig) => {
  const actual = await orig<typeof import('../../../../../editor/export/picture/share-code')>();
  return {
    ...actual,
    createShareCodeBand: () => {
      const band = actual.createShareCodeBand();
      return { ...band, request: (r: Parameters<typeof band.request>[0]) => { if (r) requested.push(r.state.notes?.title ?? ''); } };
    },
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShareWindow } from '../../../../../ui/chrome/modals/export/ShareWindow';
import { useEditorStore } from '../../../../../state/store';
import { stubCanvasContext } from '../../../../_support/canvas-context';
import { createDefaultRegistry } from '../../../../../rules';
import { I18nProvider } from '../../../../../i18n/context';
import { setStoreState, resetStore } from '../../../../_support/store';
import { createExecutor } from '../../../../../state/executor';
import { rangeLabels } from '../../../../../io/export/run/excel-map';
import { world } from '../../../../spec/_world';

const requested: string[] = [];
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

beforeEach(() => { resetStore(); requested.length = 0; });

describe('share code of a range', () => {
  it('[FILE-46] carries the title typed after the range was set', async () => {
    const context = stubCanvasContext({ fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(), setLineDash: vi.fn(), drawImage: vi.fn(),
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 10 }) });
    try {
      const state = world().state;
      setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
      useEditorStore.getState().setShareRange({ part: true, ...rangeLabels(state.template, { x: 40, y: 40, width: 1, height: 1 })! });
      useEditorStore.getState().openShare('friend');
      render(<ShareWindow />, { wrapper: W });
      await waitFor(() => expect(requested.length).toBeGreaterThan(0));
      act(() => { fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Orchard' } }); });
      await waitFor(() => expect(requested.at(-1)).toBe('Orchard'));
    } finally {
      context.mockRestore();
    }
  });
});
