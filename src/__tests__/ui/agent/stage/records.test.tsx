// @vitest-environment jsdom
/** What a job's record and its stage must say whatever they look like: what a rewind costs before it
 *  runs, why a rewind is held, and that another map stopped the job. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { HelperView, JobView, OpRow, TakeBackFacts } from '../../../../agent/panel';
import { translateFor } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { HELPER_WORD } from '../../../../ui/agent/derive/helpers';
import { HelperSheet } from '../../../../ui/agent/sheets/HelperSheet';
import { ProcessSheet } from '../../../../ui/agent/sheets/ProcessSheet';
import { Stage } from '../../../../ui/agent/stage/Stage';
import { makeJob, renderWithI18n } from '../../../_support/agent-panel';

const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);

let opSeq = 0;
function makeOp(over: Partial<OpRow> = {}): OpRow {
  opSeq += 1;
  return { callId: `op-${opSeq}`, name: 'place_object', status: 'ok', summary: '', isRead: false, ...over };
}

/** A finished job of three checkpoints that settled at depth 15. */
const VILLAGE: JobView = makeJob({
  orderSeq: 7,
  outcome: 'done',
  ops: [
    makeOp({ name: 'build_road', detail: { cells: 118 }, checkpointIndex: 0 }),
    makeOp({ name: 'place_object', detail: { objects: 6 }, checkpointIndex: 1 }),
    makeOp({ name: 'scatter_objects', detail: { objects: 24 }, checkpointIndex: 2 }),
  ],
  checkpoints: [
    { undoIndex: 0, label: 'job' },
    { undoIndex: 4, label: 'stage', stageIndex: 0 },
    { undoIndex: 11, label: 'stage', stageIndex: 1 },
  ],
  endUndoIndex: 15,
});

function record(job: JobView, facts: TakeBackFacts, onRewind: (job: JobView, index: number) => void = () => {}) {
  return renderWithI18n(
    <ProcessSheet job={job} helpers={[]} rewind={{ job, facts, onRewind }} onBack={() => {}} onOpenHelper={() => {}} />,
  );
}

const rewinds = () => screen.getAllByTestId('record-rewind') as HTMLButtonElement[];
const question = () => screen.getByTestId('record-rewind-ask').textContent ?? '';

beforeEach(() => { useEditorStore.setState({ locale: 'en' }); });

describe('a rewind in the process record', () => {
  it('[ASST-09] asks first and says how many steps it takes back, and how many of them were not the job\'s', () => {
    const onRewind = vi.fn();
    record(VILLAGE, { running: false, undoDepth: 27 }, onRewind);
    fireEvent.click(rewinds()[0]!);
    expect(onRewind).not.toHaveBeenCalled();
    expect(question()).toMatch(/27.*12/);
    fireEvent.click(screen.getByTestId('record-rewind-confirm'));
    expect(onRewind).toHaveBeenCalledExactlyOnceWith(VILLAGE, 0);
  });

  it('[ASST-09] names the total alone where nothing was laid over the job', () => {
    record(VILLAGE, { running: false, undoDepth: 15 });
    fireEvent.click(rewinds()[1]!);
    expect(question()).toContain('Rewind 11 steps?');
  });

  it('runs nothing on Cancel', () => {
    const onRewind = vi.fn();
    record(VILLAGE, { running: false, undoDepth: 15 }, onRewind);
    fireEvent.click(rewinds()[1]!);
    fireEvent.click(screen.getByTestId('record-rewind-cancel'));
    expect(onRewind).not.toHaveBeenCalled();
  });

  it('shows the steps it would discard while it asks, and no others', () => {
    record(VILLAGE, { running: false, undoDepth: 15 });
    const previewed = () => screen.getAllByTestId('record-step').map((step) => step.parentElement!.getAttribute('data-preview'));
    expect(previewed()).toEqual(['false', 'false', 'false']);
    fireEvent.click(rewinds()[1]!);
    expect(previewed()).toEqual(['false', 'true', 'true']);
  });

  it('[ASST-36] stands disabled and says why while a job runs', () => {
    const onRewind = vi.fn();
    record(VILLAGE, { running: true, undoDepth: 15 }, onRewind);
    expect(rewinds().map((button) => button.disabled)).toEqual([true, true, true]);
    for (const why of screen.getAllByTestId('record-rewind-why')) expect(why.textContent).toBe(en('agent.rollback_busy'));
    fireEvent.click(rewinds()[0]!);
    expect(screen.queryByTestId('record-rewind-ask')).toBeNull();
    expect(onRewind).not.toHaveBeenCalled();
  });

  it('[ASST-36] is held with its reason on a record made on another map, and on one that names no map', () => {
    const other = record(VILLAGE, { running: false, undoDepth: 15, otherMap: new Set([VILLAGE.orderSeq]) });
    expect(rewinds().every((button) => button.disabled)).toBe(true);
    expect(screen.getAllByTestId('record-rewind-why')[0]!.textContent).toBe(en('agent.rewind_other_map'));
    other.unmount();
    record(VILLAGE, { running: false, undoDepth: 15, unknownMap: new Set([VILLAGE.orderSeq]) });
    expect(rewinds().every((button) => button.disabled)).toBe(true);
    expect(screen.getAllByTestId('record-rewind-why')[0]!.textContent).toBe(en('agent.rewind_unknown_map'));
  });

  it('[ASST-36] is not offered where it would take nothing of the job back', () => {
    record(VILLAGE, { running: false, undoDepth: 4 });
    expect(rewinds()).toHaveLength(1);
  });

  it('offers none on a job already rewound, and says so', () => {
    const rewound: JobView = { ...VILLAGE, checkpoints: VILLAGE.checkpoints.map((point) => ({ ...point, rewound: true as const })) };
    record(rewound, { running: false, undoDepth: 0 });
    expect(screen.queryAllByTestId('record-rewind')).toHaveLength(0);
    expect(screen.getAllByTestId('record-point')[0]!.textContent).toBe(en('agent.step_rewound'));
  });
});

