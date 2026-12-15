/** Adapts editor tool schemas and results to the agent loop's `ToolExecutor` contract.
 * `delegate_task` runs a helper at depth one, inside the bounds of its brief; child executors omit
 * delegation from their allowed tools. */
import { oneLine } from '../../core/base/text';
import type { ToolExecutor, ExecutedResult, LoopDeps } from '../core/loop/loop';
import { runJob } from '../core/loop/loop';
import { append, createLog, eventsOf, subscribe, type SessionLog } from '../core/log';
import { answerGate, askGate, awaitGate, helperOversight, type Oversight } from '../core/loop/gates';
import { restApproved } from '../core/loop/job-reads';
import { MAX_TURNS_DEFAULT, SUBAGENT_MAX_TURNS } from '../core/loop/governor';
import { helperTrail, type HelperSource, type ShownCall } from '../core/view/helper-view';
import { loopNoteResult, resultStatus, retainedWrite } from '../core/tool-result';
import { PROTOCOL } from '../core/protocol';
import { refusesAccount } from '../core/errors';
import {
  districtOrder, helperBoundsEmpty, helperBoundsLarge, helperBriefBlank, helperDeclined, helperNoSummary, helperOrder, helperResult,
  stoppedBeforeRun, unknownTool,
  type HelperBounds, type HelperReport, type HelperStatus,
} from '../core/loop/nudges';
import type { ErrorClass, HelperIdentity, JobOutcome, Part, SessionEvent, TextPart, ToolResultDetail, TurnError } from '../core/types';
import type { Adapter } from '../core/adapter';
import {
  TOOL_FACTS, boundsReading, buildMapContext, checkToolArgs, executeToolCall, roleToolNames, toolFacts, wireSchemas, type AgentToolDeps, type TOOLS,
} from '../tools';
import { resolveCells } from '../tools/cells';
import type { ScriptSession } from '../tools/deps';
import { describeToolQuestion, describeToolSubject } from '../tools/describe';
import { TOOL_LIMITS } from '../tools/defaults';
import { districtSystemPrompt, helperSystemPrompt } from '../prompts/index';
import { argError } from '../tools/feedback';
import { historyChange } from '../tools/stroke';
import type { Infer } from '../tools/schema';
import { cellKey, regionBounds } from '../../core/grid/rect';
import { groundUnder } from '../tools/reading/serialize';
import type { GridState, MacroCoord } from '../../core/model/types';
import { translate } from '../../i18n/context';

/** Runtime context needed to execute and surface a delegated child job. */
export interface DelegateOpts {
  adapter: Adapter;
  model: string;
  capabilities?: LoopDeps['capabilities'];
  thinking?: LoopDeps['thinking'];
  maxOutputTokens?: number;
  system: string;
  oversight: Oversight;
  signal: AbortSignal;
  log: SessionLog;
  /** The helper the call `callId` started, published again whenever its log, its arriving turn or
   *  its wait at the map moves, and once more as it ends. */
  onChildProgress?: (callId: string, helper: HelperSource) => void;
  /** Hands over each child's log as the child starts, `label` naming it under its parents; for a
   *  record of whole trajectories, which the job's own log keeps only as each child's result. */
  onChildLog?: (label: string, log: SessionLog) => void;
}

type AssistantEvent = Extract<SessionEvent, { kind: 'assistant' }>;

/** Returns the final assistant text, or a plain fallback if the child produced none. */
function childFinalText(childLog: SessionLog): string {
  const assistants = eventsOf(childLog).filter((e): e is AssistantEvent => e.kind === 'assistant');
  const last = assistants[assistants.length - 1];
  const text = last?.parts
    .filter((p): p is TextPart => p.kind === 'text')
    .map((p) => p.text)
    .join('')
    .trim() ?? '';
  return text.length > 0 ? text : last?.stop === 'refused' ? helperDeclined() : helperNoSummary();
}

/** What a helper's record shows of a call: its step's words and the cells its arguments name. */
const shownCall: ShownCall = (name, input) => JSON.stringify([describeToolSubject({ name, input }, translate), TOOL_FACTS.footprint(input)]);

/** Summarizes edits, operation outcomes and terminal error class from the child log and keeps the
 *  helper's record, with the child's write calls by how they settled: left as called, or refused or
 *  rolled back. */
