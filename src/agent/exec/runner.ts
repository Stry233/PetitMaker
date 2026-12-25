/**
 * The runner: live app state assembled into `LoopDeps` per job, and the one place `send`, `stop`
 * and `resume` reach the log. `makeToolDeps()` is called fresh at every launch, so a `GridState`
 * captured at mount time never reaches a later job.
 *
 * One job runs at a time. `composerRoute` turns a mid-job `send` into a steer once the phase shows
 * the job, and the `inflight` promise guards the gap between reading the phase and appending: a
 * `send` that would start a second `runJob` queues a steer instead. `active()` reads that promise,
 * so it always matches whether a job is running.
 */
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { append, type SessionLog } from '../core/log';
import type { Adapter } from '../core/adapter';
import { runJob, type LoopDeps, type ScreenedText } from '../core/loop/loop';
import { stopCause } from '../core/loop/calls';
import { hasJobCheckpoint, isJobActive, jobRegion, jobUndoFloor, refusedOrder, refusedOrderPictures } from '../core/loop/job/job-reads';
import { outsideOrder } from '../core/loop/request/nudges';
import { putAwayWhileBuilding } from './annotations-layer';
import { ordersRefused, type KeyStanding } from '../core/view/repair-policy';
import { derivePhase, deriveView } from '../core/view/project-view';
import { deriveHold } from '../core/phase/phase-fold';
import { createSkippableSleeper } from '../core/loop/stream/skippable-sleep';
import { requestReplySuggestion } from '../core/loop/request/reply-suggestion';
import { orderRegion } from '../core/order-region';
import { MAP_LEFT, ORDER_PICTURES_MAX, type JobOutcome, type JobStopCause, type OrderPicture, type Oversight } from '../core/types';
import { connectionStamp } from '../connection/connection-store';
import { queueSteer, returnSteers } from '../core/loop/input/steering';
import { buildAdapter } from '../providers/connect';
import type { ProviderId, ProviderRegion } from '../providers/defaults';
import { modelCapabilities } from '../providers/model-catalog';
import { lightestEffort, offeredThinking, thinkingChoiceKey } from '../providers/reasoning';
import { readsImages } from '../providers/vision-verdict';
import { redactSecrets } from '../../platform/remote/redact';
import { composerRoute, submitComposer } from '../core/loop/input/composer-routing';
import { buildSystemPrompt } from '../prompts';
import { buildMapContext, hostTools, type AgentToolDeps } from '../tools';
import type { ScriptSession } from '../tools/deps';
import { drawShortlist, type JobShortlist } from '../tools/reading/shortlist';
import { jobCells } from '../tools/cells';
import { scriptSession } from './executor';
import { jobLoopDeps } from './job-deps';
import { screenPictures, screenText } from './content-check';
import { callerName, createOutsideSeat, mapOpenElsewhere, seatTaken, type OutsideSeat } from './outside-seat';
import type { SessionPort } from './session-port';
import { createToolHost, type ToolHost } from './tool-host';

export interface RunnerConfig {
  providerId: ProviderId; apiKey: string; model: string; customBaseUrl?: string;
  /** Ignored by every provider that is not region-split. */
  region?: ProviderRegion;
  /** The armed key's stamp (`connection/connection-store.ts:AgentConnectionState.keyStamp`). */
  keyStamp?: number;
  /** The custom endpoint's answer stamp (`connection/connection-store.ts:AgentConnectionState.endpointAnswered`). */
  endpointAnswered?: number;
  oversight: Oversight;
  effort?: string;
  /** The editor's display language, as the system prompt's `{uiLanguage}` fallback: the language to
   *  open in when the user has not typed anything readable yet (a first message, bare coordinates).
   *  Absent reads as English, which is the prompt's own default. Read per job, like everything else
   *  here, so changing the editor's language reaches the next one. */
  uiLocale?: string;
  makeToolDeps: () => AgentToolDeps;
  /** The wiring of a job a caller outside the app works, which names that caller as the author of its edits and draws
   *  the map's pictures whatever the armed model reads; absent, `makeToolDeps` serves. */
  makeOutsideDeps?: (caller: string) => AgentToolDeps;
  registry: RuleDispatcher;
  /** The session the runner reads its log from and publishes live parts to. */
  session: SessionPort;
  /** How the armed connection stands as words arrive; a caller with none to report holds a pasted key. */
  keyStanding?: () => KeyStanding;
  /** Whether another tab has taken the live map over: this tab saves nothing it changes then, so no
   *  job starts or goes on, whoever asks. Absent, the map is always this page's. */
  mapTaken?: () => boolean;
}

