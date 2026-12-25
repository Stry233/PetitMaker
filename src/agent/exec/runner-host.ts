/*
 * The panel's one runner and what keeps it current. The config object is built once and refreshed in
 * place, so a job or gate in flight reads the current connection without the runner being rebuilt;
 * provider, key, endpoint, model, region, locale and map dependencies are sampled at job launch, and
 * oversight stays live for each gate. The host also warms what the connection will need: the model
 * catalog, the provider's SDK adapter and the vision probe.
 */
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { connectionStamp, isConnected, runnerSettings, setLiveJobStop, useAgentConnection, type ArmedConnection } from '../connection/connection-store';
import type { KeyStanding } from '../core/view/repair-policy';
import { preloadAdapter } from '../providers/connect';
import { PROVIDER_SIGN_INS } from '../providers/sign-in';
import { catalogVersion, ensureModelCatalog, subscribeCatalog } from '../providers/model-catalog';
import {
  ensureVisionVerdict, readsImages, subscribeVisionVerdicts, visionKey, visionVerdictsVersion,
} from '../providers/vision-verdict';
import { setToolFacts } from '../session/session-store';
import type { AgentToolDeps } from '../tools/deps';
import { TOOL_FACTS } from '../tools';
import { useEditorStore } from '../../state/store';
import { whenMapTaken } from '../../editor/live/leave-map';
import { liveTabMap, subscribeTabMap } from '../../editor/live/tab-map';
import { MAP_TAKEN } from '../core/types';
import { watchHeldRegion } from './held-region';
import { lendSeat } from './live-link';
import { createRunner, type RunnerConfig } from './runner';
import { agentSessionPort } from './session-port';
import { makeToolDeps } from './tool-deps';

// The session projection and the hosted character read the tool facts once the panel's chunk loads.
setToolFacts(TOOL_FACTS);

export type PanelRunner = ReturnType<typeof createRunner>;

/** The live pieces the panel supplies alongside the armed connection. */
interface Live {
  registry: RuleDispatcher;
  makeToolDeps: () => AgentToolDeps;
  makeOutsideDeps: (caller: string) => AgentToolDeps;
  /** The editor's display language, the system prompt's `{uiLanguage}` fallback: which language to
   *  open in when the user has not typed anything readable yet. */
  uiLocale: string;
}

/** Overwrites optional fields as well, so cleared endpoint and region values cannot survive. */
function refreshRunnerConfig(cfg: RunnerConfig, armed: ArmedConnection, live: Live): void {
  cfg.providerId = armed.providerId;
  cfg.apiKey = armed.apiKey;
  cfg.model = armed.model;
  cfg.effort = armed.effort;
  cfg.oversight = armed.oversight;
  cfg.customBaseUrl = armed.customBaseUrl;
  cfg.region = armed.region;
  cfg.keyStamp = armed.keyStamp;
  cfg.endpointAnswered = armed.endpointAnswered;
  cfg.registry = live.registry;
  cfg.makeToolDeps = live.makeToolDeps;
  cfg.makeOutsideDeps = live.makeOutsideDeps;
  cfg.uiLocale = live.uiLocale;
}

/** How the armed connection stands: whether a key is held, when it came from the provider's
 *  sign-in, and the connection as an incident would record it. */
function keyStanding(): KeyStanding {
  const state = useAgentConnection.getState();
  const at = PROVIDER_SIGN_INS[state.provider] ? state.signedIn[state.provider] : undefined;
  return { connected: isConnected(state), armed: connectionStamp(runnerSettings(state)), ...(at !== undefined ? { signedInAt: at } : {}) };
}

/** How long a tab that lets its map go waits for a stopped job's loop to leave, in ms: well inside
 *  the wait the taking tab gives it (`io/storage/maps/tab-map.ts:TAKE_OVER_WAIT_MS`). */
const TAKEN_STOP_WAIT_MS = 500;

/** Whether another tab has taken the live map over, so that this tab saves nothing it changes. */
function mapTaken(): boolean {
  return liveTabMap().state().status === 'paused';
}

/** The config object the runner is built with, assembled through the same fold that keeps it
 *  current, so a field can never be seeded one way and refreshed another. The runner reads the
 *  page's session through its port. */
function newRunnerConfig(armed: ArmedConnection, live: Live): RunnerConfig {
  const cfg = {
    ...armed, registry: live.registry, makeToolDeps: live.makeToolDeps, makeOutsideDeps: live.makeOutsideDeps, session: agentSessionPort,
    keyStanding, mapTaken,
  };
  refreshRunnerConfig(cfg, armed, live);
  return cfg;
}

/** What the host is told each time the panel renders. `model` is the model the panel shows, which
 *  the vision probe asks about. */
interface RunnerHostInputs {
  armed: ArmedConnection;
  model: string;
  connected: boolean;
  /** The live editor's command executor, absent until the editor mounts. */
  executor: { getRegistry(): RuleDispatcher } | null | undefined;
  uiLocale: string;
}

