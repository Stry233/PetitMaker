// @vitest-environment jsdom
/** What the panel asks of the user under its job, one request at a time, and what each answer does. */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { askGate, answerGate } from '../../../../agent/core/loop/input/gates';
import { append, createLog } from '../../../../agent/core/log';
import { deriveView } from '../../../../agent/core/view/project-view';
import { emptyView, type PanelView } from '../../../../agent/panel';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import { translateFor } from '../../../../i18n/context';
import type { TextKey } from '../../../../i18n/keys';
import { useEditorStore } from '../../../../state/store';
import { PanelShell } from '../../../../ui/agent/PanelShell';
import { helpTargetAttr } from '../../../../ui/session/standings/help-targets';
import { makeJob, panelProps, renderWithI18n, type FlatPanelProps } from '../../../_support/agent-panel';

const label = (key: TextKey, params?: Record<string, number>): string => translateFor('en', key, params);
const button = (key: TextKey): HTMLElement => screen.getByRole('button', { name: label(key) });
const buttons = (key: TextKey): HTMLElement[] => screen.queryAllByRole('button', { name: label(key) });

/** The panel over `view`, connected unless `over` says otherwise. */
function panel(view: PanelView, over: Partial<FlatPanelProps> = {}) {
  return <PanelShell {...panelProps({ view, connected: true, now: 0, onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, ...over })} />;
}

/** A running job with two questions about edits open, the first offering the rest of the job. */
function twoOpen() {
  const log = createLog();
  append(log, { kind: 'order', text: 'raise two terraces', mapContext: '' });
  const first = askGate(log, { scope: 'tool', summary: 'Raise the west terrace', offersRest: true });
  const second = askGate(log, { scope: 'tool', summary: 'Raise the east terrace' });
  return { log, first, second };
}

/** A finished build with one checkpoint the map's history still reaches. */
const BUILT = makeJob({ outcome: 'done', checkpoints: [{ undoIndex: 0, label: 'job' }], ops: [{ callId: 'op', name: 'place_object', status: 'ok', summary: '', isRead: false }] });

describe('the open questions of a job', () => {
  it('[ASST-73] are asked one at a time, oldest first, each answer going to the question it was given at', async () => {
    const { log, first, second } = twoOpen();
    const onGateAnswer = vi.fn();
    const ui = renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    expect(buttons('agent.gate_approve')).toHaveLength(1);
    expect(screen.getByText(label('agent.request_more_questions', { n: 1 }))).toBeTruthy();

    fireEvent.click(button('agent.gate_approve'));
    expect(onGateAnswer).toHaveBeenLastCalledWith(first, 'allow');

    answerGate(log, first, 'allow');
    ui.rerender(panel(deriveView(log), { onGateAnswer }));
    // The answered question leaves as the next one arrives.
    await waitFor(() => expect(screen.queryByText(label('agent.request_more_questions', { n: 1 }))).toBeNull());
    fireEvent.click(button('agent.gate_skip'));
    expect(onGateAnswer).toHaveBeenLastCalledWith(second, 'skip');
  });

  it('[ASST-76] a question that offers the rest of the job answers with it, and no other does', async () => {
    const { log, first } = twoOpen();
    const onGateAnswer = vi.fn();
    const ui = renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    fireEvent.click(button('agent.gate_approve_rest'));
    expect(onGateAnswer).toHaveBeenCalledWith(first, 'allow-rest');

    answerGate(log, first, 'allow');
    ui.rerender(panel(deriveView(log), { onGateAnswer }));
    await waitFor(() => expect(buttons('agent.gate_approve_rest')).toHaveLength(0));
    expect(buttons('agent.gate_approve')).toHaveLength(1);
  });
});

describe("the Help page the panel's What's this opens", () => {
  const opens = (page: HelpPageId): boolean => {
    const shell = screen.getByTestId('panel-shell');
    return Object.entries(helpTargetAttr(page)).every(([name, value]) => shell.getAttribute(name) === value);
  };

  it('is the page on oversight and questions while a question stands, and the page on jobs once the job works on', () => {
    const { log, first, second } = twoOpen();
    const ui = renderWithI18n(panel(deriveView(log)));
    expect(opens('agent-oversight')).toBe(true);

    answerGate(log, first, 'allow');
    answerGate(log, second, 'allow');
    ui.rerender(panel(deriveView(log)));
    expect(opens('agent-run')).toBe(true);
  });
});