const KEY_HELD: KeyStanding = { connected: true };


/**
 * Who sits at a job as it is launched: the armed connection's model, or a caller outside the app. The loop is told
 * the one thing that differs between them, whether a model is there to address (`LoopDeps.addressed`).
 */
interface Seat {
  adapter: Adapter;
  model: string;
  capabilities?: LoopDeps['capabilities'];
  thinking?: LoopDeps['thinking'];
  system: string;
  /** The provider connection the job is bound to, where the seat has one. */
  connection?: LiveConnection;
  failedOn?: LoopDeps['failedOn'];
  /** A caller outside the app, with the tools its host offers (`job-deps.ts:JobWiring.outside`). */
  outside?: { seat: OutsideSeat; tools: LoopDeps['tools'] };
  /** Hears the job end as done, the runner still holding it. */
  done?(log: SessionLog): void;
}

/** A caller outside the app, seated by `outside`: the host its calls go through, and its leaving. */
export interface OutsideCaller {
  host: ToolHost;
  /** The caller left: its job is stopped and no further call is taken. */
  leave(): void;
}

/**
 * The connection a running job is bound to, as its launch froze it. Every turn of a job reaches the
 * same host and model whatever the settings do meanwhile, since the Anthropic dialect must not feed
 * one model's signed thinking to another. Settings read this to mark the row the job is using.
 */
export interface LiveConnection {
  providerId: ProviderId;
  model: string;
  customBaseUrl?: string;
  region?: ProviderRegion;
}

/**
 * When the latest job ended on a question with no suggestion of its own, asks the model for a reply
 * the user may send, and files it while that job is still the latest settled one on the session's
 * log. Returns the request's cancel.
 */
function suggestReply(
  session: SessionPort,
  log: SessionLog,
  adapter: Adapter,
  connection: Parameters<typeof requestReplySuggestion>[1],
): () => void {
  const view = deriveView(log);
  const job = view.jobs[view.jobs.length - 1];
  const current = () => {
    if (!job || session.log() !== log || isJobActive(log)) return false;
    const jobs = deriveView(log).jobs;
    return jobs[jobs.length - 1]?.orderSeq === job.orderSeq;
  };
  if (!job?.question || !job.summary || view.suggestion || !current()) return () => {};
  const controller = new AbortController();
  const unwatch = session.watch(() => { if (!current()) controller.abort(); });
  void requestReplySuggestion(adapter, connection, { request: job.orderText, question: job.summary }, controller.signal)
    .then((result) => {
      if (result && !controller.signal.aborted && current()) {
        append(log, { kind: 'replySuggested', orderSeq: job.orderSeq, ...result });
      }
    }).finally(unwatch);
  return () => { controller.abort(); unwatch(); };
}