interface RunnerHost {
  /** The runner, built on the first call that has a rule registry; null before. */
  runner(inputs: RunnerHostInputs): PanelRunner | null;
  /** Refreshes the config in place and starts the warm-ups a changed connection owes. */
  sync(inputs: RunnerHostInputs): void;
  /** Lets key revocation stop live work, held, before the credential clears, stops it too as
   *  another tab takes the map over, settles a held job when another map opens, puts a stored held job's region back on the page and lends the live
   *  connection the runner to seat its agent at; returns the detach. */
  attach(): () => void;
  /** Fires when a capability answer (catalog or vision probe) may change what the runner reads. */
  subscribe(listener: () => void): () => void;
  /** Changes whenever `subscribe` fires. */
  version(): string;
}

/** A caller outside the app is sent the map's pictures whatever the armed model reads: its own host decides what its model takes. */
const outsideDeps = (caller: string): AgentToolDeps => makeToolDeps({ vision: true, session: agentSessionPort, outside: caller });

/** Whether the model the panel shows is sent pictures, so that the field offers one with an order. */
export function modelReadsPictures(armed: Pick<ArmedConnection, 'providerId' | 'customBaseUrl'>, model: string): boolean {
  return readsImages(armed.providerId, armed.customBaseUrl, model);
}

/** `build` makes the runner from the config the host keeps current. */
export function createRunnerHost(build: (cfg: RunnerConfig) => PanelRunner = createRunner): RunnerHost {
  let cfg: RunnerConfig | null = null;
  let built: PanelRunner | null = null;
  /** The tool-deps factory, rebuilt only when vision support changes. */
  let deps: { vision: boolean; make: () => AgentToolDeps } | null = null;
  /** The last connection each warm-up ran for, so a re-render with nothing new starts nothing. */
  const warmed = { catalog: '', adapter: '', vision: '' };

  function live(inputs: RunnerHostInputs, registry: RuleDispatcher): Live {
    const { armed, model } = inputs;
    const vision = readsImages(armed.providerId, armed.customBaseUrl, model);
    if (deps?.vision !== vision) deps = { vision, make: () => makeToolDeps({ vision, session: agentSessionPort }) };
    return { registry, makeToolDeps: deps.make, makeOutsideDeps: outsideDeps, uiLocale: inputs.uiLocale };
  }

  function runner(inputs: RunnerHostInputs): PanelRunner | null {
    const registry = inputs.executor?.getRegistry();
    if (cfg === null && registry) cfg = newRunnerConfig(inputs.armed, live(inputs, registry));
    // A single runner preserves the current abort controller and in-flight promise.
    if (!built && cfg) built = build(cfg);
    return built;
  }

  function warm({ armed, model, connected }: RunnerHostInputs): void {
    const once = (slot: keyof typeof warmed, key: string, run: () => void) => {
      const tagged = `${connected}|${key}`;
      if (warmed[slot] === tagged) return;
      warmed[slot] = tagged;
      if (connected) run();
    };
    once('catalog', `${armed.providerId}|${model}`, () => { void ensureModelCatalog(); });
    // The SDK adapter loads on first use; fetching it while the panel opens keeps it off the first order.
    once('adapter', armed.providerId, () => preloadAdapter(armed.providerId));
    // Where the model id is no authority, one probe settles whether the model reads pictures. The
    // probe key carries provider, address and model without holding the credential.
    once('vision', visionKey(armed.providerId, armed.customBaseUrl, model), () => ensureVisionVerdict({ ...armed, model }));
  }

  return {
    runner,
    sync(inputs) {
      warm(inputs);
      const registry = inputs.executor?.getRegistry();
      if (cfg && registry) refreshRunnerConfig(cfg, inputs.armed, live(inputs, registry));
    },
    attach() {
      const stopping = built;
      setLiveJobStop(() => stopping?.stop('key-removed'));
      // A held job has no loop to watch its map, so the host tells the runner when another opens.
      const offMap = useEditorStore.subscribe((now, before) => {
        if (now.gridState !== before.gridState && now.gridState) stopping?.mapChanged();
      });
      // Another tab taking the map over stops the job before the tab lets the map go, and the stop is
      // stored with the map however long the loop takes to leave; a tab whose lock was taken without a
      // word stops it as it finds itself paused.
      const offTaken = whenMapTaken(async () => {
        stopping?.stop(MAP_TAKEN);
        // The stop is stored from the moment it is ordered; the wait only lets a loop that leaves at
        // once close its own record first, and never keeps the tab that asked for the map waiting.
        await Promise.race([stopping?.settled(), new Promise((resolve) => { setTimeout(resolve, TAKEN_STOP_WAIT_MS); })]);
      });
      const offPaused = subscribeTabMap(() => { if (mapTaken()) stopping?.stop(MAP_TAKEN); });
      // After the map watch, so a job held on another map is settled before its region is read.
      const offRegion = watchHeldRegion();
      // The live connection seats its agent at this runner, the page's one, for as long as the panel holds it.
      lendSeat(stopping ? (name) => stopping.outside(name) : null);
      return () => { setLiveJobStop(undefined); offMap(); offTaken(); offPaused(); offRegion(); lendSeat(null); };
    },
    subscribe(listener) {
      const offCatalog = subscribeCatalog(listener);
      const offVision = subscribeVisionVerdicts(listener);
      return () => { offCatalog(); offVision(); };
    },
    version: () => `${catalogVersion()}|${visionVerdictsVersion()}`,
  };
}
