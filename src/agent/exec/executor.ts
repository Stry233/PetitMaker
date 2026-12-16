/** Adapts editor tool schemas and results to the agent loop's `ToolExecutor` contract.
 * `delegate_task` runs a helper at depth one, inside the bounds of its brief; child executors omit
 * delegation from their allowed tools. */
import { oneLine } from '../../core/base/text';
import type { ToolExecutor, ExecutedResult, LoopDeps } from '../core/loop/loop';
import { runJob } from '../core/loop/loop';
import { append, createLog, subscribe } from '../core/log';
import { helperOversight } from '../core/loop/input/gates';
import { restApproved } from '../core/loop/job/job-reads';
import { rawIsAllFrom } from '../core/loop/request/project-messages';
import { MAX_TURNS_DEFAULT, SUBAGENT_MAX_TURNS } from '../core/loop/job/governor';
import { loopNoteResult } from '../core/tool-result';
import { PROTOCOL } from '../core/protocol';
import { refusesAccount } from '../core/errors';
import {
  districtOrder, forkMayNot, forkOrder, helperBoundsEmpty, helperBoundsLarge, helperBriefBlank,
  helperOrder, helperResult, stoppedBeforeRun, unknownTool, type HelperBounds,
} from '../core/loop/request/nudges';
import type { HelperIdentity, Part } from '../core/types';
import {
  TOOL_FACTS, boundsReading, buildMapContext, checkToolArgs, executeToolCall,
  forkedSession, roleToolNames, toolFacts, wireSchemas, type AgentToolDeps,
} from '../tools';
import { resolveCells } from '../tools/cells';
import type { ScriptSession } from '../tools/deps';
import { describeToolQuestion } from '../tools/describe';
import { TOOL_LIMITS } from '../tools/defaults';
import { districtSystemPrompt, helperSystemPrompt } from '../prompts/index';
import { argError } from '../tools/feedback';
import { historyChange } from '../tools/stroke';
import { regionBounds } from '../../core/grid/rect';
import { drawPlanting, plantingContext } from '../tools/reading/shortlist';
import { translate } from '../../i18n/context';
import {
  bridgeChildGates, briefList, briefName, childDetail, childFault, childFinalText, createTeam, helperRegion, helperStatus, inheritedBy, regionCensus,
  type BriefArgs, type DelegateOpts, type Team,
} from './hand-over';

const { placeCells: PLACE_CELLS_MAX, placeSide: PLACE_SIDE_MAX, districtSide: DISTRICT_SIDE_MAX } = TOOL_LIMITS;

/**
 * Runs one brief as a child job on a log of its own, on the parent's map and executor (so provenance and
 * approvals ride along) with its own turn budget and region. A brief for one place runs a helper: forked from the
 * lead's conversation where that can be inherited (`inheritedBy`), with the lead's own prompt and tool list and a copy
 * of its script session, else fresh on the helper's prompt and tools. A brief for a larger area runs a district lead,
 * always fresh, which plans its area and builds its places itself with the district prompt and tools.
 */
