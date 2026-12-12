/**
 * The one safety model every take-back in the panel reads, and the job readings beside it.
 *
 * A rewind must not pop the user's own later edits off the undo stack in silence. The model's job is
 * to state what a press costs and which part of that cost was never the job's, and where taking a job
 * back rewinds to.
 */
import { describe, it, expect } from 'vitest';
import { isRewound, jobStanding, keyGone, rewindBlock, rollbackCost, takeBackStanding, type StandingInputs } from '../../../../agent/core/view/job-readings';
import type { JobView, PanelView } from '../../../../agent/core/view/view-types';
import type { ToolResultDetail } from '../../../../agent/core/types';
import { append, createLog } from '../../../../agent/core/log';
import { deriveView } from '../../../../agent/core/view/project-view';
import { editCount, readCount, settledAs } from '../../../../agent/core/view/job-readings';

/** A job with checkpoints at these undo watermarks. */
const job = (orderSeq: number, ...marks: number[]) => ({ orderSeq, checkpoints: marks.map((undoIndex) => ({ undoIndex })) }) as unknown as JobView;

describe('rollbackCost: what a press would pop', () => {
  it('counts every entry above the watermark, not the job\'s own edits', () => {
    // The job wrote 4 (depth 3 -> 7), and the user then laid 12 by hand.
    expect(rollbackCost(3, 19, 7)).toEqual({ steps: 16, mine: 12 });
  });

  it('reports no later work of the user\'s where the map has not moved since the job', () => {
    expect(rollbackCost(3, 7, 7)).toEqual({ steps: 4, mine: 0 });
  });

  it('leaves the split UNKNOWN rather than guessing where the record banked no settle depth', () => {
    const cost = rollbackCost(3, 19);
    expect(cost).toEqual({ steps: 16 });
    expect(cost?.mine).toBeUndefined();
  });

  it('answers nothing at all where the live depth is unknown', () => {
    expect(rollbackCost(3, undefined, 7)).toBeNull();
  });

  it('measures a MID-JOB watermark against the same settle depth', () => {
    // Rewinding to the job's second checkpoint (depth 5) with 12 later hand edits standing.
    expect(rollbackCost(5, 19, 7)).toEqual({ steps: 14, mine: 12 });
  });

  it('never reports a negative count when the stack already stands below the watermark', () => {
    expect(rollbackCost(7, 3, 9)).toEqual({ steps: 0, mine: 0 });
  });
});

describe('rollbackCost: the steps made by hand while the job worked', () => {
  /** Whose each undo entry is, oldest first: `h` by hand, `a` the assistant's, `?` not recorded. */
  const whose = (marks: string): (boolean | undefined)[] => [...marks].map((m) => (m === '?' ? undefined : m === 'h'));

  it('[ASST-09] counts a hand edit made during a finished job with the work laid after it', () => {
    // Watermark 1, the job's end at depth 5, one edit by hand during the job and one after it.
    expect(rollbackCost(1, 6, 5, { byHand: whose('haahah'), open: false })).toEqual({ steps: 5, mine: 2 });
    expect(rollbackCost(1, 5, 5, { byHand: whose('haaaa'), open: false })).toEqual({ steps: 4, mine: 0 });
  });

  it('[ASST-09] counts the hand edits of a job that has not ended, which records no end to measure from', () => {
    expect(rollbackCost(1, 4, undefined, { byHand: whose('haha'), open: true })).toEqual({ steps: 3, mine: 1 });
    expect(rollbackCost(1, 4, undefined, { byHand: whose('haaa'), open: true })).toEqual({ steps: 3, mine: 0 });
  });

  it('[ASST-09] states the total alone where the history does not say whose a step of an unended job is', () => {
    expect(rollbackCost(1, 4, undefined, { byHand: whose('ha?a'), open: true })).toEqual({ steps: 3 });
    // An ended job whose record kept no end may have a later job's steps above it.
    expect(rollbackCost(1, 4, undefined, { byHand: whose('haha'), open: false })).toEqual({ steps: 3 });
  });

  it('[ASST-09] counts only the steps known to be by hand below a finished job\'s end', () => {
    expect(rollbackCost(1, 6, 5, { byHand: whose('h?ahah'), open: false })).toEqual({ steps: 5, mine: 2 });
  });
});

