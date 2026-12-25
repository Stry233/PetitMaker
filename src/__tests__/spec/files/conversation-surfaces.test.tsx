// @vitest-environment jsdom
/**
 * The assistant's conversation where a player meets it: the row in Save and share, off as the window
 * opens, and a file that carries one, which the import brings in with its map and asks nothing about.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { newMap } from '../../../editor/operations/map';
import { editorPort } from '../../../editor/live/context';
import { useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import { serializeLog } from '../../../agent/session/log-codec';
import { PREFS } from '../../../platform/storage/prefs';
import { conversationForFile } from '../../../agent/session/carried';
import { carrying, serializeWithSections } from '../../../io/save/sections';
import { exportable } from '../../_support/exportable';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { DropImportOverlay } from '../../../ui/chrome/modals/import/DropImportOverlay';
import { mapConversation, seatMapConversation } from '../../../editor/live/map-conversation';
import { setToastPresenter } from '../../../platform/channels/toast-bus';

vi.mock('../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../io/export/download')>()), downloadJSON: vi.fn() }));
import { downloadJSON } from '../../../io/export/download';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async () => ({ allowed: true }),
}));

/** Whether the export notice was asked and accepted, which it is as soon as it is asked. */
const notice = vi.hoisted(() => ({ accepted: false }));
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: async () => { notice.accepted = true; return true; }, notice: null }),
}));

const said = (key: Parameters<typeof translateFor>[1], params?: Record<string, string | number>): string => translateFor('en', key, params);
const session = () => useAgentSession.getState();
const orders = (): string[] => eventsOf(session().log).flatMap((e) => (e.kind === 'order' ? [e.text] : []));
let stops: (() => void)[] = [];

/** Two finished jobs, as the session records them. */
function converse(): void {
  act(() => {
    for (const text of ['a farm by the river', 'add a windmill']) {
      append(session().log, { kind: 'order', text, mapContext: '', mapId: useEditorStore.getState().gridState!.template.id });
      append(session().log, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    }
  });
}

/** Save and share at For myself. */
function openKeep(): void {
  act(() => { useEditorStore.getState().openShare('keep'); });
  render(<MotionConfig reducedMotion="always"><I18nProvider><ShareWindow /></I18nProvider></MotionConfig>);
}

const row = () => screen.queryByRole('switch', { name: said('export.json_conversation') });

/** The open map as a file that carries the session on screen, dropped on the page. */
function dropFileWithConversation(): void {
  const text = serializeWithSections(exportable(useEditorStore.getState().gridState!), {
    carry: carrying('annotations', 'conversation'), conversation: conversationForFile(session().log, useEditorStore.getState().gridState!.template.id)!, pretty: false,
  });
  const file = Object.assign(new File([text], 'farm.json', { type: 'application/json' }), { text: async () => text });
  const e = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types: ['Files'], files: [file] } });
  act(() => { window.dispatchEvent(e('dragenter')); window.dispatchEvent(e('drop')); });
}

beforeEach(() => {
  localStorage.clear();
  notice.accepted = false;
  act(() => {
    session().clearSession();
    newMap(editorPort, 'hexia');
    useEditorStore.setState({ locale: 'en' });
  });
  stops = [watchRestoredSession()];
});
afterEach(() => {
  cleanup();
  for (const stop of stops.splice(0)) stop();
});

describe('the conversation row in Save and share', () => {
  spec('FILE-69', 'stands off as the window opens and can be turned on', () => {
    converse();
    openKeep();
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    expect(row()!.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(row()!);
    expect(row()!.getAttribute('aria-checked')).toBe('true');
  });

  spec('FILE-69', 'is dimmed with the reason where the map has no conversation, and absent without the assistant', () => {
    openKeep();
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(said('export.json_no_conversation'))).toBeTruthy();
    cleanup();
    for (const stop of stops.splice(0)) stop();
    openKeep();
    expect(row()).toBeNull();
  });
});

/** The session comes back as a version stored it that kept no place its map's orders count from,
 *  with one finished job. */