describe('what refusing does, said under the question', () => {
  it('[ASST-73] a question about an edit says that refusing leaves the step out and the job goes on', () => {
    const { log } = twoOpen();
    renderWithI18n(panel(deriveView(log)));
    expect(screen.getByTestId('request-question').textContent).toContain(label('agent.gate_refuse_note'));
  });

  it('[ASST-83] a plan put up for approval says that refusing or typing brings a new plan before anything is built', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'plan a village', mapContext: '' });
    askGate(log, { scope: 'plan', summary: 'Three stages' });
    renderWithI18n(panel(deriveView(log)));
    expect(screen.getByTestId('request-question').textContent).toContain(label('agent.plan_gate_note'));
  });

  it('[ASST-09] a rewind with no later work to warn of says how its steps come back', () => {
    renderWithI18n(panel(emptyView({ jobs: [BUILT] }), { undoDepth: 3, onRewindAll: () => {} }));
    fireEvent.click(button('agent.rewind_to_start'));
    expect(screen.getByTestId('request-rewind-ask').textContent).toContain(label('agent.rewind_redo_note'));
  });
});

describe('a question with answers to choose among', () => {
  /** A round of two questions a job put before it builds; the first offers an answer the panel provides itself. */
  function round() {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    const style = askGate(log, { scope: 'ask', callId: 'ask', summary: 'Which style?', quickAnswers: ['Harbour', 'Hamlet', 'Let the assistant decide.'] });
    const size = askGate(log, { scope: 'ask', callId: 'ask', summary: 'How large?', quickAnswers: ['Small', 'Large'] });
    return { log, style, size };
  }
  const submit = (): HTMLElement => button('agent.ask_submit');
  const pressed = (rows: HTMLElement[]): boolean[] => rows.map((row) => row.getAttribute('aria-pressed') === 'true');

  it('[ASST-74] shows the order alone on the stage while answers wait, with no progress', () => {
    const { log } = round();
    renderWithI18n(panel(deriveView(log)));
    expect(screen.getByTestId('stage-order').textContent).toBe('build a village');
    expect(screen.queryByTestId('stage-progress')).toBeNull();
    expect(screen.getByTestId('stage').children).toHaveLength(1);
  });

  it('[ASST-74] pressing an answer chooses it without answering, and Submit answers with the one chosen', () => {
    const { log, style } = round();
    const onGateAnswer = vi.fn();
    renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    const group = screen.getByRole('group', { name: 'Which style?' });
    const answers = within(group).getAllByTestId('request-answer');
    // The answer that reads as the panel's own last row is not shown twice.
    expect(answers.map((row) => row.textContent)).toEqual(['Harbour', 'Hamlet']);
    expect(within(group).getByTestId('request-decide').textContent).toBe(label('agent.ask_decide'));
    // That words are an answer too is the cell's description, heard and not shown: the field under it says so in sight.
    expect(document.getElementById(group.getAttribute('aria-describedby')!)?.textContent).toBe(label('agent.ask_own_answer'));

    expect(submit().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(submit());
    fireEvent.click(answers[1]!);
    expect(pressed(answers)).toEqual([false, true]);
    fireEvent.click(answers[0]!);
    expect(pressed(answers)).toEqual([true, false]);
    expect(onGateAnswer).not.toHaveBeenCalled();

    expect(submit().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(submit());
    expect(onGateAnswer).toHaveBeenCalledExactlyOnceWith(style, { words: 'Harbour' });
  });

  it('[ASST-74] ends every question on a row that leaves the choice to the assistant', () => {
    const { log, style } = round();
    const onGateAnswer = vi.fn();
    renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    fireEvent.click(screen.getByTestId('request-decide'));
    expect(onGateAnswer).not.toHaveBeenCalled();
    fireEvent.click(submit());
    expect(onGateAnswer).toHaveBeenCalledExactlyOnceWith(style, { words: label('agent.ask_decide') });
  });

  it('[ASST-74] lets go of the chosen answer when words are begun in the field', () => {
    const { log } = round();
    const onGateAnswer = vi.fn();
    renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    const answers = screen.getAllByTestId('request-answer');
    fireEvent.click(answers[0]!);
    fireEvent.change(document.querySelector<HTMLTextAreaElement>('[data-testid="field-input"]')!, { target: { value: 'An inn town' } });
    expect(pressed(answers)).toEqual([false, false]);
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(submit());
    expect(onGateAnswer).not.toHaveBeenCalled();
  });

  it('[ASST-74] turns to the next question of the round with nothing chosen', async () => {
    const { log, style, size } = round();
    const onGateAnswer = vi.fn();
    const ui = renderWithI18n(panel(deriveView(log), { onGateAnswer }));
    fireEvent.click(screen.getAllByTestId('request-answer')[0]!);
    answerGate(log, style, 'words', 'Harbour');
    ui.rerender(panel(deriveView(log), { onGateAnswer }));
    const group = await screen.findByRole('group', { name: 'How large?' });
    const answers = within(group).getAllByTestId('request-answer');
    expect(answers.map((row) => row.textContent)).toEqual(['Small', 'Large']);
    expect(pressed(answers)).toEqual([false, false]);
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(answers[1]!);
    fireEvent.click(submit());
    expect(onGateAnswer).toHaveBeenLastCalledWith(size, { words: 'Large' });
  });
});

describe('stopping and continuing a job', () => {
  it('[ASST-12] Stop on a working job acts at once, with no question first', () => {
    const onStop = vi.fn();
    renderWithI18n(panel(emptyView({ phase: 'executing', current: makeJob() }), { onStop }));
    fireEvent.click(button('agent.action_stop'));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('[ASST-12] a stopped job offers Continue, which one press takes, and ending it', () => {
    const onResume = vi.fn();
    const onStop = vi.fn();
    const onEnd = vi.fn();
    renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped' } }), { onResume, onStop, onEnd }));
    expect(buttons('agent.action_stop')).toHaveLength(0);
    const resume = button('agent.action_resume');
    fireEvent.click(resume);
    fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledOnce();
    fireEvent.click(button('agent.request_end_job'));
    expect(onEnd).toHaveBeenCalledOnce();
    expect(onStop).not.toHaveBeenCalled();
  });

  it('[ASST-05] a job a removed key stopped says so once a key is held again, read from the event that held it', () => {
    renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped', by: 'key-removed' } }), { onResume: () => {} }));
    expect(screen.getByTestId('request-held').textContent).toContain(label('agent.error_key_cleared'));
    expect(buttons('agent.action_resume')).toHaveLength(1);
  });

  it('[ASST-125] a job another tab\'s take-over stopped says so where a stopped job says why', () => {
    renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped', by: 'map-taken' } }), { onResume: () => {} }));
    expect(screen.getByTestId('request-held').textContent).toContain(label('agent.stopped_map_taken'));
    expect(buttons('agent.action_resume')).toHaveLength(1);
  });

  it('[ASST-12] a job a reload stopped says so in the head whether or not the session came from storage', () => {
    const reloaded = renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped', by: 'reload' } }), { restored: false }));
    expect(screen.queryAllByText(label('agent.status_stopped_partway'))).not.toHaveLength(0);
    reloaded.unmount();
    renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped' } }), { restored: true }));
    expect(screen.queryAllByText(label('agent.status_stopped_partway')), 'a job the user stopped before the reload').toHaveLength(0);
  });

  it('offers no Continue where the panel was given no way to continue, and still ends the job', () => {
    const onEnd = vi.fn();
    renderWithI18n(panel(emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped' } }), { onEnd }));
    expect(buttons('agent.action_resume')).toHaveLength(0);
    fireEvent.click(button('agent.request_end_job'));
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('[ASST-55] a job held at its turn allowance offers Continue and ending it', () => {
    const onResume = vi.fn();
    const capped = makeJob({ outcome: 'capped' });
    renderWithI18n(panel(emptyView({ phase: 'capped', jobs: [capped], held: { why: 'allowance' } }), { onResume }));
    fireEvent.click(button('agent.action_resume'));
    expect(onResume).toHaveBeenCalledOnce();
    expect(buttons('agent.request_end_job')).toHaveLength(1);
  });
});

describe('a settled job', () => {
  it('rewinds only after its question is confirmed', () => {
    const onRewindAll = vi.fn();
    renderWithI18n(panel(emptyView({ jobs: [BUILT] }), { undoDepth: 3, onRewindAll }));
    fireEvent.click(button('agent.rewind_to_start'));
    expect(onRewindAll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('request-rewind-confirm'));
    expect(onRewindAll).toHaveBeenCalledExactlyOnceWith(BUILT);
  });

  it('asks its rewind question as a surface Escape puts away, once the job it waited on has come to rest', async () => {
    const over = { undoDepth: 3, onRewindAll: () => {} };
    const ui = renderWithI18n(panel(emptyView({ jobs: [BUILT] }), { ...over, running: true }));
    ui.rerender(panel(emptyView({ jobs: [BUILT] }), { ...over, running: false }));
    fireEvent.click(button('agent.rewind_to_start'));
    fireEvent.keyDown(screen.getByTestId('request-rewind-confirm'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('request-rewind-confirm')).toBeNull());
  });

  it('[ASST-75] asks for no rewind above the field while its record is open', async () => {
    renderWithI18n(panel(emptyView({ jobs: [BUILT] }), { undoDepth: 3, onRewind: () => {}, onRewindAll: () => {} }));
    expect(screen.queryAllByTestId('request-rewind')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('stage-open-process'));
    // The record arrives once the stage has left, and brings the job's rewind points with it.
    await waitFor(() => expect(screen.queryAllByTestId('record-point').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryAllByTestId('request-rewind')).toHaveLength(0));
  });

  it('offers no rewind once nothing of it is left on the map', () => {
    renderWithI18n(panel(emptyView({ jobs: [BUILT] }), { undoDepth: 0, onRewindAll: () => {} }));
    expect(buttons('agent.rewind_to_start')).toHaveLength(0);
  });
});

describe('a past job open in the panel', () => {
  const NEWER = makeJob({ orderSeq: 2, outcome: 'done' });

  it('goes back to the session, and clears its record only after the question is confirmed', async () => {
    const onClearRecord = vi.fn();
    renderWithI18n(panel(emptyView({ jobs: [BUILT, NEWER] }), { initialZone: { kind: 'record', seq: BUILT.orderSeq }, onClearRecord }));
    fireEvent.click(button('agent.history_clear_record'));
    expect(onClearRecord).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('request-forget-confirm'));
    expect(onClearRecord).toHaveBeenCalledExactlyOnceWith(BUILT.orderSeq);

    fireEvent.click(button('agent.action_back'));
    await waitFor(() => expect(buttons('agent.history_clear_record')).toHaveLength(0));
  });

  it('[ASST-36] holds the rewind of one built on another map, and says what would let it run', () => {
    const onRewindAll = vi.fn();
    renderWithI18n(panel(emptyView({ jobs: [BUILT, NEWER] }), {
      initialZone: { kind: 'record', seq: BUILT.orderSeq }, undoDepth: 3, otherMap: new Set([BUILT.orderSeq]), onRewindAll,
    }));
    const rewind = button('agent.rewind_to_start');
    expect(rewind.getAttribute('aria-disabled')).toBe('true');
    expect(rewind.title).toBe(label('agent.rewind_other_map'));
    fireEvent.click(rewind);
    expect(screen.queryByTestId('request-rewind-ask')).toBeNull();
    expect(onRewindAll).not.toHaveBeenCalled();
  });
});

describe('a panel with no provider connected', () => {
  it('[ASST-05] shows no field to type in, and offers key entry', async () => {
    renderWithI18n(panel(emptyView(), { connected: false }));
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(button('agent.connect_use_key'));
    // The keyless view leaves the body before the setup arrives.
    await waitFor(() => expect(screen.getByTestId('setup-key-input')).toBeTruthy());
  });

  it('opens Help at the supported providers from Learn more', () => {
    useEditorStore.getState().setHelpTarget(null);
    renderWithI18n(panel(emptyView(), { connected: false }));
    fireEvent.click(button('agent.learn_more'));
    expect(useEditorStore.getState().helpTarget).toEqual({ page: 'agent-setup', anchor: 'agsetup-providers' });
  });

  it('[ASST-27] opens key entry from the settings control, and leaves it by the same control', async () => {
    renderWithI18n(panel(emptyView(), { connected: false }));
    fireEvent.click(button('agent.action_settings'));
    await waitFor(() => expect(screen.getByTestId('setup-key-input')).toBeTruthy());
    expect(button('agent.action_settings').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('agent.action_settings'));
    await waitFor(() => expect(buttons('agent.connect_use_key')).toHaveLength(1));
  });
});

describe('when more than one thing could be asked', () => {
  const NEWER = makeJob({ orderSeq: 2, outcome: 'done' });
  const CAPPED = makeJob({ orderSeq: 2, outcome: 'capped' });
  const STOPPED = emptyView({ phase: 'stopped', current: makeJob(), held: { why: 'stopped' } });
  const opened = { initialZone: { kind: 'record', seq: BUILT.orderSeq } } as const;

  it('[ASST-75] asks about an open past job before connecting', () => {
    renderWithI18n(panel(emptyView({ jobs: [BUILT, NEWER] }), { ...opened, connected: false }));
    expect(buttons('agent.action_back')).toHaveLength(1);
    expect(buttons('agent.connect_use_key')).toHaveLength(0);
  });

  it('[ASST-75] asks about an open past job before the job held behind it', () => {
    renderWithI18n(panel(emptyView({ phase: 'capped', jobs: [BUILT, CAPPED], held: { why: 'allowance' } }), opened));
    expect(buttons('agent.action_back')).toHaveLength(1);
    expect(buttons('agent.action_resume')).toHaveLength(0);
  });

  it('[ASST-75] asks to connect before an open question', () => {
    renderWithI18n(panel(deriveView(twoOpen().log), { connected: false }));
    expect(buttons('agent.connect_use_key')).toHaveLength(1);
    expect(buttons('agent.gate_approve')).toHaveLength(0);
  });

  it('[ASST-75] asks to connect before continuing a held job', () => {
    renderWithI18n(panel(STOPPED, { connected: false }));
    expect(buttons('agent.connect_use_key')).toHaveLength(1);
    expect(buttons('agent.action_resume')).toHaveLength(0);
  });

  it('[ASST-75] asks an open question before a notice about storage', () => {
    renderWithI18n(panel(deriveView(twoOpen().log), { storageNotice: 'pruned' }));
    expect(buttons('agent.gate_approve')).toHaveLength(1);
    expect(buttons('agent.action_dismiss')).toHaveLength(0);
  });

  it('[ASST-75] offers a held job before a notice about storage', () => {
    renderWithI18n(panel(STOPPED, { storageNotice: 'pruned', onResume: () => {} }));
    expect(buttons('agent.action_resume')).toHaveLength(1);
    expect(buttons('agent.action_dismiss')).toHaveLength(0);
  });

  it('[ASST-75] offers the repair of an error before a notice about storage', () => {
    const failed = makeJob({ outcome: 'incident', errorCls: 'overflow' });
    renderWithI18n(panel(emptyView({ phase: 'failed', jobs: [failed] }), { storageNotice: 'pruned' }));
    expect(buttons('agent.action_new_order')).toHaveLength(1);
    expect(buttons('agent.action_dismiss')).toHaveLength(0);
  });

  it('[ASST-75] offers trying a failed request again before a notice about storage', () => {
    const retrying = emptyView({ phase: 'retrying', current: makeJob(), retry: { attempt: 1, cls: 'overloaded', delayMs: 8000, since: 0 } });
    renderWithI18n(panel(retrying, { storageNotice: 'pruned', onRetryNow: () => {} }));
    expect(buttons('agent.action_retry_now')).toHaveLength(1);
    expect(buttons('agent.action_dismiss')).toHaveLength(0);
  });

  it('[ASST-75] gives a notice about storage before the rewind of the job just finished, which follows once it is put down', async () => {
    const finished = emptyView({ jobs: [BUILT] });
    const ui = renderWithI18n(panel(finished, { undoDepth: 3, onRewindAll: () => {}, storageNotice: 'pruned' }));
    expect(buttons('agent.action_dismiss')).toHaveLength(1);
    expect(buttons('agent.rewind_to_start')).toHaveLength(0);

    ui.rerender(panel(finished, { undoDepth: 3, onRewindAll: () => {}, storageNotice: 'pruned', storageDown: true }));
    await waitFor(() => expect(buttons('agent.action_dismiss')).toHaveLength(0));
    expect(buttons('agent.rewind_to_start')).toHaveLength(1);
  });
});