describe('takeBackStanding: whether a take-back may run, where it rewinds to and what it costs', () => {
  /** A settled job with checkpoints at depths 3 and 5, settled at depth 7. */
  const built = { ...job(4, 3, 5), endUndoIndex: 7 } as JobView;
  const idle = { running: false, undoDepth: 19 };

  it('rewinds the whole job to its first checkpoint and one step to its own, at the stated cost', () => {
    expect(takeBackStanding(built, 'whole', idle)).toEqual({ at: 3, cost: { steps: 16, mine: 12 } });
    expect(takeBackStanding(built, 1, idle)).toEqual({ at: 5, cost: { steps: 14, mine: 12 } });
  });

  it('states no cost where the live depth is unknown, and still names where it rewinds to', () => {
    expect(takeBackStanding(built, 'whole', { running: false })).toEqual({ at: 3, cost: null });
  });

  it('refuses while a job runs', () => {
    expect(takeBackStanding(built, 'whole', { ...idle, running: true })).toEqual({ refused: 'busy' });
    expect(takeBackStanding(built, 1, { ...idle, running: true })).toEqual({ refused: 'busy' });
  });

  it('refuses a record of another map, and one whose map cannot be told', () => {
    expect(takeBackStanding(built, 'whole', { ...idle, otherMap: new Set([4]) })).toEqual({ refused: 'other-map' });
    expect(takeBackStanding(built, 0, { ...idle, unknownMap: new Set([4]) })).toEqual({ refused: 'unknown-map' });
  });

  it('refuses where the press would pop nothing: no such checkpoint, or a stack already at or below it', () => {
    expect(takeBackStanding(job(1), 'whole', idle)).toEqual({ refused: 'nothing' });
    expect(takeBackStanding(built, 2, idle)).toEqual({ refused: 'nothing' });
    expect(takeBackStanding(built, 'whole', { running: false, undoDepth: 3 })).toEqual({ refused: 'nothing' });
    expect(takeBackStanding(built, 1, { running: false, undoDepth: 4 })).toEqual({ refused: 'nothing' });
  });

  it('says a lasting refusal before the passing one, so a control that never returns is not drawn as waiting', () => {
    const running = { running: true, undoDepth: 19 };
    expect(takeBackStanding(built, 'whole', { ...running, otherMap: new Set([4]) })).toEqual({ refused: 'other-map' });
    expect(takeBackStanding(built, 'whole', { running: true, undoDepth: 3 })).toEqual({ refused: 'nothing' });
  });
});

describe('taking a whole job back', () => {
  it('rewinds to its first checkpoint, and has nowhere to go without one', () => {
    expect(takeBackStanding(job(1, 3, 5), 'whole', { running: false, undoDepth: 9 })).toMatchObject({ at: 3 });
    expect(takeBackStanding(job(1), 'whole', { running: false, undoDepth: 9 })).toEqual({ refused: 'nothing' });
  });

  it('reads a job as rewound by its recorded mark alone, whatever the undo depth', () => {
    const marked = { ...job(1, 3, 5), checkpoints: [{ undoIndex: 3, rewound: true }, { undoIndex: 5, rewound: true }] } as unknown as JobView;
    expect(isRewound(marked)).toBe(true);
    expect(isRewound(job(1, 3, 5))).toBe(false);
    expect(isRewound(job(3))).toBe(false);
    expect(takeBackStanding(job(1, 3, 5), 'whole', { running: false, undoDepth: 3 })).toEqual({ refused: 'nothing' });
  });

  it('[ASST-53] offers a job that ended on an error or was stopped the rewinds a finished one gets', () => {
    const facts = { running: false, undoDepth: 9 };
    const ended = (outcome: JobView['outcome']) => ({ ...job(1, 3, 5), endUndoIndex: 7, outcome }) as JobView;
    const finished = [takeBackStanding(ended('done'), 'whole', facts), takeBackStanding(ended('done'), 1, facts)];
    for (const outcome of ['incident', 'aborted', 'capped'] as const) {
      expect([takeBackStanding(ended(outcome), 'whole', facts), takeBackStanding(ended(outcome), 1, facts)]).toEqual(finished);
    }
  });
});

