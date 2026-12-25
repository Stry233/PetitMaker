// @vitest-environment jsdom
/**
 * Design notes in the interface: the cell that shows a shared map's notes in the assistant panel until
 * the receiver removes them. The share picture's row is `design-notes-link.test.tsx`'s.
 */
vi.mock('../../../ui/chrome/modals/review/use-map-review', () => ({ useMapReview: () => ({ result: { status: 'clear' }, pending: false, previewReady: true, revision: '0', check: async () => ({ status: 'clear' }), retry: vi.fn(), cancel: vi.fn() }) }));
import { beforeEach, describe, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { DesignNotesCell } from '../../../ui/agent/stage/DesignNotesCell';
import { useEditorStore } from '../../../state/store';
import { __resetTextVerdicts, shownDesignNotes } from '../../../state/text-check/text-verdicts';
import { __resetTriedDesignNotes, reviewDesignNotes } from '../../../editor/review/background';
import type { DesignNotes } from '../../../core/model/design-notes';
import { makeState } from '../../_support/map-state';
import { createDefaultRegistry } from '../../../rules';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { createExecutor } from '../../../state/executor';
import { resetStore, setStoreState } from '../../_support/store';

// The check here refuses a text that holds the word it is told to refuse and allows every other; while it is `down` it cannot run.
const check = vi.hoisted(() => ({ down: false, gate: null as Promise<void> | null }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: vi.fn(async (parts: { field: string; text: string }[]) => {
    if (check.gate) await check.gate;
    if (check.down) throw new Error('the check cannot run');
    const refused = parts.filter((part) => part.text.includes('UNWELCOME'));
    return refused.length > 0 ? { allowed: false, reason: 'content', fields: refused.map((part) => part.field) } : { allowed: true };
  }),
}));

const en = (key: Parameters<typeof translateFor>[1], params?: Parameters<typeof translateFor>[2]) => translateFor('en', key, params);
const W = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

const NOTES: DesignNotes = { jobs: [{ order: 'Give Safiri a home worth his name.', summary: 'The home stands: a sunset court behind the house.' }] };

function openMap() {
  const state = makeState(8, 8);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  return state;
}


beforeEach(() => {
  check.down = false;
  check.gate = null;
  resetStore();
  __resetTextVerdicts();
  __resetTriedDesignNotes();
});

