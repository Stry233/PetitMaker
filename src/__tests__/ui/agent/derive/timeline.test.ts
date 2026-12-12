import { describe, expect, it } from 'vitest';
import { PROTOCOL, type AskRecord, type JobView, type OpRow, type ThoughtTurn } from '../../../../agent/panel';
import { inHandOf } from '../../../../ui/agent/derive/now';
import { timelineOf } from '../../../../ui/agent/derive/timeline';

type Source = { ops: OpRow[]; thought: NonNullable<JobView['thought']> };

const op = (callId: string, status: OpRow['status']): OpRow => ({ callId, name: 'scatter_objects', status, summary: '', isRead: false });
const turn = (seq: number, text: string, beforeIndex: number): ThoughtTurn => ({ seq, at: seq * 1000, ms: 400, chars: text.length, text, beforeIndex });
const source = (ops: OpRow[], marks: ThoughtTurn[], live?: string): Source => ({
  ops,
  thought: {
    chars: marks.reduce((sum, mark) => sum + mark.chars, 0), turns: marks.length, marks, ms: 400 * marks.length,
    ...(live !== undefined ? { live } : {}),
  },
});

/** What a record at work shows: the reasoning in its head, and the reasoning and the steps of its timeline. */
function shown(record: Source): { head: string; told: string[]; steps: string[] } {
  const inHand = inHandOf(record);
  const beats = timelineOf(record, inHand);
  return {
    head: inHand.tape.words,
    told: beats.flatMap((beat) => [beat.turn?.text ?? '', beat.live ?? '']).filter((words) => words !== ''),
    steps: beats.flatMap((beat) => beat.items.flatMap((item) => (item.kind === 'steps' ? item.run.ops.map((made) => made.callId) : []))),
  };
}

const FIRST = 'Three stands of pines, the tallest at the back.';
const SECOND = 'The middle stand goes nearer the quay.';

describe('a record at work tells its reasoning once', () => {
  it('keeps the words still arriving in its head', () => {
    expect(shown(source([], [], FIRST))).toEqual({ head: FIRST, told: [], steps: [] });
  });

  it('keeps a turn in its head while the turn\'s step is at work', () => {
    expect(shown(source([op('a', 'run')], [turn(1, FIRST, 0)]))).toEqual({ head: FIRST, told: [], steps: [] });
  });

  it('keeps a turn in its head while the turn\'s step waits on an answer', () => {
    expect(shown(source([op('a', 'pending-gate')], [turn(1, FIRST, 0)]))).toMatchObject({ head: FIRST, told: [] });
  });

  it('gives a turn to the timeline when its step ends', () => {
    expect(shown(source([op('a', 'ok')], [turn(1, FIRST, 0)]))).toEqual({ head: '', told: [FIRST], steps: ['a'] });
  });

  it('holds the turns that ended in the timeline and the one arriving in the head', () => {
    expect(shown(source([op('a', 'ok')], [turn(1, FIRST, 0)], SECOND))).toEqual({ head: SECOND, told: [FIRST], steps: ['a'] });
  });

  it('leaves an ended turn in the timeline while a later turn that told nothing works', () => {
    expect(shown(source([op('a', 'ok'), op('b', 'run')], [turn(1, FIRST, 0)]))).toEqual({ head: '', told: [FIRST], steps: ['a'] });
  });

  it('reads the words of a turn just committed as that turn\'s, not as more arriving', () => {
    expect(shown(source([op('a', 'run')], [turn(1, FIRST, 0)], FIRST))).toEqual({ head: FIRST, told: [], steps: [] });
  });

  it('tells every turn in the timeline of a record with no head', () => {
    const record = source([op('a', 'ok')], [turn(1, FIRST, 0)], SECOND);
    const told = timelineOf(record).flatMap((beat) => [beat.turn?.text ?? '', beat.live ?? '']).filter((words) => words !== '');
    expect(told).toEqual([FIRST, SECOND]);
  });

  it('tells a turn just committed once in a record with no head', () => {
    const record = source([op('a', 'run')], [turn(1, FIRST, 0)], FIRST);
    const told = timelineOf(record).flatMap((beat) => [beat.turn?.text ?? '', beat.live ?? '']).filter((words) => words !== '');
    expect(told).toEqual([FIRST]);
  });
});

describe('a round of questions in the record', () => {
  const asked = (gateId: string, summary: string, rest: Partial<AskRecord>): AskRecord => ({ gateId, scope: 'ask', summary, callId: 'round', ...rest });
  const round: OpRow = { callId: 'round', name: PROTOCOL.ask, status: 'ok', summary: '', isRead: true };
  const items = (asks: AskRecord[], ops: OpRow[] = [round, op('build', 'ok')]) =>
    timelineOf({ ops, asks }).flatMap((beat) => beat.items.map((item) => (item.kind === 'ask' ? `ask:${item.ask.summary}` : item.kind === 'steps' ? `steps:${item.run.ops.map((made) => made.callId).join()}` : item.kind)));

  it('[ASST-74] keeps every question of the round, in the order asked, where the round stood, and no step for the round itself', () => {
    const asks = [
      asked('g1', 'Which style?', { verdict: 'words', words: 'Harbour', answeredBy: 'quick' }),
      asked('g2', 'How large?', { verdict: 'words', words: 'About ten homes', answeredBy: 'typed' }),
      asked('g3', 'A stream?', { verdict: 'declined' }),
    ];
    expect(items(asks)).toEqual(['ask:Which style?', 'ask:How large?', 'ask:A stream?', 'steps:build']);
  });

  it('[ASST-74] shows a question asked again after a hold once, by its answer', () => {
    const asks = [
      asked('g1', 'Which style?', { verdict: 'unanswered' }),
      asked('g2', 'Which style?', { verdict: 'words', words: 'Harbour', answeredBy: 'quick' }),
    ];
    const beats = timelineOf({ ops: [round], asks });
    const shownAsks = beats.flatMap((beat) => beat.items.flatMap((item) => (item.kind === 'ask' ? [item.ask.gateId] : [])));
    expect(shownAsks).toEqual(['g2']);
  });

  it('[ASST-74] keeps the step of a round that was refused', () => {
    const refused: OpRow = { ...round, status: 'error' };
    expect(items([], [refused])).toEqual(['steps:round']);
  });
});