function childDetail(childLog: SessionLog, helper: HelperIdentity): { detail: ToolResultDetail; writes: Pick<HelperReport, 'landed' | 'refused'> } {
  let cells = 0;
  let objects = 0;
  let reverted = false;
  let partialRevert = false;
  let retained = false;
  const childOps: NonNullable<ToolResultDetail['childOps']> = [];
  let childError: ErrorClass | undefined;
  const writes = { landed: 0, refused: 0 };
  for (const e of eventsOf(childLog)) {
    if (e.kind === 'incident') { childError = e.error.cls; continue; }
    if (e.kind !== 'toolResult') continue;
    if (retainedWrite(e)) retained = true;
    cells += e.detail?.cells ?? 0;
    objects += e.detail?.objects ?? 0;
    if (e.detail?.reverted) reverted = true;
    if (e.detail?.partialRevert) partialRevert = true;
    const status = resultStatus(e);
    if (e.write) { if (status === 'ok') writes.landed++; else writes.refused++; }
    childOps.push({
      name: e.name,
      // A region refusal counts as a failed call in the hand-over's summed result.
      status: status === 'blocked' ? 'error' : status,
      ...(e.detail?.skill ? { skill: e.detail.skill } : {}),
    });
  }
  const detail: ToolResultDetail = { helper: { ...helper, events: helperTrail(eventsOf(childLog), shownCall) } };
  if (cells > 0) detail.cells = cells;
  if (objects > 0) detail.objects = objects;
  if (reverted) detail.reverted = true;
  if (partialRevert || (reverted && retained)) detail.partialRevert = true;
  if (childOps.length > 0) detail.childOps = childOps;
  if (childError) detail.childError = childError;
  return { detail, writes };
}

/** The incident a failed child job ended on, if it logged one. */
function childFault(childLog: SessionLog): TurnError | undefined {
  const incident = [...eventsOf(childLog)].reverse().find((e) => e.kind === 'incident');
  return incident?.kind === 'incident' ? incident.error : undefined;
}

function helperStatus(outcome: JobOutcome | 'paused', refused: number): HelperStatus {
  if (outcome === 'capped') return 'capped';
  if (outcome === 'done') return refused > 0 ? 'partial' : 'done';
  // An incident, or a stop that cut the helper with its job.
  return 'failed';
}

/** The cells a helper may edit: the brief's rectangle cut to the map, and to the user's painted
 *  region when there is one. */
function helperRegion(state: GridState, rect: HelperBounds, userRegion: readonly MacroCoord[]): MacroCoord[] {
  const x1 = Math.max(0, rect.x1), x2 = Math.min(state.template.width - 1, rect.x2);
  const y1 = Math.max(0, rect.y1), y2 = Math.min(state.template.height - 1, rect.y2);
  if (userRegion.length > 0) return userRegion.filter((c) => c.x >= x1 && c.x <= x2 && c.y >= y1 && c.y <= y2);
  const cells: MacroCoord[] = [];
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) cells.push({ x, y });
  return cells;
}

/** What stands in `region`: its cells with terrain under them, and the objects anchored in it. */
function regionCensus(state: GridState, region: readonly MacroCoord[]): { objects: number; terrain: number } {
  const inside = new Set(region.map((c) => cellKey(c.x, c.y)));
  let terrain = 0;
  for (const c of region) {
    const g = groundUnder(state, c.x, c.y);
    if (g.kind !== 'bare' && g.kind !== 'off') terrain++;
  }
  let objects = 0;
  for (const o of state.objects.values()) {
    if (inside.has(cellKey(Math.floor(o.position.x), Math.floor(o.position.y)))) objects++;
  }
  return { objects, terrain };
}

type BriefArgs = Infer<(typeof TOOLS)[typeof PROTOCOL.delegate]['input']>;

/** A name for a brief that came without one: the opening clause of its goal, or its first words when that is too short to read. */
function briefName(goal: string): string {
  const clause = (goal.split(/[\u3002\uff0c\uff1b\uff1a\n]|[.,;:](?=\s|$)/)[0] ?? '').trim();
  return (clause.length >= 3 ? clause : goal).slice(0, 24).trim();
}

/** A brief's list with blank items dropped, or nothing where none remain. */
function briefList(items: readonly string[] | undefined): string[] | undefined {
  const kept = (items ?? []).map((item) => item.trim()).filter((item) => item !== '');
  return kept.length > 0 ? kept : undefined;
}

/** Mirrors child approval gates into the visible parent log and forwards each answer back. */
function bridgeChildGates(childLog: SessionLog, parentLog: SessionLog, signal: AbortSignal): () => void {
  const mirrored = new Set<string>();
  let scanned = 0;
  const scan = (): void => {
    const events = eventsOf(childLog);
    for (; scanned < events.length; scanned++) {
      const e = events[scanned];
      if (!e || e.kind !== 'gateAsked' || mirrored.has(e.gateId)) continue;
      mirrored.add(e.gateId);
      const childGateId = e.gateId;
      const parentGateId = askGate(parentLog, {
        scope: e.scope,
        summary: translate('agent.helper_gate', { helper: translate('agent.helper'), summary: e.summary }),
        ...(e.offersRest ? { offersRest: true as const } : {}),
      });
      awaitGate(parentLog, parentGateId, signal)
        .then(({ answer, words }) => {
          try { answerGate(childLog, childGateId, answer, words); } catch { /* child settled another way (e.g. abort) already */ }
        })
        .catch(() => { /* the parent-side wait aborted; the child's own awaitGate rejects off the same signal */ });
    }
  };
  const unsubscribe = subscribe(childLog, scan);
  scan(); // covers the (normally impossible) case of a gate already asked before this subscribed
  return unsubscribe;
}

