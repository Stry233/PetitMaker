// @vitest-environment jsdom
/** What a job that has ended must say whatever it looks like: its counts, what a past job's record
 *  holds and offers, how a rewound job reads, and that nothing is said of a question nobody asked. */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { emptyView, type JobView, type OpRow, type PanelView } from '../../../../agent/panel';
import { translateFor } from '../../../../i18n/context';
import type { TextKey } from '../../../../i18n/keys';
import { useEditorStore } from '../../../../state/store';
import { PanelShell } from '../../../../ui/agent/PanelShell';
import { Stage } from '../../../../ui/agent/stage/Stage';
import { makeJob, panelProps, renderWithI18n, type FlatPanelProps } from '../../../_support/agent-panel';

const en = (key: TextKey, params?: Record<string, number>): string => translateFor('en', key, params);

let opSeq = 0;
function makeOp(over: Partial<OpRow> = {}): OpRow {
  opSeq += 1;
  return { callId: `fin-${opSeq}`, name: 'place_object', status: 'ok', summary: '', isRead: false, ...over };
}

/** A finished build of one look and three edits, with the checkpoint the map's history still reaches. */
const VILLAGE: JobView = makeJob({
  orderSeq: 7,
  outcome: 'done',
  kind: 'build',
  summary: 'A fishing village stands on the east shore.',
  ops: [
    makeOp({ name: 'view_map', isRead: true }),
    makeOp({ name: 'build_road', detail: { cells: 118 }, checkpointIndex: 0 }),
    makeOp({ name: 'place_object', detail: { objects: 6 }, checkpointIndex: 0 }),
    makeOp({ name: 'scatter_objects', detail: { objects: 24 }, checkpointIndex: 0 }),
  ],
  checkpoints: [{ undoIndex: 0, label: 'job' }],
  endUndoIndex: 3,
});

const stage = (job: JobView) => renderWithI18n(<Stage job={job} now={0} helpers={[]} onOpenProcess={() => {}} onOpenHelper={() => {}} />);

/** The panel over `view`, connected. */
function panel(view: PanelView, over: Partial<FlatPanelProps> = {}) {
  return renderWithI18n(<PanelShell {...panelProps({ view, connected: true, now: 0, onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, ...over })} />);
}

const figure = (key: string): HTMLElement | null => screen.getByTestId('stage-figures').querySelector(`[data-figure="${key}"]`);

beforeEach(() => { useEditorStore.setState({ locale: 'en' }); });

describe('a finished job in figures', () => {
  it('counts the cells and objects of every step as its changes, and every step as a step', async () => {
    stage(VILLAGE);
    await waitFor(() => expect(figure('changes')?.textContent).toBe(`148${en('agent.figure_changes')}`));
    await waitFor(() => expect(figure('steps')?.textContent).toBe(`4${en('agent.figure_steps')}`));
  });

  it('shows no helpers figure for a job that briefed none', () => {
    stage(VILLAGE);
    expect(figure('helpers')).toBeNull();
  });

  it('counts the looks of a job that only answered', () => {
    const looks = [makeOp({ name: 'view_map', isRead: true }), makeOp({ name: 'get_stats', isRead: true }), makeOp({ name: 'evaluate_map', isRead: true })];
    stage(makeJob({ outcome: 'done', kind: 'answer', summary: 'About 214 flat cells.', ops: looks }));
    expect(screen.getByTestId('stage-answer-note').textContent).toContain(en('agent.answer_reads', { n: 3 }));
    expect(screen.queryByTestId('stage-figures')).toBeNull();
  });
});