async function delegateTask(
  deps: AgentToolDeps, delegate: DelegateOpts, call: { callId: string; args: BriefArgs },
  lead: { team: Team; script: ScriptSession; taken: Set<string> }, begun: () => void,
): Promise<ExecutedResult> {
  const { team, taken } = lead;
  const { callId, args } = call;
  // A brief with a name and no goal takes the name as its goal; one without a name is named by the opening of its goal.
  const goal = (args.goal?.trim() || args.label?.trim()) ?? '';
  // The name heads the brief and its result, each on a line of its own.
  const label = oneLine(args.label ?? '') || briefName(goal);
  if (!goal) return { content: argError(helperBriefBlank('goal')).content, isError: true };

  const state = deps.getState();
  const rect: HelperBounds = {
    x1: Math.min(args.x1, args.x2), y1: Math.min(args.y1, args.y2),
    x2: Math.max(args.x1, args.x2), y2: Math.max(args.y1, args.y2),
  };
  const wide = rect.x2 - rect.x1 + 1, tall = rect.y2 - rect.y1 + 1;
  const side = Math.max(wide, tall);
  const place = wide * tall <= PLACE_CELLS_MAX && side <= PLACE_SIDE_MAX;
  const district = !place;
  if (!place && side > DISTRICT_SIDE_MAX) {
    const limits = { cells: PLACE_CELLS_MAX, side: PLACE_SIDE_MAX, district: DISTRICT_SIDE_MAX };
    return { content: argError(helperBoundsLarge(rect, limits)).content, isError: true };
  }
  const userRegion = deps.getRegion();
  const region = helperRegion(state, rect, userRegion);
  const bounds = regionBounds(region);
  if (!bounds) {
    const user = regionBounds(userRegion);
    return { content: argError(helperBoundsEmpty(rect, user ?? undefined)).content, isError: true };
  }

  // The child's edits stop at its own region. It is offered neither undo nor redo, so it can reverse
  // or replay neither the lead's work nor the user's.
  // Its lead's paving and trees and flowers of its own, so the places of one job differ in what grows there.
  const planting = deps.shortlist ? drawPlanting(deps.shortlist, bounds.count, taken) : undefined;
  const helperDeps: AgentToolDeps = { ...deps, getRegion: () => region, ...(planting ? { shortlist: planting } : {}) };

  const include = briefList(args.include), preserve = briefList(args.preserve), done = briefList(args.done);
  const interfaces = args.interfaces?.trim();
  const childLog = createLog();
  const maxTurns = district ? MAX_TURNS_DEFAULT : SUBAGENT_MAX_TURNS;
  const helper: HelperIdentity = {
    label, task: goal, turns: maxTurns,
    area: { origin: { x: bounds.x1, y: bounds.y1 }, width: bounds.x2 - bounds.x1 + 1, height: bounds.y2 - bounds.y1 + 1 },
  };
  // What the panel shows of the helper while it works: its own log, its arriving turn and its wait.
  let live: readonly Part[] | null = null;
  let waiting = false;
  const publish = (): void => delegate.onChildProgress?.(callId, { helper, log: childLog, live, waiting });
  delegate.onChildLog?.(label, childLog);
  const fork = district ? undefined : inheritedBy(delegate, callId);
  const inherited = fork?.messages;
  const brief = {
    label, bounds, cells: bounds.count, goal,
    ...(include ? { include } : {}),
    ...(preserve ? { preserve } : {}),
    ...(interfaces ? { interfaces } : {}),
    ...(done ? { done } : {}),
  };
  append(childLog, fork ? {
    kind: 'order', text: forkOrder(brief), forkedAt: fork.at,
    // The lead's conversation holds the map; its own bounds are read as they stand now.
    mapContext: `${boundsReading(state, bounds)}${planting ? `\n${plantingContext(planting)}` : ''}`,
  } : {
    kind: 'order', text: (district ? districtOrder : helperOrder)(TOOL_FACTS.guides, brief),
    // The reading it would otherwise open with; its skills, the brief's among them, are in its system prompt.
    mapContext: `${buildMapContext(state, region, helperDeps)}\n${boundsReading(state, bounds)}`,
  });

  // A district lead builds its places itself, as a helper builds one; neither briefs anyone. Every edit below the
  // user's job takes its turn at the one map.
  const inner = createExecutor(helperDeps, district ? { district: true }
    : inherited ? { subagent: true, fork: true, script: forkedSession(lead.script) } : { subagent: true });
  const helperExecutor: ToolExecutor = {
    ...inner,
    execute: (call) => {
      if (team.busy()) { waiting = true; publish(); }
      return team.enter(async () => {
        if (waiting) { waiting = false; publish(); }
        // A call that was waiting its turn when the job was stopped does not run.
        return delegate.signal.aborted ? loopNoteResult(stoppedBeforeRun()) : inner.execute(call);
      });
    },
  };
  const childLoopDeps: LoopDeps = {
    adapter: delegate.adapter,
    model: delegate.model,
    capabilities: delegate.capabilities, thinking: delegate.thinking,
    // A fork's request opens as its lead's does, prompt and tool list included, so the provider's cached prefix serves it.
    ...(inherited && delegate.tools ? {
      system: delegate.system, tools: delegate.tools(), inherited,
      withheld: new Set(delegate.tools().map((t) => t.name).filter((name) => !FORK_TOOLS.has(name))),
    } : {
      system: (district ? districtSystemPrompt : helperSystemPrompt)(delegate.system, args.skills ?? []),
      tools: wireSchemas(district ? { district: true } : { subagent: true }),
    }),
    executor: helperExecutor,
    // Read per gate decision, like the parent's own: `DelegateOpts.oversight` is the parent's live
    // tier, and a child mid-task must answer to a change the user has just made, the rest of the
    // job approved among them.
    get oversight() { return helperOversight(delegate.oversight, restApproved(delegate.log)); },
    // A fork replays its lead's turns, whose raw blocks may come from another model.
    sameModel: inherited ? rawIsAllFrom(delegate.log, delegate.model) : true,
    contextWindow: delegate.capabilities?.context,
    maxTurns,
    signal: delegate.signal,
    undoStackSize: () => deps.getExecutor().historyDepth(),
    onLive: (parts) => { live = parts; publish(); },
  };

  // Every refusal of the brief lies above, and nothing above waits, so briefs sent together are counted one by one.
  begun();
  const before = regionCensus(state, region);
  const unbridge = bridgeChildGates(childLog, delegate.log, delegate.signal);
  const unprogress = subscribe(childLog, publish);
  publish();
  try {
    const outcome = await runJob(childLog, childLoopDeps);
    const { detail, writes } = childDetail(childLog, helper);
    const status = helperStatus(outcome, writes.refused);
    const after = regionCensus(state, region);
    const fault = status === 'failed' && outcome !== 'aborted' ? childFault(childLog) : undefined;
    const content = helperResult({
      label, status, bounds, ...writes,
      objects: after.objects - before.objects,
      terrain: after.terrain - before.terrain,
      report: childFinalText(childLog),
      ...(fault ? { fault: { cls: fault.cls, detail: fault.detail } } : {}),
    });
    // A helper that ran out of turns or stopped on a fault left its region unfinished.
    return {
      content, isError: status === 'capped' || status === 'failed', detail,
      // A helper refused for the account leaves its lead nothing to do but meet the same refusal.
      ...(fault && refusesAccount(fault.cls) ? { halt: fault } : {}),
    };
  } finally {
    // The helper's last publication stands, so its end reads until its result is filed.
    unprogress();
    unbridge();
  }
}

