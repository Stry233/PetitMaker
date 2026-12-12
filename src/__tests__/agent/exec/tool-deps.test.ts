/**
 * The tool dependencies the runner gets per job over the live editor. All but the first three are
 * optional, so dropping one still type-checks; the expected set is pinned by name instead.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

import type { GridState } from '../../../core/model/types';
import { createDefaultRegistry } from '../../../rules';
import { useEditorStore } from '../../../state/store';
import { PROVIDER_IDS, type ProviderId } from '../../../agent/providers/defaults';
import { useAgentConnection } from '../../../agent/connection/connection-store';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { makeState } from '../../_support/map-state';
import { createExecutor } from '../../../state/executor';

/** Every provider id mapped to no model, the shape the connection store holds. */
function emptyModelMap(): Record<ProviderId, string> {
  return Object.fromEntries(PROVIDER_IDS.map((id) => [id, ''])) as Record<ProviderId, string>;
}

const depsFor = (vision: boolean) => makeToolDeps({ vision, session: agentSessionPort });

/** A live map in the store, the way the shell has one. */
function installMap(): GridState {
  const gs = makeState(20, 20) as GridState;
  const executor = createExecutor(gs, createDefaultRegistry());
  useEditorStore.setState({ gridState: gs, commandExecutor: executor, regions: { agent: { cells: [{ x: 3, y: 4 }], map: gs } } });
  return gs;
}

afterEach(() => {
  useEditorStore.setState({ gridState: null, commandExecutor: null, regions: {} });
});

describe('the tool dependencies built per job', () => {

  it("[ASST-11] bounds a job by the region painted for the assistant alone, never Generate's scope or a frame", () => {
    const gs = installMap();
    for (const owner of ['generator', 'blueprint'] as const) {
      useEditorStore.setState({ regions: { [owner]: { cells: [{ x: 3, y: 4 }], map: gs } } });
      expect(depsFor(false).getRegion(), owner).toEqual([]);
    }
  });

  it('tells the job once the map it launched on is no longer the live one', () => {
    installMap();
    const deps = depsFor(false);
    const left = vi.fn();
    deps.onMapLeft!(left);
    useEditorStore.getState().setRegion([], 'agent');
    expect(left).not.toHaveBeenCalled();
    useEditorStore.getState().loadMap(makeState(20, 20) as GridState, createDefaultRegistry());
    useEditorStore.getState().loadMap(makeState(20, 20) as GridState, createDefaultRegistry());
    expect(left).toHaveBeenCalledTimes(1);
  });

  /** The runner builds the set once at launch, so the captured pair is the one requests go out on. */
  it('files every edit of a job under the model that was armed when it launched', () => {
    installMap();
    useAgentConnection.setState({ provider: 'claude', model: { ...emptyModelMap(), claude: 'model-a' } });
    const deps = depsFor(false);

    // Another model is armed while the job is still running.
    useAgentConnection.setState({ model: { ...emptyModelMap(), claude: 'model-b' } });

    expect(deps.getProvenanceSource!('call-1')).toMatchObject({ provider: 'claude', model: 'model-a' });
    expect(depsFor(false).getProvenanceSource!('call-2'))
      .toMatchObject({ provider: 'claude', model: 'model-b' });
  });

  /** A repaint mid-run must not move the boundary the region lock enforces. */
  it('freezes the map and the painted region per job, so neither moves under a running one', () => {
    const first = installMap();
    const deps = depsFor(false);

    useEditorStore.getState().setRegion([{ x: 9, y: 9 }], 'agent');
    const second = installMap();

    expect(deps.getState()).toBe(first);
    expect(deps.getRegion()).toEqual([{ x: 3, y: 4 }]);
    const next = depsFor(false);
    expect(next.getState()).toBe(second);
    expect(next.getRegion()).toEqual([{ x: 3, y: 4 }]);
  });
});