/** A projected job, settled or current as `over` says. */
function jobOf(over: Partial<JobView> = {}): JobView {
  return {
    orderSeq: 1, orderText: 'Build', orderAt: 0, ops: [], steerNotes: [], checkpoints: [], stamps: [],
    celebrate: false, asks: [], skills: [], worked: { ms: 0 }, ...over,
  };
}

function viewOf(over: Partial<PanelView> = {}): PanelView {
  return { phase: 'idle', jobs: [], queuedSteers: [], suggestion: null, lastEventAt: 0, ...over };
}

function standingOf(over: Partial<StandingInputs> = {}): ReturnType<typeof jobStanding> {
  return jobStanding({
    view: viewOf(), connected: true, openedSeq: null, cleared: new Set(), restored: false, ...over,
  });
}

describe('jobStanding: where each job of the session stands', () => {
  it('stands the newest settled job as its card and keeps it out of history', () => {
    const done = jobOf({ orderSeq: 2, outcome: 'done' });
    const standing = standingOf({ view: viewOf({ jobs: [jobOf({ outcome: 'done' }), done] }) });
    expect(standing.settled).toBe(done);
    expect(standing.past.map((j) => j.orderSeq)).toEqual([1]);
  });

  it('offers a restored stopped job for continuation, not as a job at work', () => {
    const held = jobOf({ orderSeq: 3 });
    const view = viewOf({ phase: 'stopped', current: held, held: { why: 'stopped', by: 'reload' } });
    expect(standingOf({ view, restored: true }).offered).toBe(held);
  });

  it('[ASST-05] keeps the job a removed key stopped and offers it for repair, until the job is ended', () => {
    const stopped = jobOf();
    const view = viewOf({ phase: 'stopped', current: stopped, held: { why: 'stopped', by: 'key-removed' } });
    const standing = standingOf({ connected: false, view });
    expect([standing.keyCleared, standing.offered]).toEqual([true, stopped]);
    expect(standingOf({ connected: false, view: viewOf({ phase: 'ended', jobs: [jobOf({ outcome: 'aborted', stoppedBy: 'key-removed' })] }) }).keyCleared).toBe(false);
  });

  it('[ASST-05] does not read a job the user stopped as one the key went missing under', () => {
    const view = viewOf({ phase: 'stopped', current: jobOf(), held: { why: 'stopped' } });
    expect(standingOf({ connected: false, view }).keyCleared).toBe(false);
  });

  it('stands a job held at its turn allowance as its card, the last one settled', () => {
    const capped = jobOf({ orderSeq: 2, outcome: 'capped' });
    const standing = standingOf({ view: viewOf({ phase: 'capped', jobs: [jobOf({ outcome: 'done' }), capped], held: { why: 'allowance' } }) });
    expect(standing.settled).toBe(capped);
  });

  it('replaces the card with an opened past record, and opens none over a current job', () => {
    const jobs = [jobOf({ orderSeq: 1, outcome: 'done' }), jobOf({ orderSeq: 2, outcome: 'done' })];
    const standing = standingOf({ view: viewOf({ jobs }), openedSeq: 1 });
    expect([standing.opened, standing.settled]).toEqual([jobs[0], null]);
    expect(standingOf({ view: viewOf({ jobs, current: jobOf({ orderSeq: 3 }) }), openedSeq: 1 }).opened).toBeUndefined();
  });

  it('reads the standing incident with the connection it failed on', () => {
    const on = { provider: 'claude', model: 'm', keyStamp: 3 };
    const jobs = [jobOf({ orderSeq: 4, outcome: 'incident', errorCls: 'auth', failedOn: on })];
    expect(standingOf({ view: viewOf({ phase: 'incident', jobs, held: { why: 'error' } }) }).incident).toEqual({ cls: 'auth', seq: 4, on });
    expect(standingOf({ view: viewOf({ phase: 'failed', jobs: [jobOf({ orderSeq: 5, outcome: 'incident', errorCls: 'overflow' })] }) }).incident)
      .toEqual({ cls: 'overflow', seq: 5 });
  });

});