describe('the design notes a shared map brought, in the assistant panel', () => {
  spec('ASST-136', 'stand as one cell with their orders and closing words once the text check approved them, and leave the map when removed', async () => {
    const state = openMap();
    state.designNotes = NOTES;
    render(<DesignNotesCell />, { wrapper: W });
    // Unchecked text from outside is not shown: the cell says so in its place.
    expect(screen.getByText(en('agent.design_notes_withheld'))).toBeTruthy();
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();
    await act(async () => { await reviewDesignNotes(); });
    expect(screen.queryByText(en('agent.design_notes_withheld'))).toBeNull();
    expect(screen.getByText('Give Safiri a home worth his name.')).toBeTruthy();
    expect(screen.getByText('The home stands: a sunset court behind the house.')).toBeTruthy();
    expect(screen.getByText(en('agent.design_notes_sent'))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: en('agent.design_notes_remove') }));
    fireEvent.click(await screen.findByTestId('design-notes-remove-confirm'));
    await waitFor(() => expect(screen.queryByTestId('design-notes')).toBeNull());
    expect(useEditorStore.getState().gridState!.designNotes).toBeUndefined();
  });

  spec('ASST-136', 'notes with a text the check refused are never shown, say that they did not pass, and can still be removed from the map', async () => {
    const state = openMap();
    state.designNotes = { jobs: [NOTES.jobs[0]!, { order: 'An UNWELCOME order', summary: 'Done.' }] };
    render(<DesignNotesCell />, { wrapper: W });
    // Before the check has answered the cell says that the notes have not passed it yet.
    expect(screen.getByText(en('agent.design_notes_withheld'))).toBeTruthy();
    expect(screen.queryByText(en('agent.design_notes_refused'))).toBeNull();
    await act(async () => { await reviewDesignNotes(); });
    // Once it refused a text of theirs the cell says that they did not pass: they never appear.
    expect(screen.getByText(en('agent.design_notes_refused'))).toBeTruthy();
    expect(screen.queryByText(en('agent.design_notes_withheld'))).toBeNull();
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();
    expect(screen.queryByText('An UNWELCOME order')).toBeNull();
    expect(screen.queryByText(en('agent.design_notes_sent'))).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: en('agent.design_notes_remove') }));
    fireEvent.click(await screen.findByTestId('design-notes-remove-confirm'));
    await waitFor(() => expect(screen.queryByTestId('design-notes')).toBeNull());
    expect(useEditorStore.getState().gridState!.designNotes).toBeUndefined();
  });
  spec('ASST-136', 'notes the check could not finish reading offer Check again, which has it read them again', async () => {
    const state = openMap();
    state.designNotes = NOTES;
    check.down = true;
    render(<DesignNotesCell />, { wrapper: W });
    // Before the check has run there is nothing to try again.
    expect(screen.queryByRole('button', { name: en('export.review.retry') })).toBeNull();
    await act(async () => { await reviewDesignNotes(); });
    expect(screen.getByText(en('agent.design_notes_withheld'))).toBeTruthy();
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();

    // The check still cannot run: the control stands for another press.
    fireEvent.click(screen.getByRole('button', { name: en('export.review.retry') }));
    await waitFor(() => expect(screen.getByRole('button', { name: en('export.review.retry') }).getAttribute('aria-busy')).not.toBe('true'));
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();

    check.down = false;
    fireEvent.click(screen.getByRole('button', { name: en('export.review.retry') }));
    await waitFor(() => expect(screen.getByText('Give Safiri a home worth his name.')).toBeTruthy());
    expect(screen.queryByRole('button', { name: en('export.review.retry') })).toBeNull();
  });
  /** A cell whose notes the check could not finish reading, and a reading asked again that waits for `release`. */
  async function readingInHand(focusField?: () => void): Promise<{ release: () => Promise<void> }> {
    const state = openMap();
    state.designNotes = NOTES;
    check.down = true;
    render(<DesignNotesCell {...(focusField ? { focusField } : {})} />, { wrapper: W });
    await act(async () => { await reviewDesignNotes(); });
    let open!: () => void;
    check.gate = new Promise<void>((resolve) => { open = resolve; });
    check.down = false;
    const again = screen.getByRole('button', { name: en('export.review.retry') });
    again.focus();
    fireEvent.click(again);
    return { release: () => act(async () => { open(); check.gate = null; for (let i = 0; i < 20; i++) await Promise.resolve(); }) };
  }

  spec('ASST-136', 'Remove during a reading asked again takes the notes away, and none shows once that reading ends', async () => {
    const { release } = await readingInHand();
    fireEvent.click(screen.getByRole('button', { name: en('agent.design_notes_remove') }));
    fireEvent.click(await screen.findByTestId('design-notes-remove-confirm'));
    await waitFor(() => expect(screen.queryByTestId('design-notes')).toBeNull());
    await release();
    expect(useEditorStore.getState().gridState!.designNotes).toBeUndefined();
    expect(screen.queryByTestId('design-notes')).toBeNull();
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();
  });

  spec('ASST-136', 'another map opened during a reading asked again has a cell of its own: nothing unchecked shown, no control left busy', async () => {
    const { release } = await readingInHand();
    const second = makeState(8, 8);
    second.designNotes = { jobs: [{ order: 'A lighthouse by the pier.', summary: 'The lighthouse stands.' }] };
    act(() => { setStoreState({ gridState: second, commandExecutor: createExecutor(second, createDefaultRegistry()) }); });
    expect(screen.getByText(en('agent.design_notes_withheld'))).toBeTruthy();
    expect(screen.queryByText('A lighthouse by the pier.')).toBeNull();
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();
    // This map's notes have failed no check: its cell offers no reading again, and none in hand.
    expect(screen.queryByTestId('design-notes-check')).toBeNull();
    expect(document.querySelector('[data-testid="design-notes"] [aria-busy="true"]')).toBeNull();
    await release();
    // The earlier map's notes never show on this one, and what shows of this map's the check has approved.
    expect(screen.queryByText('Give Safiri a home worth his name.')).toBeNull();
    if (screen.queryByText('A lighthouse by the pier.')) expect(shownDesignNotes(second)).not.toBeNull();
    expect(document.querySelector('[data-testid="design-notes"] [aria-busy="true"]')).toBeNull();
  });

  spec('ASST-136', 'focus that Check again held goes to Remove once the check has answered', async () => {
    const { release } = await readingInHand();
    await release();
    await waitFor(() => expect(screen.getByText('Give Safiri a home worth his name.')).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en('agent.design_notes_remove') }));
  });

  spec('ASST-136', 'focus goes to the panel\'s field once Remove is confirmed and the cell leaves', async () => {
    const state = openMap();
    state.designNotes = NOTES;
    const focusField = vi.fn();
    render(<DesignNotesCell focusField={focusField} />, { wrapper: W });
    await act(async () => { await reviewDesignNotes(); });
    fireEvent.click(screen.getByRole('button', { name: en('agent.design_notes_remove') }));
    fireEvent.click(await screen.findByTestId('design-notes-remove-confirm'));
    await waitFor(() => expect(focusField).toHaveBeenCalled());
    expect(useEditorStore.getState().gridState!.designNotes).toBeUndefined();
  });
});