async function restoreEarlierSession(): Promise<void> {
  const earlier = createLog();
  append(earlier, { kind: 'order', text: 'ordered in an earlier version', mapContext: '', mapId: 'hexia' });
  append(earlier, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
  localStorage.setItem(PREFS.agentLogV3.key, serializeLog(earlier));
  act(() => { session().hydrate(); });
  await waitFor(() => expect(orders()).toEqual(['ordered in an earlier version']));
}

describe('the conversation row where past jobs cannot be told to be the open map\'s', () => {
  spec('FILE-69', 'is dimmed and says so where every past job is of a session an earlier version stored', async () => {
    await restoreEarlierSession();
    openKeep();
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(said('export.json_conversation_earlier'))).toBeTruthy();
    expect(screen.queryByText(said('export.json_no_conversation'))).toBeNull();
  });

  spec('FILE-69', 'is available and says the file leaves those jobs out where jobs were given on the map since', async () => {
    await restoreEarlierSession();
    converse();
    openKeep();
    expect(row()!.getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByText(said('export.json_conversation_earlier_some'))).toBeTruthy();
    expect(screen.queryByText(said('export.json_conversation_desc'))).toBeNull();
  });

  spec('FILE-69', 'says the map has no conversation where the past jobs were given on the map before a new one', () => {
    converse();
    act(() => { newMap(editorPort, 'hexia'); });
    expect(orders()).toEqual(['a farm by the river', 'add a windmill']);
    openKeep();
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(said('export.json_no_conversation'))).toBeTruthy();
  });
});

describe('the conversation row where a file may not carry the conversation', () => {
  spec('FILE-69', 'is dimmed and off, and says why, where its typed words do not pass the text check', async () => {
    converse();
    stops.push(seatMapConversation({ ...mapConversation()!, fits: async () => 'words' }));
    openKeep();
    await waitFor(() => expect(row()!.getAttribute('aria-disabled')).toBe('true'));
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(said('export.json_conversation_words'))).toBeTruthy();
    fireEvent.click(row()!);
    expect(row()!.getAttribute('aria-checked')).toBe('false');
  });
});

describe('the conversation read for the Save file window', () => {
  spec('FILE-69', 'is let go of as the window closes', async () => {
    converse();
    openKeep();
    await waitFor(() => expect(mapConversation()!.passed()).not.toBeNull());
    cleanup();
    expect(mapConversation()!.passed()).toBeNull();
  });
});

describe('an Export press while the conversation is still being checked', () => {
  spec('FILE-69', 'stands busy until the check ends, and writes no file where the check refuses the words', async () => {
    converse();
    let answer: (fit: 'fits' | 'words') => void = () => {};
    stops.push(seatMapConversation({ ...mapConversation()!, fits: () => new Promise((resolve) => { answer = resolve; }) }));
    openKeep();
    fireEvent.click(row()!);
    expect(row()!.getAttribute('aria-checked')).toBe('true');
    // The button is found before the press: a busy button hides its words.
    const exportButton = screen.getByRole('button', { name: said('export.json_btn_export') });
    await waitFor(() => expect(exportButton.getAttribute('aria-disabled')).not.toBe('true'));
    expect(exportButton.getAttribute('aria-busy')).not.toBe('true');
    fireEvent.click(exportButton);
    await waitFor(() => expect(exportButton.getAttribute('aria-busy')).toBe('true'));
    await act(async () => { answer('words'); await Promise.resolve(); });
    await waitFor(() => expect(exportButton.getAttribute('aria-busy')).not.toBe('true'));
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(said('export.json_conversation_words'))).toBeTruthy();
    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
  });
});

describe('an Export press whose reading of the conversation as the file is written does not pass', () => {
  spec('FILE-69', 'writes no file and says why on the row', async () => {
    converse();
    // The row and the press read the conversation as passing; read again once the notice is accepted, the check cannot finish.
    stops.push(seatMapConversation({ ...mapConversation()!, fits: async () => (notice.accepted ? 'unchecked' : 'fits') }));
    openKeep();
    fireEvent.click(row()!);
    const exportButton = screen.getByRole('button', { name: said('export.json_btn_export') });
    await waitFor(() => expect(exportButton.getAttribute('aria-disabled')).not.toBe('true'));
    await act(async () => { fireEvent.click(exportButton); });
    await waitFor(() => expect(screen.getByText(said('export.json_conversation_unchecked'))).toBeTruthy());
    expect(notice.accepted).toBe(true);
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    // The row's own offer to check again; the map check's notice has one of its own where that check cannot run.
    expect(screen.getByTestId('conversation-check-again')).toBeTruthy();
    expect(vi.mocked(downloadJSON)).not.toHaveBeenCalled();
  });
});