describe('a stopped job on the stage', () => {
  const stopped = makeJob({ outcome: 'aborted', ops: [makeOp({ detail: { objects: 3 } })], checkpoints: [{ undoIndex: 0, label: 'job' }] });
  const stage = (job: JobView) => renderWithI18n(<Stage job={job} now={0} helpers={[]} onOpenProcess={() => {}} onOpenHelper={() => {}} />);

  it('[ASST-26] says another map was opened where that stopped it', () => {
    const left = stage({ ...stopped, stoppedBy: 'map-left' });
    expect(screen.getByTestId('stage-stop-cause').textContent).toBe(en('agent.stage_map_left'));
    left.unmount();
    stage(stopped);
    expect(screen.queryByTestId('stage-stop-cause')).toBeNull();
  });

  it('[ASST-05] says the key was removed, or a reload cut it off, where that stopped it', () => {
    const keyless = stage({ ...stopped, stoppedBy: 'key-removed' });
    expect(screen.getByTestId('stage-stop-cause').textContent).toBe(en('agent.error_key_cleared'));
    keyless.unmount();
    stage({ ...stopped, stoppedBy: 'reload' });
    expect(screen.getByTestId('stage-stop-cause').textContent).toBe(en('agent.status_stopped_partway'));
  });

  it('says a question was left unanswered when it stopped', () => {
    stage({ ...stopped, asks: [{ gateId: 'g', scope: 'tool', summary: 'Lay a road', verdict: 'unanswered' }] });
    expect(screen.getByTestId('stage-lapsed').textContent).toBe(en('agent.stage_question_lapsed'));
  });
});

