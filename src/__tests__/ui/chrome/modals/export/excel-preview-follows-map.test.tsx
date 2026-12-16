// @vitest-environment jsdom
/** The terrain map's preview shows the map as it stands, an edit made while the window is open included. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { useExcelMapExport } from '../../../../../ui/chrome/modals/export/ExcelMapExport';
import { useEditorStore } from '../../../../../state/store';
import { stubCanvasContext } from '../../../../_support/canvas-context';
import { createDefaultRegistry } from '../../../../../rules';
import { I18nProvider } from '../../../../../i18n/context';
import { setStoreState, resetStore } from '../../../../_support/store';
import { makeState } from '../../../../_support/map-state';
import { createExecutor } from '../../../../../state/executor';
import { paintTerrainCommand } from '../../../../../core/model/command-build';
import { TerrainType } from '../../../../../core/model/types';
import { DEFAULT_FOOTER } from '../../../../../io/export/footer-template';

const SHELL = {
  words: {}, shownWords: null, site: '',
  picture: { options: { showBadge: false, footer: false, footerTemplate: DEFAULT_FOOTER }, footerValues: {}, summary: null },
  checkText: async () => ({ status: 'clear' as const }), confirmNotice: async () => true, onHeld: () => {},
};

function Preview() {
  const map = useEditorStore((s) => s.gridState);
  return <>{useExcelMapExport(map, true, SHELL as never).preview}</>;
}

beforeEach(() => { resetStore(); });

describe('the terrain map preview', () => {
  it('is painted again when the open map is edited in place', async () => {
    const fillText = vi.fn();
    const context = stubCanvasContext({ fillRect: vi.fn(), strokeRect: vi.fn(), fillText, setLineDash: vi.fn(),
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 10 }) });
    try {
      const state = makeState(8, 8);
      const executor = createExecutor(state, createDefaultRegistry(), useEditorStore.getState().eventBus);
      setStoreState({ gridState: state, commandExecutor: executor, locale: 'en' });
      render(<Preview />, { wrapper: ({ children }) => <I18nProvider>{children}</I18nProvider> });
      await waitFor(() => expect(fillText).toHaveBeenCalled());
      // Every cell is written with its layer number; a flat map has no cell on layer 2.
      const cellsOnLayer = (n: number) => fillText.mock.calls.filter(([text, , , width]) => text === String(n) && width !== undefined).length;
      const flat = cellsOnLayer(2);
      fillText.mockClear();

      act(() => { expect(executor.execute(paintTerrainCommand([{ x: 3, y: 3 }], TerrainType.Mountain, 1)).success).toBe(true); });
      await waitFor(() => expect(cellsOnLayer(2)).toBeGreaterThan(flat));
    } finally {
      context.mockRestore();
    }
  });
});