describe('a past job opened from the list', () => {
  const NEWER = makeJob({ orderSeq: 9, outcome: 'done', kind: 'answer', summary: 'The north bay is deeper.' });

  async function openPast(): Promise<void> {
    panel(emptyView({ jobs: [VILLAGE, NEWER] }), { undoDepth: 5, onRewind: () => {}, onRewindAll: () => {} });
    fireEvent.click(screen.getByTestId('past-jobs-toggle'));
    fireEvent.click((await screen.findAllByTestId('past-job'))[0]!);
    await screen.findByTestId('request-back');
  }

  it('shows its steps in its process record', async () => {
    await openPast();
    fireEvent.click(await screen.findByTestId('stage-open-process'));
    await waitFor(() => expect(screen.getAllByTestId('record-step')).toHaveLength(4));
  });

  it('[ASST-36] offers no rewind to one of its steps, and the rewind of the whole job once its record is closed', async () => {
    await openPast();
    expect(screen.queryAllByTestId('request-rewind')).toHaveLength(1);
    fireEvent.click(await screen.findByTestId('stage-open-process'));
    await screen.findAllByTestId('record-step');
    expect(screen.queryAllByTestId('record-rewind')).toHaveLength(0);
    await waitFor(() => expect(screen.queryAllByTestId('request-rewind')).toHaveLength(0));
    fireEvent.click(screen.getByTestId('sheet-back'));
    await waitFor(() => expect(screen.queryAllByTestId('request-rewind')).toHaveLength(1));
  });
});

describe('the keyboard in a record', () => {
  const NEWER = makeJob({ orderSeq: 9, outcome: 'done', kind: 'answer', summary: 'The north bay is deeper.' });

  it('stands on the way back as a record opens, and on the control that opened it once it is closed', async () => {
    panel(emptyView({ jobs: [VILLAGE] }), { undoDepth: 5 });
    const opener = await screen.findByTestId('stage-open-process');
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('sheet-back')));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('stage-open-process')));
  });

  it('leaves a past job on Escape, its record first', async () => {
    panel(emptyView({ jobs: [VILLAGE, NEWER] }), { undoDepth: 5 });
    fireEvent.click(screen.getByTestId('past-jobs-toggle'));
    fireEvent.click((await screen.findAllByTestId('past-job'))[0]!);
    await screen.findByTestId('request-back');
    fireEvent.click(await screen.findByTestId('stage-open-process'));
    await screen.findByTestId('sheet-back');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sheet-back')).toBeNull());
    expect(screen.getByTestId('request-back')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('request-back')).toBeNull());
  });
});

describe('a job rewound to its start', () => {
  const REWOUND: JobView = { ...VILLAGE, checkpoints: [{ undoIndex: 0, label: 'job', rewound: true }] };

  it('[ASST-53] says on the stage what is true of the map, in place of its closing words', () => {
    stage(REWOUND);
    expect(screen.getByTestId('stage-rewound').textContent).toBe(en('agent.stage_rewound'));
    expect(screen.queryByTestId('stage-closing')).toBeNull();
    expect(screen.queryByText(VILLAGE.summary!)).toBeNull();
  });

  it('[ASST-53] reads rewound in the head, which no longer says its edits are kept', () => {
    panel(emptyView({ jobs: [REWOUND] }), { undoDepth: 0 });
    expect(screen.getByTestId('status-word').textContent).toBe(en('agent.history_rewound'));
    expect(screen.queryByTestId('status-fact')?.textContent ?? '').not.toBe(en('agent.status_edits_kept'));
    expect(screen.getAllByText(en('agent.stage_rewound'))).toHaveLength(1);
    expect(screen.queryAllByTestId('request-rewind')).toHaveLength(0);
  });
});

describe('a stopped job that asked nothing', () => {
  const stopped = makeJob({ outcome: 'aborted', ops: [makeOp({ detail: { objects: 3 } })], checkpoints: [{ undoIndex: 0, label: 'job' }] });

  it('says nothing about an unanswered question, nor does one whose question was answered', () => {
    const none = stage(stopped);
    expect(screen.queryByTestId('stage-lapsed')).toBeNull();
    none.unmount();
    stage({ ...stopped, asks: [{ gateId: 'g', scope: 'tool', summary: 'Lay a road', verdict: 'approved' }] });
    expect(screen.queryByTestId('stage-lapsed')).toBeNull();
  });
});
