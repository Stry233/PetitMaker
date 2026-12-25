/**
 * What the runner host hands the runner. The config is mutated in place, because the runner holds the
 * running job's abort handle and may not be rebuilt. That makes forgetting a job of its own:
 * `runnerSettings` omits `customBaseUrl` and `region` when they do not apply, so a merge that copies
 * only present keys leaves the last answer standing: a Zhipu key resolved against the CN host keeps
 * `region: 1` after a globally-keyed provider is armed, and the next job goes to a host that never
 * issued the key.
 */
import { describe, it, expect, vi } from 'vitest';

import { createDefaultRegistry } from '../../../rules';
import type { ArmedConnection } from '../../../agent/connection/connection-store';
import { useAgentConnection } from '../../../agent/connection/connection-store';
import { baseUrlFor } from '../../../agent/providers/defaults';
import { createRunner, type RunnerConfig } from '../../../agent/exec/runner';
import { createRunnerHost } from '../../../agent/exec/runner-host';
import { useEditorStore } from '../../../state/store';
import { saveBeforeLettingGo } from '../../../editor/live/leave-map';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, TAKE_OVER_WAIT_MS } from '../../../io/storage/maps/tab-map';
import { makeState } from '../../_support/map-state';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { takeMap, tabWorld } from '../../_support/tab-world';

const executor = { getRegistry: () => createDefaultRegistry() };

/** A host whose runner is built through a spy, so the config it keeps current can be read. */
function hosted(armed: ArmedConnection) {
  let cfg: RunnerConfig | null = null;
  const host = createRunnerHost((c) => { cfg = c; return createRunner(c); });
  const inputs = (a: ArmedConnection, uiLocale = 'en') => ({ armed: a, model: a.model, connected: false, executor, uiLocale });
  const runner = host.runner(inputs(armed));
  return { host, runner, cfg: () => cfg!, arm: (a: ArmedConnection, uiLocale?: string) => host.sync(inputs(a, uiLocale)) };
}

describe('the runner config the panel keeps current', () => {
  it('forgets a region that no longer applies, so a global key is never sent to the CN host', () => {
    // A Zhipu key resolved against the CN host: region 1 is what routes the adapter there.
    const h = hosted({ providerId: 'zhipu', apiKey: 'cn-key', model: 'glm-4', oversight: 'checkpoint', region: 1 });
    expect(baseUrlFor(h.cfg().providerId, h.cfg())).toBe(baseUrlFor('zhipu', { region: 1 }));

    // The user arms Qwen with a globally-issued key: `runnerSettings` reports no region at all.
    h.arm({ providerId: 'qwen', apiKey: 'global-key', model: 'qwen-max', oversight: 'checkpoint' });
    expect(h.cfg().region).toBeUndefined();
    expect(baseUrlFor(h.cfg().providerId, h.cfg())).toBe(baseUrlFor('qwen', {}));
    expect(baseUrlFor(h.cfg().providerId, h.cfg())).not.toBe(baseUrlFor('qwen', { region: 1 }));
  });

  it('forgets a custom endpoint the user has cleared', () => {
    const h = hosted({ providerId: 'custom', apiKey: 'k', model: 'local', oversight: 'yolo', customBaseUrl: 'https://gateway.example/v1' });
    expect(h.cfg().customBaseUrl).toBe('https://gateway.example/v1');

    h.arm({ providerId: 'custom', apiKey: 'k', model: 'local', oversight: 'yolo' });
    expect(h.cfg().customBaseUrl).toBeUndefined();
    expect(baseUrlFor(h.cfg().providerId, h.cfg())).toBeUndefined();
  });
});

describe('the runner host', () => {
  const armed: ArmedConnection = { providerId: 'claude', apiKey: 'a', model: 'opus', oversight: 'strict' };

  it('[ASST-05] lets revoking the armed key stop the runner it built, naming the removed key as the cause, until detached', () => {
    const { host, runner } = hosted(armed);
    const stop = vi.spyOn(runner!, 'stop');
    const detach = host.attach();
    useAgentConnection.getState().connectKey('claude', 'sk-ant-test');
    useAgentConnection.getState().forgetKey('claude');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenLastCalledWith('key-removed');
    detach();
    useAgentConnection.getState().connectKey('claude', 'sk-ant-test');
    useAgentConnection.getState().forgetKey('claude');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('[ASST-125] stops the runner as another tab takes the map, before the tab lets it go, and holds the map taken while that tab has it', async () => {
    const backend = memoryMapBackend();
    const world = tabWorld();
    const state = workingMap('Harbour');
    const { id } = await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
    __setLiveMaps(createMapLibrary(backend), world.open().ports);
    const offLetGo = saveBeforeLettingGo();
    const other = createTabMap(createMapLibrary(backend), world.open().ports);
    try {
      await liveTabMap().bind(id);
      const { host, runner, cfg } = hosted(armed);
      const stops: string[] = [];
      vi.spyOn(runner!, 'stop').mockImplementation((by) => { stops.push(`${by} while ${liveTabMap().state().status}`); });
      const detach = host.attach();
      expect(cfg().mapTaken?.()).toBe(false);
      await takeMap(other, id);
      expect(stops[0], 'the job stops while the tab still saves').toBe('map-taken while own');
      expect(liveTabMap().state().status).toBe('paused');
      expect(cfg().mapTaken?.()).toBe(true);
      detach();
    } finally {
      other.dispose();
      offLetGo();
      __setLiveMaps();
    }
  });

  it('[ASST-125] stops the runner in a tab that finds itself paused with no word from the tab that took its map', async () => {
    const backend = memoryMapBackend();
    const world = tabWorld();
    const state = workingMap('Harbour');
    const { id } = await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
    const mine = world.open();
    __setLiveMaps(createMapLibrary(backend), mine.ports);
    const other = createTabMap(createMapLibrary(backend), world.open().ports);
    vi.useFakeTimers();
    try {
      await liveTabMap().bind(id);
      const { host, runner } = hosted(armed);
      const stop = vi.spyOn(runner!, 'stop').mockImplementation(() => {});
      const detach = host.attach();
      // A frozen tab hears nothing: its lock is taken once the wait runs out.
      mine.freeze();
      const taking = takeMap(other, id);
      await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
      await taking;
      expect(stop).not.toHaveBeenCalled();
      mine.thaw();
      await vi.advanceTimersByTimeAsync(0);
      expect(liveTabMap().state().status).toBe('paused');
      expect(stop).toHaveBeenLastCalledWith('map-taken');
      detach();
    } finally {
      vi.useRealTimers();
      other.dispose();
      __setLiveMaps();
    }
  });

  it('[ASST-26] tells the runner when another map opens, so a held job is settled without waiting for a press, until detached', () => {
    const { host, runner } = hosted(armed);
    const mapChanged = vi.spyOn(runner!, 'mapChanged').mockImplementation(() => {});
    const detach = host.attach();
    useEditorStore.setState({ gridState: makeState(8, 8) });
    expect(mapChanged).toHaveBeenCalledTimes(1);
    useEditorStore.setState({ locale: useEditorStore.getState().locale });
    expect(mapChanged, 'a change that opens no map tells nothing').toHaveBeenCalledTimes(1);
    detach();
    useEditorStore.setState({ gridState: makeState(8, 8) });
    expect(mapChanged).toHaveBeenCalledTimes(1);
    useEditorStore.setState({ gridState: null });
  });
});