const { placeCells: PLACE_CELLS_MAX, placeSide: PLACE_SIDE_MAX, districtSide: DISTRICT_SIDE_MAX } = TOOL_LIMITS;

/** The helpers of one job: the gate that lets one edit reach the map at a time. */
interface Team {
  enter<T>(edit: () => Promise<T>): Promise<T>;
  /** Whether an edit holds the map or waits for it, so the next to enter waits its turn. */
  busy(): boolean;
}

/** Helpers think at the same time and edit in turn: each tool call waits for the one before it to settle. */
function createTeam(): Team {
  let last: Promise<unknown> = Promise.resolve();
  let entered = 0;
  return {
    enter(edit) {
      entered++;
      const mine = last.then(edit, edit).finally(() => { entered--; });
      last = mine.catch(() => undefined);
      return mine;
    },
    busy: () => entered > 0,
  };
}

/**
 * Runs one brief as a child job on a fresh log, on the parent's map and executor (so provenance and
 * approvals ride along) with its own tool set, turn budget and region. A brief for one place runs a
 * helper. A brief for a larger area runs a district lead, which plans its area and builds its places
 * itself with the district prompt and tools.
 */
async function delegateTask(
  deps: AgentToolDeps, delegate: DelegateOpts, call: { callId: string; args: BriefArgs }, team: Team,
): Promise<ExecutedResult> {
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
  const helperDeps: AgentToolDeps = { ...deps, getRegion: () => region };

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
  append(childLog, {
    kind: 'order',
    text: (district ? districtOrder : helperOrder)(TOOL_FACTS.guides, {
      label, bounds, cells: bounds.count, goal,
      ...(include ? { include } : {}),
      ...(preserve ? { preserve } : {}),
      ...(interfaces ? { interfaces } : {}),
      ...(done ? { done } : {}),
    }),
    // The reading it would otherwise open with; its skills, the brief's among them, are in its system prompt.
    mapContext: `${buildMapContext(state, region, helperDeps)}\n${boundsReading(state, bounds)}`,
  });

  // A district lead builds its places itself, as a helper builds one; neither briefs anyone. Every edit below the
  // user's job takes its turn at the one map.
  const inner = createExecutor(helperDeps, district ? { district: true } : { subagent: true });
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
    ...(delegate.maxOutputTokens !== undefined ? { maxOutputTokens: delegate.maxOutputTokens } : {}),
    system: (district ? districtSystemPrompt : helperSystemPrompt)(delegate.system, args.skills ?? []),
    tools: wireSchemas(district ? { district: true } : { subagent: true }),
    executor: helperExecutor,
    // Read per gate decision, like the parent's own: `DelegateOpts.oversight` is the parent's live
    // tier, and a child mid-task must answer to a change the user has just made, the rest of the
    // job approved among them.
    get oversight() { return helperOversight(delegate.oversight, restApproved(delegate.log)); },
    sameModel: true,
    contextWindow: delegate.capabilities?.context,
    maxTurns,
    signal: delegate.signal,
    undoStackSize: () => deps.getExecutor().historyDepth(),
    onLive: (parts) => { live = parts; publish(); },
  };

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

export function createExecutor(
  deps: AgentToolDeps, opts?: { subagent?: boolean; district?: boolean; delegate?: DelegateOpts; script?: ScriptSession },
): ToolExecutor {
  const allowed = new Set(roleToolNames(opts));
  // One script session for the job: the one handed in, which outlives this executor, or one that ends with it.
  const scripted: AgentToolDeps = { ...deps, takenBack: deps.takenBack ?? new Map(), script: opts?.script ?? scriptSession(opts?.subagent ? 'helper' : opts?.district ? 'district' : 'lead') };
  // Delegation runs only where a delegate context was supplied.
  if (!opts?.delegate) allowed.delete(PROTOCOL.delegate);
  // One team for the whole job: helpers and district leads briefed together take their turns at the one map.
  const team = createTeam();
  let briefed = 0;
  return {
    async execute(call): Promise<ExecutedResult> {
      if (!allowed.has(call.name)) {
        return { content: unknownTool(call.name), isError: true };
      }
      if (call.name === PROTOCOL.delegate && opts?.delegate) {
        const args = checkToolArgs(call.name, call.args);
        if ('refusal' in args) return { content: args.refusal.content, isError: true };
        if (briefed >= TOOL_LIMITS.helpersPerJob) {
          return { content: argError(`this job has briefed its ${TOOL_LIMITS.helpersPerJob} helpers; build the rest yourself, one place at a time.`).content, isError: true };
        }
        briefed++;
        // A hand-over is measured as any call is: what its helper left on the map, its own entries.
        const history = deps.getExecutor().getUndoEntries();
        const handed = await delegateTask(deps, opts.delegate, { callId: call.callId, args: args.input as BriefArgs }, team);
        return { ...handed, detail: { ...handed.detail, ...historyChange(deps.getExecutor(), history, true) } };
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
