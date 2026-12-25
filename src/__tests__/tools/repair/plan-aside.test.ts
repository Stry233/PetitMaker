/**
 * A relocation plan made without holding the page's thread: at once where its first slice makes it,
 * else in the worker, or in slices that let the page's own turns run between them where no worker
 * answers. Whichever way it is made, it is the plan `planRelocation` makes. The clock is the test's,
 * so no reading depends on the machine's speed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSave } from '../../../io/save/parse';
import { decodeSave } from '../../../io/save/json-codec';
import { createDefaultRegistry } from '../../../rules';
import { clearUnderLandmarks } from '../../../tools/repair/landmark-clearance';
import { landAside, planAside } from '../../../tools/repair/plan-aside';
import { PLAN_QUIET_MS } from '../../../tools/repair/plan-in-worker';
import { planJob, planJobOf } from '../../../tools/repair/plan-job';
import { applyRelocation, planRelocation, relocationLanding } from '../../../tools/repair/relocation-plan';
import { createExecutor } from '../../../state/executor';
import { isAbortError } from '../../../platform/async/abort';
import type { RelocationReply, RelocationRequest } from '../../../tools/repair/relocation.worker';

const FILE = join(__dirname, '..', '..', 'fixtures', 'saves', 'hexia-plaza-frame-1.5.557.json.gz');
const rules = createDefaultRegistry;

/** The save's map after the load took 90 objects off it, with the items a plan is made for. */
function taken() {
  const parsed = parseSave(JSON.parse(gunzipSync(readFileSync(FILE)).toString('utf8')));
  const state = decodeSave(parsed);
  const report = clearUnderLandmarks(state, rules(), parsed.landmarksAsSaved).report!;
  return { state, report, items: report.objects };
}

/** A clock that moves `step` ms each time it is read, so a slice ends after a known number of steps. */
function clockMoving(step: number): void {
  let at = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => { at += step; return at; });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a plan whose first slice makes it', () => {
  it('[PLAN-39] is made before the call returns, with nothing left to wait for', () => {
    // The clock stands still, so the first slice never ends.
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const { state, items } = taken();
    const job = planJob(state, rules(), items);
    expect(planAside(job)).toBeNull();
    expect(job.made).toBe(true);
    expect(job.plan()).toEqual(planRelocation(state, rules(), items));
  });
});

describe('a plan too long for its first slice, where no worker answers', () => {
  beforeEach(() => { clockMoving(60); });

  it('[PLAN-39] is made in slices, and what the page was asked meanwhile runs before the plan is made', async () => {
    const { state, items } = taken();
    const job = planJob(state, rules(), items);
    const wait = planAside(job);
    expect(wait).not.toBeNull();
    expect(job.made).toBe(false);
    // A press arriving while the plan is made: a task of the page's own, queued behind nothing.
    let madeAtPress: boolean | null = null;
    setTimeout(() => { madeAtPress = job.made; }, 0);
    await wait;
    expect(madeAtPress).toBe(false);
    expect(job.made).toBe(true);
    expect(job.plan()).toEqual(planRelocation(state, rules(), items));
  });

  it('[PLAN-39] stops when it is cancelled, and the plan read afterwards is still the whole plan', async () => {
    const { state, items } = taken();
    const job = planJob(state, rules(), items);
    const controller = new AbortController();
    const wait = planAside(job, controller.signal)!;
    controller.abort();
    await expect(wait).rejects.toSatisfy(isAbortError);
    expect(job.made).toBe(false);
    expect(job.plan()).toEqual(planRelocation(state, rules(), items));
  });

  it('[PLAN-29] gives a report the same plan whether it is read at once or made aside first', async () => {
    const whole = taken().report.plan;
    const { report } = taken();
    const job = planJobOf(report)!;
    await planAside(job);
    expect(planJobOf(report)).toBeNull();
    expect(report.plan).toEqual(whole);
  });
});

