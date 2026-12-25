/*
 * What the assistant panel's buttons ask of the session, beside the runner: exporting the log,
 * clearing settled records, recalling a queued note, answering a gate, taking a job back, and the
 * readings its record cards need (which jobs belong to another map, how many cells a gated write covers).
 * A take-back reads the live session and map itself and refuses by `core/view/job-readings.ts:takeBackStanding`,
 * so no caller can rewind past it, and writes the rewind into the log.
 */
import type { GridState } from '../../core/model/types';
import { downloadJSON, exportFileName } from '../../io/export/download';
import { fileHeldBack, noteDownloadStarted } from '../../editor/export/delivery/place-delivery';
import { answerGate } from '../core/loop/input/gates';
import { append } from '../core/log';
import type { GateAnswer } from '../core/types';
import type { JobView, OpenGate, OpRow, PanelView } from '../core/view/project-view';
import { recallSteer } from '../core/loop/input/steering';
import { resolveCells } from '../tools/cells';
import { liveAnnotationsLayer, showAgain } from '../exec/annotations-layer';
import { serializeLog } from '../session/log-codec';
import { panelView, useAgentSession } from '../session/session-store';
import { isRewound, rewindBlock, rewindReaches, takeBackStanding, type TakeBackFacts } from '../core/view/job-readings';
import { PHASE_TRAITS } from '../core/phase/session-phase';
import { liveUndoDepth, liveUndoSources, rewindLiveMap } from '../../editor/editing/rewind';
import { ownStep } from '../tools/stroke';
import { useEditorStore } from '../../state/store';

/** Downloads the stored bytes that failed to load when there are any, else the live session log. */
export function exportSessionLog(): void {
  if (fileHeldBack()) return;
  const state = useAgentSession.getState();
  downloadJSON(state.corruptRaw ?? serializeLog(state.log), exportFileName(['agent-log', Date.now()], 'json'));
  noteDownloadStarted('file');
}

/** Removes the settled records without changing the map. */
export function clearJobs(): void {
  const store = useAgentSession.getState();
  store.clearRecords(panelView(store).jobs.map((job) => job.orderSeq));
}

/** Whose each entry of the open map's undo history is (`TakeBackFacts.byHand`); undefined with no map open. */
export function liveHandSteps(): (boolean | undefined)[] | undefined {
  const assistants = ownStep({});
  return liveUndoSources()?.map((source) => (source === undefined ? undefined : !assistants(source)));
}

/** The facts a take-back is read against, as the session and the open map stand now; undefined
 *  with no map open. A job counts as running while the loop owns it; a log restored from storage
 *  has no loop behind it. */
function liveTakeBackFacts(): TakeBackFacts | undefined {
  const undoDepth = liveUndoDepth();
  if (undoDepth === undefined) return undefined;
  const session = useAgentSession.getState();
  const view = panelView(session);
  return {
    running: !session.restored && PHASE_TRAITS[view.phase].inFlight,
    undoDepth,
    byHand: liveHandSteps() ?? [],
    ...jobsByMap(recordsOf(view), useEditorStore.getState().gridState?.template.id),
  };
}

/**
 * Rewinds the live map as `takeBackStanding` allows and records it; false where it refuses or no
 * map is open. The record names every job of this map the rewind took work from, the pressed one
 * first, and a held job left with none of its work ends there, since nothing of it is left to continue.
 */
function takeBack(job: JobView, to: number | 'whole'): boolean {
  const facts = liveTakeBackFacts();
  if (!facts) return false;
  const standing = takeBackStanding(job, to, facts);
  if (standing.refused !== undefined) return false;
  rewindLiveMap(standing.at);
  // One map undo may take several entries, so the depth reached can lie below the watermark.
  const undoIndex = Math.min(standing.at, liveUndoDepth() ?? standing.at);
  const session = useAgentSession.getState();
  const before = panelView(session);
  const swept = recordsOf(before).filter((other) => other.orderSeq !== job.orderSeq
    && rewindBlock(other, facts.otherMap, facts.unknownMap) === undefined && rewindReaches(other, undoIndex));
  for (const taken of [job, ...swept]) append(session.log, { kind: 'rewound', orderSeq: taken.orderSeq, undoIndex });
  const after = panelView(useAgentSession.getState());
  // A job held at its allowance or on an error rests last among the settled ones.
  const held = after.current ?? (after.held ? after.jobs[after.jobs.length - 1] : undefined);
  if (held && isRewound(held)) append(session.log, { kind: 'jobEnd', outcome: 'aborted', undoIndex });
  // The latest job taken back whole built nothing that stands, so the annotations its building put away come back.
  const records = recordsOf(after);
  const latest = records[records.length - 1];
  const layer = latest && latest.orderSeq === job.orderSeq && isRewound(latest) ? liveAnnotationsLayer() : undefined;
  if (layer) showAgain(session.log, layer);
  return true;
}

/** Takes the whole of `job` back off the live map: the map rewinds to the job's first checkpoint,
 *  later edits above it included, and the job reads as rewound from then on. False, with the map
 *  untouched, where the take-back is refused. */
export function takeBackJob(job: JobView): boolean {
  return takeBack(job, 'whole');
}

/** Takes `job` back to its checkpoint at `checkpointIndex`, later edits above it included. False,
 *  with the map untouched, where the take-back is refused. */
export function takeBackTo(job: JobView, checkpointIndex: number): boolean {
  return takeBack(job, checkpointIndex);
}

/** Takes a queued note back before the model reads it. */
export function recallNote(steerSeq: number): void {
  recallSteer(useAgentSession.getState().log, steerSeq);
}

/** Answers the gate `gateId`; false when it is stale or already answered. */
export function answerStandingGate(gateId: string, answer: GateAnswer, words?: string): boolean {
  try {
    answerGate(useAgentSession.getState().log, gateId, answer, words);
    return true;
  } catch {
    return false;
  }
}

/** Every job of the session, the one in the seat included: what `jobsByMap` sorts for a take-back. */
function recordsOf(view: PanelView): readonly JobView[] {
  return view.current ? [...view.jobs, view.current] : view.jobs;
}

/** The records made on another map, and those whose map cannot be told, by order seq; none while
 *  no map is live. */
export function jobsByMap(jobs: readonly Pick<JobView, 'orderSeq' | 'mapId'>[], liveMapId: string | undefined): { otherMap: Set<number>; unknownMap: Set<number> } {
  const otherMap = new Set<number>();
  const unknownMap = new Set<number>();
  if (liveMapId !== undefined) {
    for (const job of jobs) {
      if (job.mapId === undefined) unknownMap.add(job.orderSeq);
      else if (job.mapId !== liveMapId) otherMap.add(job.orderSeq);
    }
  }
  return { otherMap, unknownMap };
}

/** How many cells an open tool gate's write (among the current job's `ops`) resolves to on
 *  `grid`; undefined for a plan gate, a write of one cell, or none. */
export function gateCellCount(gate: OpenGate | undefined, ops: readonly OpRow[] | undefined, grid: GridState | null): number | undefined {
  if (gate?.scope !== 'tool' || gate.callId === undefined || !grid) return undefined;
  const input = gate.call?.input ?? ops?.find((op) => op.callId === gate.callId)?.input;
  if (!input) return undefined;
  const n = resolveCells(input, grid).length;
  return n > 1 ? n : undefined;
}