describe('keyGone: the key went missing under a job that needed it', () => {
  it('never while connected', () => {
    expect(keyGone(viewOf({ phase: 'executing' }), true, undefined)).toBe(false);
  });

  it('keyless while a job is in flight or held because the key was removed, not for a job stopped otherwise or at rest', () => {
    expect((['executing', 'gated', 'stopped', 'capped', 'ended', 'idle'] as const).map((phase) => keyGone(viewOf({ phase }), false, undefined)))
      .toEqual([true, true, false, false, false, false]);
    expect(keyGone(viewOf({ phase: 'stopped', held: { why: 'stopped', by: 'key-removed' } }), false, undefined)).toBe(true);
  });

  it('on an incident only when authentication failed', () => {
    expect([keyGone(viewOf({ phase: 'incident' }), false, 'auth'), keyGone(viewOf({ phase: 'incident' }), false, 'network')]).toEqual([true, false]);
  });
});

describe('rewindBlock: why taking a job back may not rewind this map', () => {
  it('names another map before an unknown one, and nothing for a job of this map', () => {
    const one = jobOf({ orderSeq: 1 });
    expect(rewindBlock(one, new Set([1]), new Set([1]))).toBe('other-map');
    expect(rewindBlock(one, new Set(), new Set([1]))).toBe('unknown-map');
    expect(rewindBlock(one)).toBeUndefined();
  });
});

describe('a job whose steps each ran several calls', () => {
  /** One settled job of the given steps, each stamped as a write the way the loop stamps a script. */
  const settled = (...details: ToolResultDetail[]): JobView => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'how wide is the canal?', mapContext: '' });
    append(log, { kind: 'checkpoint', undoIndex: 0, label: 'job' });
    details.forEach((detail, i) => {
      append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: `c${i}`, name: 'run_script', input: { code: 'print(1)' }, argsDone: true }] });
      append(log, { kind: 'toolResult', callId: `c${i}`, name: 'run_script', write: true, content: 'ok', isError: false, detail });
    });
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'Three cells.' });
    return deriveView(log).jobs[0]!;
  };
  const looked = { cells: 0, objects: 0, work: [{ name: 'inspect_region', calls: 2, cells: 0, objects: 0 }] };
  const paved = { cells: 0, objects: 9, work: [{ name: 'build_road', write: true as const, calls: 1, cells: 0, objects: 9 }] };

  it('[ASST-71] reads as an answer where its steps only looked at the map, each step a read', () => {
    const job = settled(looked, looked);
    expect(settledAs(job)).toBe('answer');
    expect(readCount(job)).toBe(2);
    expect(editCount(job)).toBe(0);
  });

  it('[ASST-71] reads as a build once a step edited, and counts only the steps that looked as reads', () => {
    const job = settled(looked, paved);
    expect(settledAs(job)).toBe('built');
    expect(readCount(job)).toBe(1);
    expect(editCount(job)).toBe(9);
  });

  it('keeps a step that tried an edit and landed none as an edit that failed, never a read', () => {
    const job = settled({ cells: 0, objects: 0, work: [{ name: 'place_object', write: true, calls: 0, cells: 0, objects: 0 }] });
    expect(settledAs(job)).toBe('built');
    expect(readCount(job)).toBe(0);
  });
});