describe('the conversation row where the text check could not finish', () => {
  spec('FILE-69', 'says so, stays off, and checks again on a press', async () => {
    converse();
    const answers: ('unchecked' | 'fits')[] = ['unchecked', 'fits'];
    stops.push(seatMapConversation({ ...mapConversation()!, fits: async () => answers.shift() ?? 'fits' }));
    openKeep();
    await waitFor(() => expect(screen.getByText(said('export.json_conversation_unchecked'))).toBeTruthy());
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    // The row's own offer; the map check, which starts as the window opens, has one of its own where it cannot run.
    fireEvent.click(screen.getByTestId('conversation-check-again'));
    await waitFor(() => expect(row()!.getAttribute('aria-disabled')).not.toBe('true'));
    expect(screen.queryByText(said('export.json_conversation_unchecked'))).toBeNull();
  });

  spec('FILE-69', 'says its size, dimmed and off, where the conversation is past the size a file\'s may have', async () => {
    converse();
    stops.push(seatMapConversation({ ...mapConversation()!, fits: async () => 'too-long' }));
    openKeep();
    await waitFor(() => expect(screen.getByText(said('export.json_conversation_too_long', { size: 64 }))).toBeTruthy());
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(row()!.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(row()!);
    expect(row()!.getAttribute('aria-checked')).toBe('false');
  });

  spec('FILE-69', 'says so, dimmed and off, where a job of the map cannot be written as a file carries one', async () => {
    converse();
    stops.push(seatMapConversation({ ...mapConversation()!, fits: async () => 'unwritable' }));
    openKeep();
    await waitFor(() => expect(screen.getByText(said('export.json_conversation_unwritable'))).toBeTruthy());
    expect(row()!.getAttribute('aria-disabled')).toBe('true');
    expect(row()!.getAttribute('aria-checked')).toBe('false');
  });
});

describe('a map file that carries a conversation, dropped on the page', () => {
  const confirmation = async () => within(await screen.findByTestId('import-confirm'));

  spec('FILE-68', 'asks nothing of the conversation and brings it in when the import is confirmed', async () => {
    converse();
    render(<MotionConfig reducedMotion="always"><I18nProvider><DropImportOverlay /></I18nProvider></MotionConfig>);
    dropFileWithConversation();
    const asked = await confirmation();
    act(() => { session().clearSession(); });
    expect(asked.queryByRole('switch')).toBeNull();
    fireEvent.click(asked.getByRole('button', { name: said('import.confirm_import') }));
    await waitFor(() => expect(orders()).toEqual(['a farm by the river', 'add a windmill']));
  });

  spec('FILE-68', 'opens the map alone, with the section reported as not restored, where the check refuses the words or cannot finish', async () => {
    const notRestored = said('import.warn_section', { section: said('export.json_conversation') });
    for (const checked of ['refused', 'unchecked'] as const) {
      converse();
      stops.push(seatMapConversation({ ...mapConversation()!, check: async () => checked }));
      const heard: string[] = [];
      const stop = setToastPresenter((text) => { heard.push(text); });
      render(<MotionConfig reducedMotion="always"><I18nProvider><DropImportOverlay /></I18nProvider></MotionConfig>);
      dropFileWithConversation();
      const asked = await confirmation();
      act(() => { session().clearSession(); });
      fireEvent.click(asked.getByRole('button', { name: said('import.confirm_import') }));
      await waitFor(() => expect(screen.queryByTestId('import-confirm')).toBeNull());
      await waitFor(() => expect(heard, checked).toContain(notRestored));
      expect(orders(), checked).toEqual([]);
      stop();
      cleanup();
      for (const off of stops.splice(0)) off();
      stops = [watchRestoredSession()];
    }
  });
});