describe('a helper\'s record', () => {
  const helper = (ops: OpRow[], state: HelperView['state']): HelperView => ({
    label: 'Orchard', task: '', area: { origin: { x: 0, y: 0 }, width: 8, height: 8 }, state, turn: { n: 2, of: 8 }, ops,
  });
  const sheet = (view: HelperView) => renderWithI18n(<HelperSheet helper={{ callId: 'h', ordinal: 0, view }} now={0} onBack={() => {}} />);
  const steps = () => screen.queryAllByTestId('record-step').map((step) => step.getAttribute('data-standing'));

  it('names the step at work once, above its turns, and the steps that ended among them', () => {
    sheet(helper([makeOp({ name: 'build_road' }), makeOp({ name: 'scatter_objects', status: 'run' })], 'working'));
    expect(screen.getByTestId('stage-now-head').textContent).toBe(en('agent.verb_scatter_objects'));
    expect(steps()).toEqual(['ok']);
  });

  it('names the last step above its turns between two steps, and how it stands before the first', () => {
    const none = sheet(helper([], 'thinking'));
    expect(screen.getByTestId('stage-now-head').textContent).toBe(en('agent.helper_thinking'));
    none.unmount();
    sheet(helper([makeOp({ name: 'build_road' }), makeOp({ name: 'scatter_objects' })], 'thinking'));
    expect(screen.getByTestId('stage-now-head').textContent).toBe(en('agent.verb_scatter_objects'));
    expect(steps()).toEqual(['ok', 'ok']);
  });

  it('[ASST-68] reads a helper out of turns as stopped, and ends its record saying it ran out of turns', () => {
    expect(HELPER_WORD.capped).toBe(HELPER_WORD.stopped);
    sheet(helper([makeOp({ name: 'build_road' })], 'capped'));
    const record = screen.getByTestId('helper-sheet');
    expect(record.textContent).toContain(en('agent.helper_stopped'));
    const last = screen.getByTestId('helper-capped');
    expect(last.textContent).toBe(en('agent.helper_capped'));
    expect(last.compareDocumentPosition(screen.getByTestId('record-step')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('says nothing of turns in the record of a helper that was stopped', () => {
    sheet(helper([makeOp({ name: 'build_road' })], 'stopped'));
    expect(screen.queryByTestId('helper-capped')).toBeNull();
  });
});

describe('a step that ran a script', () => {
  const CODE = "pave(R(62, 44, 84, 44), 'path-overgrown-dirt'); put('bridge-plank', 71, 47);";
  const script = (over: Partial<OpRow> = {}): OpRow => makeOp({
    name: 'run_script', input: { code: CODE }, summary: 'pave (62,44)-(84,44) 23x1 path-overgrown-dirt: 23/23 cells paved',
    detail: {
      cells: 0, objects: 25,
      work: [
        { name: 'inspect_region', calls: 1, cells: 0, objects: 0 },
        { name: 'build_road', write: true, calls: 1, cells: 0, objects: 23, items: ['path-overgrown-dirt'] },
        { name: 'place_object', write: true, calls: 2, cells: 0, objects: 2, items: ['bridge-plank'] },
      ],
    },
    ...over,
  });
  const look = (): OpRow => makeOp({ name: 'run_script', input: { code: 'print(look(region));' }, isRead: true, detail: { cells: 0, objects: 0, work: [{ name: 'inspect_region', calls: 1, cells: 0, objects: 0 }] } });

  it('[ASST-70] is named in the record by the edits it made and the things it placed, never by its text or a place', () => {
    const job = makeJob({ orderSeq: 3, outcome: 'done', ops: [look(), script()], checkpoints: [{ undoIndex: 0, label: 'job' }], endUndoIndex: 2 });
    record(job, { running: false, undoDepth: 2 });
    const [read, built] = screen.getAllByTestId('record-step').map((step) => step.textContent ?? '');
    expect(read).toContain(en('agent.verb_inspect_region'));
    expect(built).toContain(en('agent.verb_build_road'));
    expect(built).toContain(en('agent.verb_place_object'));
    expect(screen.getByTestId('record-step-target').textContent).not.toBe('');
    const shown = document.body.textContent ?? '';
    expect(shown).not.toMatch(/pave\(|run_script|\(\s*\d+\s*,\s*\d+\s*\)|path-overgrown-dirt|bridge-plank/);
  });

  it('[ASST-70] stands on the stage as the kind of edit it made, so scripts of different work are different steps', () => {
    const paving = script({ detail: { cells: 0, objects: 23, work: [{ name: 'build_road', write: true, calls: 1, cells: 0, objects: 23 }] } });
    const placing = script({ detail: { cells: 0, objects: 6, work: [{ name: 'place_object', write: true, calls: 6, cells: 0, objects: 6 }] } });
    const job = makeJob({ orderSeq: 3, ops: [look(), paving, script({ detail: { ...paving.detail } }), placing], checkpoints: [{ undoIndex: 0, label: 'job' }] });
    renderWithI18n(<Stage job={job} phase="executing" now={0} helpers={[]} onOpenProcess={() => {}} onOpenHelper={() => {}} />);
    const tokens = screen.getAllByTestId('stage-token').map((token) => token.getAttribute('aria-label') ?? '');
    expect(tokens).toHaveLength(3);
    expect(tokens[0]).toContain(en('agent.verb_inspect_region'));
    expect(tokens[1]).toContain(en('agent.verb_build_road'));
    expect(tokens[2]).toContain(en('agent.verb_place_object'));
    expect(tokens.join(' ')).not.toMatch(/run_script|pave\(/);
  });

  it('keeps the step beside the picture where a script that edited the map also looked at it', () => {
    const job = makeJob({ orderSeq: 3, outcome: 'done', ops: [script({ image: 'data:image/png;base64,AAAA' })], checkpoints: [{ undoIndex: 0, label: 'job' }], endUndoIndex: 2 });
    record(job, { running: false, undoDepth: 2 });
    expect(screen.getAllByTestId('record-step')).toHaveLength(1);
    expect(screen.getAllByTestId('record-look')).toHaveLength(1);
  });

  it('[ASST-77] keeps every question a script asked with its answer, and a script declined at its first edit reads declined', () => {
    const built = script({ callId: 'built' });
    const declined = script({
      callId: 'declined', status: 'skipped',
      detail: { cells: 0, objects: 0, halted: 'declined', work: [{ name: 'place_object', write: true, calls: 0, cells: 0, objects: 0 }] },
    });
    const asks: JobView['asks'] = [
      { gateId: 'g1', scope: 'tool', callId: 'built', call: { name: 'build_road', input: {} }, summary: 'Lay a road of 23 tiles', verdict: 'approved' },
      { gateId: 'g2', scope: 'tool', callId: 'built', call: { name: 'place_object', input: {} }, summary: 'Place a plank bridge', verdict: 'approved' },
      { gateId: 'g3', scope: 'tool', callId: 'declined', call: { name: 'place_object', input: {} }, summary: 'Place a bench', verdict: 'declined' },
    ];
    const job = makeJob({ orderSeq: 3, outcome: 'done', ops: [built, declined], asks, checkpoints: [{ undoIndex: 0, label: 'job' }], endUndoIndex: 2 });
    record(job, { running: false, undoDepth: 2 });
    const asked = screen.getAllByTestId('record-ask').map((ask) => ask.textContent ?? '');
    expect(asked).toHaveLength(3);
    expect(asked[0]).toContain('Lay a road of 23 tiles');
    expect(asked[1]).toContain('Place a plank bridge');
    expect(asked[2]).toContain('Place a bench');
    const steps = screen.getAllByTestId('record-step');
    expect(steps[1]?.getAttribute('data-standing')).toBe('unmade');
    expect(steps[1]?.textContent).toContain(en('agent.verb_place_object'));
    expect(steps[1]?.textContent).toContain(en('agent.op_chip_declined'));
  });

  it('[ASST-70] says a script that stopped partway kept the edits it had made, and one that landed nothing failed', () => {
    const broke = script({ status: 'error', detail: { cells: 27, objects: 0, work: [{ name: 'draw_area', write: true, calls: 1, cells: 27, objects: 0 }] } });
    const refused = script({ status: 'error', detail: { cells: 0, objects: 0, work: [{ name: 'place_object', write: true, calls: 0, cells: 0, objects: 0 }] } });
    const job = makeJob({ orderSeq: 3, outcome: 'done', ops: [broke, refused], checkpoints: [{ undoIndex: 0, label: 'job' }], endUndoIndex: 2 });
    record(job, { running: false, undoDepth: 2 });
    const came = screen.getAllByTestId('record-step-came').map((note) => note.textContent ?? '');
    const reasons = screen.getAllByTestId('record-step-reason').map((note) => note.textContent ?? '');
    expect(came[0]).toContain(en('agent.op_chip_partial'));
    expect(reasons[0]).toBe(en('agent.op_detail_stopped'));
    expect(came[1]).toContain(en('agent.step_failed'));
    // A failure with nothing more to say than its chip carries no line.
    expect(reasons).toHaveLength(1);
  });
});

describe('a look\'s picture in the process record', () => {
  const PICTURE = 'data:image/png;base64,AAAA';
  const seen = (): OpRow => makeOp({ name: 'run_script', input: { code: 'print(look(region));' }, isRead: true, image: PICTURE, detail: { cells: 0, objects: 0, work: [{ name: 'inspect_region', calls: 1, cells: 0, objects: 0 }] } });
  const shownLarge = () => screen.queryByRole('dialog', { name: en('agent.op_view_alt') });

  it('[ASST-80] shows the picture large over the window on a press, which a press or Escape closes', () => {
    record(makeJob({ orderSeq: 3, outcome: 'done', ops: [seen()], checkpoints: [{ undoIndex: 0, label: 'job' }], endUndoIndex: 1 }), { running: false, undoDepth: 1 });
    const thumbnail = screen.getByRole('button', { name: en('agent.op_view_alt') });
    fireEvent.click(thumbnail);
    expect(shownLarge()?.querySelector('img')?.getAttribute('src')).toBe(PICTURE);
    fireEvent.click(shownLarge()!);
    expect(shownLarge()).toBeNull();
    fireEvent.click(thumbnail);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(shownLarge()).toBeNull();
  });
});
