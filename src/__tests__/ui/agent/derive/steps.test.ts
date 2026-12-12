/** What a run of steps shows as tokens: a step of several calls reads as each kind of thing it did. */
import { describe, expect, it } from 'vitest';
import type { OpRow } from '../../../../agent/panel';
import { runParts, stepRuns } from '../../../../ui/agent/derive/steps';

const op = (over: Partial<OpRow>): OpRow => ({ callId: 'c1', name: 'run_script', status: 'ok', summary: '', isRead: false, ...over });

describe('the tokens of a run of steps', () => {
  it('shows a step of several calls as one token for each tool it ran, in the order they first ran', () => {
    const [run] = stepRuns({ ops: [op({ detail: { work: [
      { name: 'build_road', write: true, calls: 5, cells: 0, objects: 64 },
      { name: 'place_objects', write: true, calls: 2, cells: 0, objects: 24 },
      { name: 'view_map', calls: 1, cells: 0, objects: 0 },
    ] } })] });
    expect(runParts(run!).map((part) => [part.name, part.calls])).toEqual([['build_road', 5], ['place_objects', 2], ['view_map', 1]]);
    expect(new Set(runParts(run!).map((part) => part.key)).size).toBe(3);
  });

  it('shows repeated like steps as one token that counts them', () => {
    const [run] = stepRuns({ ops: [op({ callId: 'a', name: 'place_object' }), op({ callId: 'b', name: 'place_object' })] });
    expect(runParts(run!)).toEqual([{ key: 'a', name: 'place_object', calls: 2 }]);
  });
});
