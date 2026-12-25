/**
 * The one wiring of a job's loop: its executor with delegation, the role's prompt, tools and turn
 * budget, and the readings the loop takes from the live map. `runner.ts:launch` builds every job
 * through it, so a caller outside the panel that builds its job here runs the job the panel runs.
 * The caller adds what only it has (the content check, the live stream, a skippable sleep) to the
 * returned object, whose `oversight` stays a live getter.
 */
import type { Adapter } from '../core/adapter';
import { mayAsk } from '../core/loop/input/gates';
import type { Oversight } from '../core/types';
import { SUBAGENT_MAX_TURNS } from '../core/loop/job/governor';
import type { SessionLog } from '../core/log';
import type { LoopDeps } from '../core/loop/loop';
import { designNotesContext } from '../core/loop/request/nudges';
import { rawIsAllFrom } from '../core/loop/request/project-messages';
import { districtSystemPrompt, helperSystemPrompt } from '../prompts/index';
import { wireSchemas, type AgentToolDeps } from '../tools';
import type { ScriptSession } from '../tools/deps';
import { PROTOCOL } from '../core/protocol';
import { TOOL_LIMITS } from '../tools/defaults';
import { regionBounds } from '../../core/grid/rect';
import { createExecutor } from './executor';
import type { DelegateOpts } from './hand-over';

/** Which job runs: the lead of the user's order, a helper on one place, or a district lead. */
type JobRole = 'lead' | 'helper' | 'district';

interface JobWiring {
  toolDeps: AgentToolDeps;
  adapter: Adapter;
  model: string;
  capabilities?: LoopDeps['capabilities'];
  /** False where the model takes no pictures, so an order's pictures stay out of the job's requests. */
  readsPictures?: false;
  thinking?: LoopDeps['thinking'];
  /** The lead's system prompt; a helper's and a district lead's are made from it (`prompts/index.ts`). */
  system: string;
  /** Read at every gate decision, so a tier changed mid-job applies to the next write. */
  oversight: () => Oversight;
  signal: AbortSignal;
  log: SessionLog;
  role?: JobRole;
  /** The skills a helper's or district lead's brief names, given in its system prompt beside its own. */
  skills?: readonly string[];
  maxTurns?: number;
  /** Each helper as it works and as it ends (`DelegateOpts.onChildProgress`). */
  onChildProgress?: DelegateOpts['onChildProgress'];
  /** The recording seam: each child's log as the child starts, `label` naming it under its parents. */
  onChildLog?: DelegateOpts['onChildLog'];
  /** The script session of a job launched before, so a continuation's scripts read what its earlier ones kept. */
  script?: ScriptSession;
  /** Present where the seat is a caller outside the app (`outside-seat.ts`): the tools its host offers, in place of the
   *  role's list. No model sits there, so the job has no allowance of turns or of context, and it briefs no one. */
  outside?: { tools: LoopDeps['tools'] };
}

/** Whether the user's region, or the whole map without one, reaches past one district on a side, so its places are
 *  worth handing to helpers; a smaller job costs less built by the lead itself than briefed. */
function overDistrict(deps: AgentToolDeps): boolean {
  const b = regionBounds(deps.getRegion());
  const { width, height } = deps.getState().template;
  const side = b ? Math.max(b.x2 - b.x1 + 1, b.y2 - b.y1 + 1) : Math.max(width, height);
  return side > TOOL_LIMITS.districtSide;
}

/** A job's loop dependencies as `wiring` describes it. */
export function jobLoopDeps(wiring: JobWiring): LoopDeps {
  const { toolDeps, adapter, model, capabilities, thinking, system, signal, log } = wiring;
  const role = wiring.role ?? 'lead';
  const delegate: DelegateOpts = {
    adapter, model, capabilities, thinking, system,
    get oversight() { return wiring.oversight(); },
    signal, log,
    ...(wiring.readsPictures === false ? { readsPictures: false as const } : {}),
    ...(wiring.onChildProgress ? { onChildProgress: wiring.onChildProgress } : {}),
    ...(wiring.onChildLog ? { onChildLog: wiring.onChildLog } : {}),
  };
  // Helpers and district leads brief no one, and nor does a lead whose job is one district or less: each builds its area itself.
  const solo = wiring.outside !== undefined || role !== 'lead' || !overDistrict(toolDeps);
  const kept = wiring.script ? { script: wiring.script } : {};
  const stoppable: AgentToolDeps = { ...toolDeps, stopped: () => signal.aborted };
  const executor = role === 'helper' ? createExecutor(stoppable, { subagent: true, ...kept })
    : createExecutor(stoppable, { ...(solo ? {} : { delegate }), ...(role === 'district' ? { district: true } : {}), ...kept });
  const maxTurns = wiring.maxTurns ?? (wiring.outside ? Infinity : role === 'helper' ? SUBAGENT_MAX_TURNS : undefined);
  const loop: LoopDeps = {
    adapter, model, capabilities, thinking,
    system: role === 'helper' ? helperSystemPrompt(system, wiring.skills) : role === 'district' ? districtSystemPrompt(system, wiring.skills) : system,
    tools: wiring.outside?.tools ?? wireSchemas(role === 'helper' ? { subagent: true } : role === 'district' ? { district: true } : undefined)
      .filter((t) => !solo || t.name !== PROTOCOL.delegate)
      // A job launched under an oversight that asks nothing is offered no questions of its own.
      .filter((t) => t.name !== PROTOCOL.ask || mayAsk(wiring.oversight())),
    executor,
    get oversight() { return wiring.oversight(); },
    // One log may carry turns of several models, so raw replay is decided per launch.
    sameModel: rawIsAllFrom(log, model),
    contextWindow: wiring.outside ? Infinity : capabilities?.context,
    ...(maxTurns !== undefined ? { maxTurns } : {}),
    ...(wiring.outside ? { addressed: false as const } : {}),
    ...(wiring.readsPictures === false ? { readsPictures: false as const } : {}),
    signal,
    undoStackSize: () => toolDeps.getExecutor().historyDepth(),
  };
  // The design notes the job's map was opened with end the user's own order's map context in each request, read
  // live so that none is stored and a removal reaches a job in hand; a helper's brief and an outside caller's job carry none.
  if (role === 'lead' && wiring.outside === undefined && toolDeps.designNotes) {
    loop.orderContextEnd = () => {
      const notes = toolDeps.designNotes?.();
      return notes ? designNotesContext(notes) : undefined;
    };
    delegate.orderContextEnd = loop.orderContextEnd;
  }
  // A helper forked from this job opens its requests as the job does, so it reads the list the job is sending now.
  delegate.tools = () => loop.tools;
  if (maxTurns !== undefined) delegate.maxTurns = maxTurns;
  return loop;
}