describe('a plan too long for its first slice, made in the worker', () => {
  /** A worker that runs the plan's own worker module in this process, each message cloned as a
   *  real one is; `terminated` counts the workers ended. */
  const scope: { onmessage: ((e: { data: RelocationRequest }) => void) | null; postMessage: (reply: RelocationReply) => void } = {
    onmessage: null, postMessage: () => {},
  };
  let terminated = 0;
  let answers = true;
  let answered = 0;
  class InProcessWorker {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onmessageerror: ((e: unknown) => void) | null = null;
    private ended = false;
    postMessage(message: RelocationRequest): void {
      const data = structuredClone(message);
      setTimeout(() => {
        if (this.ended || !answers) return;
        scope.postMessage = (reply) => {
          if ('ok' in reply && reply.ok) answered++;
          this.onmessage?.({ data: structuredClone(reply) } as MessageEvent);
        };
        scope.onmessage?.({ data });
      }, 0);
    }
    terminate(): void { this.ended = true; terminated++; }
  }

  beforeEach(async () => {
    terminated = 0;
    answers = true;
    answered = 0;
    vi.stubGlobal('self', scope);
    vi.stubGlobal('Worker', InProcessWorker);
    await import('../../../tools/repair/relocation.worker');
    clockMoving(60);
  });

  it('[PLAN-29] is the plan made on the page, read from a map that crossed to the worker and back', async () => {
    const { state, items } = taken();
    const job = planJob(state, rules(), items);
    const wait = planAside(job);
    expect(wait).not.toBeNull();
    await wait;
    expect(job.made).toBe(true);
    expect(answered).toBe(1);
    expect(job.plan()).toEqual(planRelocation(state, rules(), items));
    expect(terminated).toBe(1);
  });

  it('[PLAN-39] ends its worker when it is cancelled', async () => {
    answers = false;
    const { state, items } = taken();
    const controller = new AbortController();
    const wait = planAside(planJob(state, rules(), items), controller.signal)!;
    controller.abort();
    await expect(wait).rejects.toSatisfy(isAbortError);
    expect(terminated).toBe(1);
  });
});

describe('a worker that falls silent', () => {
  class SilentWorker {
    onmessage = null; onerror = null; onmessageerror = null;
    static ended = 0;
    postMessage(): void {}
    terminate(): void { SilentWorker.ended++; }
  }

  it('[PLAN-39] is given up once it has been silent for the hang limit, and the plan is made in slices here', async () => {
    SilentWorker.ended = 0;
    vi.stubGlobal('Worker', SilentWorker);
    vi.useFakeTimers();
    try {
      clockMoving(60);
      const { state, items } = taken();
      const job = planJob(state, rules(), items);
      const wait = planAside(job)!;
      await vi.advanceTimersByTimeAsync(PLAN_QUIET_MS - 1);
      expect(job.made).toBe(false);
      expect(SilentWorker.ended).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(SilentWorker.ended).toBe(1);
      await vi.runAllTimersAsync();
      await wait;
      expect(job.made).toBe(true);
      expect(job.plan()).toEqual(planRelocation(state, rules(), items));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a plan landed without holding the page', () => {
  /** The save's map, cleared, with its plan and an executor to land it through. */
  function toLand() {
    const { state, report } = taken();
    return { state, plan: report.plan, ex: createExecutor(state, rules()) };
  }
  const positions = (state: ReturnType<typeof toLand>['state']) => [...state.objects.values()].map((o) => `${o.id}:${o.position.x},${o.position.y}`).sort();

  it('[PLAN-39] lands before the call returns where its first slice ends it', () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const { state, plan, ex } = toLand();
    const landing = relocationLanding(ex, state, plan);
    expect(landAside(landing)).toBeNull();
    expect(landing.result()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
  });

  it('[PLAN-39] lands in slices otherwise, what the page was asked meanwhile running before it has landed, and leaves the map landed at once', async () => {
    const whole = toLand();
    applyRelocation(whole.ex, whole.state, whole.plan);
    clockMoving(60);
    const { state, plan, ex } = toLand();
    const landing = relocationLanding(ex, state, plan);
    const wait = landAside(landing);
    expect(wait).not.toBeNull();
    let doneAtPress: boolean | null = null;
    setTimeout(() => { doneAtPress = landing.done; }, 0);
    await wait;
    expect(doneAtPress).toBe(false);
    expect(landing.result()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(positions(state)).toEqual(positions(whole.state));
    expect(ex.historyDepth()).toBe(1);
  });

  it('[PLAN-39] stops where it stands once its map is given up', async () => {
    clockMoving(60);
    const { state, plan, ex } = toLand();
    const landing = relocationLanding(ex, state, plan);
    const dropped = new AbortController();
    const wait = landAside(landing, dropped.signal)!;
    dropped.abort();
    await wait;
    expect(landing.done).toBe(false);
  });
});