/** A job's script session before its first script. */
export function scriptSession(role: ScriptSession['role']): ScriptSession {
  return { role, store: {}, legendShown: false, runs: [], undone: [], running: false, heldOff: 0 };
}

/** Every tool a forked helper may run: a helper's own. The rest of its lead's list it is shown and refused. */
const FORK_TOOLS: ReadonlySet<string> = new Set(roleToolNames({ subagent: true }));

export function createExecutor(
  deps: AgentToolDeps, opts?: { subagent?: boolean; district?: boolean; fork?: boolean; delegate?: DelegateOpts; script?: ScriptSession },
): ToolExecutor {
  const allowed = new Set(roleToolNames(opts));
  // One script session for the job: the one handed in, which outlives this executor, or one that ends with it.
  const scripted: AgentToolDeps = { ...deps, takenBack: deps.takenBack ?? new Map(), script: opts?.script ?? scriptSession(opts?.subagent ? 'helper' : opts?.district ? 'district' : 'lead') };
  // Delegation runs only where a delegate context was supplied.
  if (!opts?.delegate) allowed.delete(PROTOCOL.delegate);
  // One team for the whole job: helpers and district leads briefed together take their turns at the one map.
  const team = createTeam();
  // The trees and flowers the job's helpers have drawn so far, so the next draws others.
  const taken = new Set<string>();
  let briefed = 0;
  // Counted where a helper starts and ends, so the bound holds however the loop dispatches a turn's briefs.
  let atWork = 0;
  return {
    async execute(call): Promise<ExecutedResult> {
      if (!allowed.has(call.name)) {
        return { content: opts?.fork ? forkMayNot(call.name) : unknownTool(call.name), isError: true };
      }
      if (call.name === PROTOCOL.delegate && opts?.delegate) {
        const args = checkToolArgs(call.name, call.args);
        if ('refusal' in args) return { content: args.refusal.content, isError: true };
        if (briefed >= TOOL_LIMITS.helpersPerJob) {
          return { content: argError(`this job has briefed its ${TOOL_LIMITS.helpersPerJob} helpers; build the rest yourself, one place at a time.`).content, isError: true };
        }
        if (atWork >= TOOL_LIMITS.helpersAtOnce) {
          return {
            content: `Not started: ${TOOL_LIMITS.helpersAtOnce} helpers are at work, the most at one time. Send this same brief again in your next turn, when their results are back.`,
            isError: true, detail: { deferred: true },
          };
        }
        // A brief counts once its helper starts: one refused for what it says uses none of the job's briefs.
        let started = false;
        const begun = (): void => { started = true; briefed++; atWork++; };
        try {
          // A hand-over is measured as any call is: what its helper left on the map, its own entries.
          const history = deps.getExecutor().getUndoEntries();
          const brief = { callId: call.callId, args: args.input as BriefArgs };
          const handed = await delegateTask(deps, opts.delegate, brief, { team, script: scripted.script!, taken }, begun);
          return { ...handed, detail: { ...handed.detail, ...historyChange(deps.getExecutor(), history, true) } };
        } finally {
          if (started) atWork--;
        }
      }
      const result = await executeToolCall({ id: call.callId, name: call.name, input: call.args }, call.admit ? { ...scripted, admit: call.admit } : scripted);
      // The loop carries the image as a bare data URL; the tool layer wraps it in `{ dataUrl }`.
      const executed: ExecutedResult = { content: result.content, isError: result.isError };
      if (result.image) executed.image = result.image.dataUrl;
      if (result.scene) executed.scene = result.scene.dataUrl;
      if (result.detail) executed.detail = result.detail;
      return executed;
    },
    facts: toolFacts(deps),
    describe(call) {
      // The gate summary stands in front of a human, so it reads in whatever locale they are
      // using right now (imperative `translate`, not a locale pinned at executor construction).
      return describeToolQuestion({ name: call.name, input: call.args }, translate, {
        catalog: (id) => deps.catalogName?.(id),
        object: (id) => {
          const object = deps.getState().objects.get(id);
          return object ? deps.catalogName?.(object.catalogId) : undefined;
        },
        action: (id) => deps.listAppActions?.().find((action) => action.id === id),
        cells: (input, flatDefault) => resolveCells(input, deps.getState(), flatDefault).length,
      });
    },
  };
}