export function createRunner(cfg: RunnerConfig): {
  /** Takes typed text by the phase: an order, a note for the running job, a gate's answer, or a
   *  note that continues the held job. Nothing while the repair policy refuses words
   *  (`core/view/repair-policy.ts:ordersRefused`). */
  /** Files the user's words by the phase; `pictures`, the first `ORDER_PICTURES_MAX` of them, go with them only
   *  where they open an order. True where they opened one, which the pictures then went with; otherwise the
   *  pictures stay the caller's. */
  send(text: string, pictures?: readonly OrderPicture[]): boolean;
  /**
   * Stops the running job: it is cut at once and held where it stands, no request or edit follows,
   * and the edits made stay. `by` names a cause other than the user. Nothing where no job runs.
   */
  stop(by?: JobStopCause): void;
  /** Ends the held job: it cannot be continued after. Nothing where no job is held. */
  end(): void;
  /**
   * Continues the held job as the same job, with no note (`send` carries one): from a stop where
   * it stopped, from a spent turn allowance with a new one, from an error at the turn that failed.
   * Nothing where no job is held, while one runs, or while the policy refuses words. A held job
   * whose map is no longer the open one is settled instead (`mapChanged`).
   */
  resume(): void;
  /** Settles the held job where the open map is not the one it was ordered on: it goes on nowhere
   *  else. A running job watches its own map. */
  mapChanged(): void;
  active(): boolean;
  /** Resolves once no job is in flight: at once where none is, else when the running one has left
   *  its loop and its stop or end stands on the log. */
  settled(): Promise<void>;
  /** Ends a standing retry backoff early (the request cell's retry press); a no-op when none is
   *  pending. Never touches `withIdleTimeout`'s stream-idle bound or the summary idle bound: this
   *  is the retry ladder's own wait, and skipping it changes timing and nothing else. */
  retryNow(): void;
  /** The connection the job in flight is bound to, or undefined where none is running or a caller outside the app
   *  works it. */
  connection(): LiveConnection | undefined;
  /**
   * Seats a caller outside the app, by the name it gave itself. Its calls are a job of this runner, begun by a call
   * that finds the session at rest and refused in words while a job of the assistant's runs or is held, so one job
   * has the map at a time whoever works it. The user's typed words are not taken while such a job runs, and a stop
   * ends it: nobody is left to continue it.
   */
  outside(name: string): OutsideCaller;
} {
  let inflight: Promise<JobOutcome | 'paused'> | undefined;
  let abortController: AbortController | undefined;
  // Set beside `inflight` and cleared with it, so the two can never disagree about whether there is
  // a job whose connection this describes.
  let launched: LiveConnection | undefined;
  // The caller outside the app whose job is in flight, set and cleared with `inflight`.
  let seated: OutsideSeat | undefined;
  // What the job on `log` works from across its launches: the materials drawn at its order and what
  // its scripts keep. It lives in this page alone, so a job a reload held continues with neither.
  let memory: { log: SessionLog; shortlist?: JobShortlist; script: ScriptSession } | undefined;
  // One sleeper per runner: a retryNow() press has no view of job boundaries, and skip() resolves
  // only a sleep pending at that moment.
  const sleeper = createSkippableSleeper();
  let cancelReply = () => {};
  let unwatchHeld = () => {};
  const { session } = cfg;

  /** Hands the notes queued on `log` back to the user once no loop is there to read them, so none
   *  waits for another job. A log the session has replaced keeps its own. */
  function handBackNotes(log: SessionLog): void {
    if (session.log() === log) session.returnNotes(returnSteers(log));
  }

  /** Ends the job held on `log` because another map took its map's place. */
  function endOffMap(log: SessionLog): void {
    // The undo depth of another map says nothing of this job's edits, so the end records none.
    append(log, { kind: 'jobEnd', outcome: 'aborted', stoppedBy: MAP_LEFT });
  }

  /** Keeps watching the map of a job that rests held, since no loop is left to see another map
   *  take its place. */
  function watchHeld(log: SessionLog, toolDeps: AgentToolDeps): void {
    if (session.log() !== log || !deriveHold(log)) return;
    unwatchHeld = toolDeps.onMapLeft?.(() => {
      if (!inflight && session.log() === log && deriveHold(log)) endOffMap(log);
    }) ?? (() => {});
  }

  /** Whether this page still holds what the job on `log` works from. */
  function remembers(log: SessionLog): boolean {
    return memory?.log === log;
  }

  /** The armed connection's model at the seat, as this launch finds the connection. */
  function modelSeat(): Seat {
    const adapter = buildAdapter(cfg);
    const capabilities = modelCapabilities(cfg.providerId, cfg.model, cfg.customBaseUrl);
    const thinking = offeredThinking(cfg.providerId, cfg.model, cfg.customBaseUrl).find((choice) => thinkingChoiceKey(choice) === cfg.effort);
    const replyEffort = lightestEffort(capabilities);
    const replyConnection = { model: cfg.model, capabilities, thinking: replyEffort ? { effort: replyEffort } : undefined };
    const promptOpts = cfg.uiLocale !== undefined ? { uiLocale: cfg.uiLocale } : {};
    return {
      adapter, model: cfg.model, capabilities, thinking,
      system: buildSystemPrompt(cfg.registry, promptOpts),
      connection: {
        providerId: cfg.providerId,
        model: cfg.model,
        ...(cfg.customBaseUrl !== undefined ? { customBaseUrl: cfg.customBaseUrl } : {}),
        ...(cfg.region !== undefined ? { region: cfg.region } : {}),
      },
      failedOn: connectionStamp(cfg),
      done: (log) => { cancelReply = suggestReply(session, log, adapter, replyConnection); },
    };
  }

  /** The job's memory begun at its order: the materials drawn once for the ground it covers, and its script session. */
  function drawMemory(log: SessionLog, toolDeps: AgentToolDeps): void {
    memory = { log, shortlist: drawShortlist(Math.random, jobCells(toolDeps.getState(), toolDeps.getRegion())), script: scriptSession('lead') };
    toolDeps.shortlist = memory.shortlist;
  }

  function launch(toolDeps: AgentToolDeps, seat: Seat = modelSeat()): void {
    cancelReply();
    unwatchHeld();
    unwatchHeld = () => {};
    const log = session.log();
    // Every launch of a job works in the region its order records, whatever the page holds since.
    const own = jobRegion(log);
    if (own) toolDeps.getRegion = () => own;
    // A continuation that found nothing kept starts the job's memory again, without a draw.
    const kept = memory?.log === log ? memory : memory = { log, script: scriptSession('lead') };
    if (kept.shortlist) toolDeps.shortlist = kept.shortlist;
    // No script outlives the launch it ran in.
    kept.script.running = false;
    const controller = new AbortController();
    abortController = controller;
    // A job owns the log it launched with. Replacing that log aborts the job before it can edit the
    // map behind a fresh session; completion stays on the old log and new-log steers wait there.
    const unwatchLog = session.watch(() => {
      if (session.log() !== log) controller.abort();
    });
    // A job owns the map it launched on too: another map taking its place stops it, as Stop does.
    const unwatchMap = toolDeps.onMapLeft?.(() => controller.abort(MAP_LEFT)) ?? (() => {});
    // The annotations go away once the job has an edit of its own on the map's history.
    const layer = toolDeps.annotationsLayer;
    const unwatchBuilt = layer
      ? putAwayWhileBuilding(log, layer, () => hasJobCheckpoint(log) && toolDeps.getExecutor().historyDepth() > jobUndoFloor(log))
      : () => {};
    launched = seat.connection;
    seated = seat.outside?.seat;
    // `runner-host.ts` mutates this config in place, so a changed oversight tier applies to the next
    // write of the running job.
    /** Whether the check refused this launch for a picture, not for the order's words. */
    let picturesRefused = false;
    const loopDeps: LoopDeps = Object.assign(jobLoopDeps({
      toolDeps, adapter: seat.adapter, model: seat.model, capabilities: seat.capabilities, thinking: seat.thinking, system: seat.system,
      oversight: () => cfg.oversight, signal: controller.signal, log, script: kept.script,
      ...(seat.outside ? { outside: { tools: seat.outside.tools } } : {}),
      // Decided per launch, as raw replay is: a job continued on another model follows that model.
      ...(seat.outside || readsImages(cfg.providerId, cfg.customBaseUrl, seat.model) ? {} : { readsPictures: false as const }),
      onChildProgress: (callId, p) => {
        if (session.log() === log) session.setChildLive(callId, p);
      },
    }), {
      // The user's words meet the export content check before any provider does. A caller outside the app has none in
      // its job: its order is the app's own sentence and what is typed meanwhile goes back to the field.
      ...(seat.outside ? {} : {
        screen: (text: string, kind: ScreenedText) => screenText(text, cfg.uiLocale, kind),
        screenPictures: async (images: readonly string[]) => {
          const refusal = await screenPictures(images, cfg.uiLocale, controller.signal);
          if (refusal !== null) picturesRefused = true;
          return refusal;
        },
      }),
      sleep: sleeper.sleep,
      ...(seat.failedOn ? { failedOn: seat.failedOn } : {}),
      // The turn as it arrives. Everything the panel shows while a turn is in flight comes through
      // here: the loop appends nothing until the turn closes, so without this the phase never
      // leaves `thinking`, the assistant's sentence appears only once it is finished, and a tool
      // call shows no row until its result lands. The loop nulls it at every exit of its own.
      onLive: (parts: Parameters<NonNullable<LoopDeps['onLive']>>[0]) => {
        if (session.log() === log) session.setLive(parts);
      },
    });
    inflight = runJob(log, loopDeps)
      .then((outcome) => {
        if (outcome === 'done') seat.done?.(log);
        // A refused order goes back to the field to be revised; a caller outside the app keeps its own words.
        const refused = seat.outside ? undefined : refusedOrder(log);
        if (refused !== undefined && session.log() === log) {
          session.returnNotes([refused]);
          // Pictures go back with words the check refused; where a picture was what it refused, another is to be chosen.
          if (!picturesRefused) session.returnPictures?.(refusedOrderPictures(log));
        }
        return outcome;
      })
      .catch((err): JobOutcome => {
        // Convert an unexpected rejection into a terminal incident so the job always settles.
        const message = err instanceof Error ? err.message : String(err);
        append(log, { kind: 'incident', error: { cls: 'unknown', detail: redactSecrets(message) } });
        return 'incident';
      })
      .finally(() => {
        inflight = undefined;
        launched = undefined;
        seated = undefined;
        if (abortController === controller) abortController = undefined;
        unwatchLog();
        unwatchMap();
        unwatchBuilt();
        // Nobody is left to continue a caller's job from outside: what a stop or a fault would hold ends there.
        const hold = seat.outside ? deriveHold(log) : undefined;
        if (hold) append(log, { kind: 'jobEnd', outcome: 'aborted', undoIndex: toolDeps.getExecutor().historyDepth(), ...(hold.by ? { stoppedBy: hold.by } : {}) });
        watchHeld(log, toolDeps);
        handBackNotes(log);
        // The loop clears the live parts on every path it takes itself; this covers the one it
        // does not, the stray throw caught above, which would otherwise leave a half-streamed turn
        // standing in the panel for the rest of the session.
        if (session.log() === log) { session.setLive(null); session.setChildLive(null, null); }
        // Last, since a call that arrived as the job closed begins the caller's next one.
        const { signal } = controller;
        seat.outside?.seat.settled(signal.aborted ? stopCause(signal) ?? 'stop' : undefined);
      });
  }

  /** Settles the job held on `log` where the open map is not the one its order names, and says
   *  whether it did. This is all a session read from storage can tell; a job this page ran is
   *  watched by `watchHeld`. */
  function settleOffMap(log: SessionLog): boolean {
    const view = deriveView(log);
    const held = view.held ? view.current ?? view.jobs[view.jobs.length - 1] : undefined;
    if (!held) return false;
    const open = cfg.makeToolDeps().getState().template.id || undefined;
    // A job whose order names no map cannot be told from this one.
    if (held.mapId === undefined || held.mapId === open) return false;
    endOffMap(log);
    return true;
  }

  /** Whether the policy refuses typed words on `log` now. */
  function refuses(log: SessionLog): boolean {
    return ordersRefused(deriveView(log), cfg.keyStanding?.() ?? KEY_HELD);
  }

  /** Routes `trimmed` by the phase: an order, a steer, a gate's answer or a note that continues the held job.
   *  `pictures` go with an order alone, and the answer is whether the words opened one. */
  function file(trimmed: string, pictures?: readonly OrderPicture[]): boolean {
    const log = session.log();
    const phase = derivePhase(log);
    const route = composerRoute(phase);

    // No model reads the user's words in a job a caller outside the app works: what is typed meanwhile goes back to
    // the field, and a question there is answered by its own controls.
    if (inflight && seated) { session.returnNotes([trimmed]); return false; }

    if (inflight && (route === 'order' || route === 'resume-note')) {
      queueSteer(log, trimmed); // reentry: a live job already owns this log
      return false;
    }

    if (route === 'order') {
      const toolDeps = cfg.makeToolDeps();
      // Drawn once when the order is filed: the order reads it and the job's scripts and helpers build from the same draw.
      drawMemory(log, toolDeps);
      const mapContext = buildMapContext(toolDeps.getState(), toolDeps.getRegion(), toolDeps);
      const region = orderRegion(toolDeps.getRegion());
      // The map the order is filed against, stamped at submission for the panel's rollback guard.
      const mapId = toolDeps.getState().template.id;
      const result = submitComposer(log, phase, trimmed, {
        mapContext, ...(region ? { region } : {}), ...(mapId ? { mapId } : {}),
        ...(pictures?.length ? { pictures: pictures.slice(0, ORDER_PICTURES_MAX) } : {}),
      });
      if (result.startsJob) launch(toolDeps);
      return result.startsJob;
    }

    // Words typed to a job another map has replaced start an order on the open map.
    if (route === 'resume-note' && settleOffMap(log)) return file(trimmed, pictures);

    const result = submitComposer(log, phase, trimmed, remembers(log) ? undefined : { memoryLost: true });
    if (result.route === 'resume-note') launch(cfg.makeToolDeps());
    // A phase that reads as working with no loop behind it has nothing to read a note.
    else if (!inflight) handBackNotes(log);
    return false;
  }

  const runner: ReturnType<typeof createRunner> = {
    send(text: string, pictures?: readonly OrderPicture[]): boolean {
      const trimmed = text.trim();
      if (trimmed === '' || refuses(session.log())) return false;
      // Words typed while another tab has the map go back to the field: a job here would change a map nothing saves.
      if (!inflight && cfg.mapTaken?.()) { session.returnNotes([trimmed]); return false; }
      return file(trimmed, pictures);
    },
    stop(by?: JobStopCause): void {
      cancelReply();
      // A job bound to no connection loses nothing with a key.
      if (inflight && by === 'key-removed' && !launched) return;
      // The session hears the stop as it is ordered: its loop records it only once it has left.
      if (inflight) { session.stopOrdered?.(by); abortController?.abort(by); return; }
      // An order no loop took up is held like any other stop, written here.
      const log = session.log();
      if (isJobActive(log)) append(log, { kind: 'paused', ...(by ? { by } : {}) });
    },
    end(): void {
      if (inflight) return;
      const log = session.log();
      const hold = deriveHold(log);
      if (!hold || settleOffMap(log)) return;
      cancelReply();
      unwatchHeld();
      unwatchHeld = () => {};
      append(log, {
        kind: 'jobEnd', outcome: 'aborted',
        undoIndex: cfg.makeToolDeps().getExecutor().historyDepth(),
        // A job a reload or a removed key stopped keeps that cause on its record.
        ...(hold.by ? { stoppedBy: hold.by } : {}),
      });
    },
    resume(): void {
      if (inflight) return;
      const log = session.log();
      if (!deriveHold(log) || refuses(log) || cfg.mapTaken?.() || settleOffMap(log)) return;
      append(log, { kind: 'resumed', ...(remembers(log) ? {} : { memoryLost: true as const }) });
      launch(cfg.makeToolDeps());
    },
    mapChanged(): void {
      if (!inflight) settleOffMap(session.log());
    },
    active(): boolean {
      return inflight !== undefined;
    },
    settled(): Promise<void> {
      return inflight ? inflight.then(() => undefined, () => undefined) : Promise.resolve();
    },
    retryNow(): void {
      sleeper.skip();
    },
    connection(): LiveConnection | undefined {
      return inflight === undefined ? undefined : launched;
    },
    outside(name: string): OutsideCaller {
      const caller = callerName(name);
      const wiring = (): AgentToolDeps => (cfg.makeOutsideDeps ?? cfg.makeToolDeps)(caller);
      const seat = createOutsideSeat({
        open(): string | undefined {
          if (cfg.mapTaken?.()) return mapOpenElsewhere();
          if (inflight) return seated === seat ? undefined : seatTaken();
          const log = session.log();
          // Only where typed words would be an order: a held job is the user's to continue or end first.
          if (composerRoute(derivePhase(log)) !== 'order') return seatTaken();
          const toolDeps = wiring();
          drawMemory(log, toolDeps);
          const region = orderRegion(toolDeps.getRegion());
          const mapId = toolDeps.getState().template.id;
          append(log, { kind: 'order', text: outsideOrder(), mapContext: '', outside: caller, ...(region ? { region } : {}), ...(mapId ? { mapId } : {}) });
          const tools = hostTools(toolDeps).map(({ name: tool, description, parameters }) => ({ name: tool, description, parameters }));
          launch(toolDeps, { adapter: seat.adapter, model: caller, system: '', outside: { seat, tools } });
          return undefined;
        },
        stop: () => { if (seated === seat) runner.stop(); },
      });
      // Built at each use over the map that is live then, as a job's wiring is at each launch.
      const host = (): ToolHost => createToolHost({
        deps: wiring(), rules: cfg.registry,
        execute: async (call, signal) => {
          const answer = await seat.call(call.name, call.input, signal);
          return { content: answer.content, isError: answer.isError, ...(answer.image !== undefined ? { image: { dataUrl: answer.image } } : {}) };
        },
      });
      return {
        host: {
          tools: () => host().tools(),
          call: (tool, input, signal) => host().call(tool, input, signal),
          resources: () => host().resources(),
          read: (uri) => host().read(uri),
        },
        leave: () => seat.leave(),
      };
    },
  };
  return runner;
}
