// @vitest-environment jsdom
/**
 * The share picture's Design notes row and what carries the notes agree: a link shared from the
 * window carries them only while the row reads on, and a picture without a code carries none.
 */
vi.mock('../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
vi.mock('../../../editor/export/picture/share-code', async (orig) => {
  const actual = await orig<typeof import('../../../editor/export/picture/share-code')>();
  const standing = { asset: null, pending: false, issue: null };
  return { ...actual, createShareCodeBand: () => ({ request: () => {}, release: () => {}, subscribe: () => () => {}, snapshot: () => standing }) };
});
// The check here refuses a text that holds the word it is told to refuse and allows every other.
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<object>(),
  reviewText: vi.fn(async (parts: { field: string; text: string }[]) => {
    const refused = parts.filter((part) => part.text.includes('UNWELCOME'));
    return refused.length > 0 ? { allowed: false, reason: 'content', fields: refused.map((part) => part.field) } : { allowed: true };
  }),
}));
/** What each press of Copy map link was handed. */
const shared = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('../../../editor/export/delivery/place-delivery', async (orig) => ({
  ...await orig<object>(),
  placeSecondLink: () => ({ labelKey: 'delivery.copy_link', share: async (_cleared?: Promise<boolean>, choices?: unknown) => {
    const read = (typeof choices === 'function' ? choices() : choices) as { designNotes?: unknown } | undefined;
    shared.calls.push(read?.designNotes ?? null);
  } }),
}));
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({ useExportNotice: () => ({ request: async () => true, notice: null }) }));
import { beforeEach, describe, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { listCommands, runCommand } from '../../../editor/commands/run';
import { useEditorStore } from '../../../state/store';
import { stubCanvasContext } from '../../_support/canvas-context';
import { createDefaultRegistry } from '../../../rules';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { setStoreState, resetStore } from '../../_support/store';
import { createExecutor } from '../../../state/executor';
import { world } from '../_world';
import type { DesignNotes } from '../../../core/model/design-notes';

const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const NOTES: DesignNotes = { jobs: [{ order: 'Give Safiri a home worth his name.', summary: 'The home stands.' }] };
const row = (): HTMLElement => screen.getByRole('switch', { name: en('export.design_notes') });
const link = (): HTMLButtonElement => screen.getByRole('button', { name: en('delivery.copy_link') }) as HTMLButtonElement;

/** Save and share at the picture, on a map whose record makes `notes` (none where null; no row where
 *  absent, as an edition without the assistant); returns the canvas stub's restore. */
function open(notes?: DesignNotes | null): () => void {
  const context = stubCanvasContext({ fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(), setLineDash: vi.fn(), drawImage: vi.fn(),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 10 }) });
  const state = world().state;
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  useEditorStore.getState().openShare('friend');
  render(notes === undefined ? <ShareWindow /> : <ShareWindow designNotes={notes} />, { wrapper: W });
  return () => context.mockRestore();
}

// The window remembers its preset in storage; each test opens it as a first visit does.
beforeEach(() => { localStorage.clear(); resetStore(); shared.calls.length = 0; });

describe('the share picture\'s Design notes row and the link', () => {
  spec('UI-128', 'is off when the window opens and says what it carries', () => {
    const restore = open(NOTES);
    try {
      expect(row().getAttribute('aria-checked')).toBe('false');
      expect(screen.getByText(en('export.design_notes_desc'))).toBeTruthy();
    } finally { restore(); }
  });

  spec('UI-128', 'cannot be turned on for a map with no notes to carry, and says why', () => {
    const restore = open(null);
    try {
      expect(row().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText(en('export.design_notes_none'))).toBeTruthy();
    } finally { restore(); }
  });

  spec('UI-128', 'no command turns the row on: the picture\'s command has no such argument, and a window it opens has the row off', async () => {
    const command = listCommands().find((one) => one.id === 'app.export_image')!;
    expect(command.args.map((arg) => arg.name)).not.toContain('designNotes');
    expect((await runCommand('app.export_image', { designNotes: true } as never)).ok).toBe(false);
    const restore = open(NOTES);
    try {
      expect(row().getAttribute('aria-checked')).toBe('false');
    } finally { restore(); }
  });

  spec('UI-128', 'is absent where the edition makes no notes', () => {
    const restore = open();
    try {
      expect(screen.queryByRole('switch', { name: en('export.design_notes') })).toBeNull();
    } finally { restore(); }
  });

  spec('UI-129', 'notes the text check refuses hold the export back, and the window says what the reader can do', async () => {
    const restore = open({ jobs: [{ order: 'An UNWELCOME order', summary: 'Done.' }] });
    try {
      fireEvent.click(row());
      // The sentence says what the reader can do, which is not to edit the words: the switch's own name stands in it.
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(en('export.design_notes_refused')));
      expect((screen.getByRole('button', { name: en('export.btn_export') }) as HTMLButtonElement).disabled).toBe(true);
    } finally { restore(); }
  });

  spec('UI-128', 'a link carries the notes while the row is on, and none once the picture has no code and the row folds away', async () => {
    const restore = open(NOTES);
    try {
      fireEvent.click(link());
      await waitFor(() => expect(shared.calls.length).toBe(1));
      expect(shared.calls[0]).toBeNull();

      fireEvent.click(row());
      await waitFor(() => expect(row().getAttribute('aria-checked')).toBe('true'));
      await waitFor(() => expect(link().disabled).toBe(false));
      fireEvent.click(link());
      await waitFor(() => expect(shared.calls.length).toBe(2));
      expect(shared.calls[1]).toEqual(NOTES);

      fireEvent.click(screen.getByRole('button', { name: en('export.preset_plain') }));
      // A picture without a code has no row to turn: it folds away.
      await waitFor(() => expect(screen.queryByRole('switch', { name: en('export.design_notes') })).toBeNull());
      await waitFor(() => expect(link().disabled).toBe(false));
      fireEvent.click(link());
      await waitFor(() => expect(shared.calls.length).toBe(3));
      expect(shared.calls[2]).toBeNull();
    } finally { restore(); }
  });

  spec('UI-129', 'notes the check would refuse hold nothing back once the picture has no code and carries none', async () => {
    const restore = open({ jobs: [{ order: 'An UNWELCOME order', summary: 'Done.' }] });
    try {
      const exportButton = (): HTMLButtonElement => screen.getByRole('button', { name: en('export.btn_export') }) as HTMLButtonElement;
      // The window takes presses once its picture stands.
      await waitFor(() => expect(exportButton().disabled).toBe(false));
      fireEvent.click(row());
      await waitFor(() => expect(row().getAttribute('aria-checked')).toBe('true'));
      fireEvent.click(screen.getByRole('button', { name: en('export.preset_plain') }));
      // A picture without a code has no row to turn: it folds away.
      await waitFor(() => expect(screen.queryByRole('switch', { name: en('export.design_notes') })).toBeNull());
      await waitFor(() => expect(exportButton().disabled).toBe(false));
      expect(screen.queryByText(en('export.design_notes_refused'))).toBeNull();
      fireEvent.click(link());
      await waitFor(() => expect(shared.calls.length).toBe(1));
      expect(shared.calls[0]).toBeNull();
    } finally { restore(); }
  });
});
