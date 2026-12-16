/*
 * The planning annotations layer through a job. As a job's building starts the layer is hidden, so
 * the user sees what is built; the job's own annotation edit shows it again, since a plan that
 * changes must be seen, and the next edit of the map hides it again. A layer the user hid, or showed
 * again during the job, stays as the user set it for the rest of that job, and so does one the job
 * switched with the app's own command, which it runs only at the user's order. Every move is filed
 * in the job's log (`annotationsLayer`), which is all a reload reads.
 */
import { onMapEdited } from '../../core/commands/map-edits';
import { pressCommand } from '../../editor/commands/run';
import { useEditorStore } from '../../state/store';
import { annotationsStanding } from '../core/loop/job/job-reads';
import { append, type SessionLog } from '../core/log';
import type { AgentToolDeps, AnnotationsLayer } from '../tools/deps';

/** The editor's command that shows and hides the layer. */
const LAYER_COMMAND = 'view.annotations';

/** The layer of the open map, moved through the editor's own command; undefined with no map open. */
export function liveAnnotationsLayer(): AnnotationsLayer | undefined {
  const { gridState, eventBus } = useEditorStore.getState();
  if (!gridState) return undefined;
  return {
    shown: () => gridState.annotations?.visible !== false,
    set: (shown) => { if (useEditorStore.getState().gridState === gridState) pressCommand(LAYER_COMMAND, { on: shown }); },
    onBuilt: (listener) => onMapEdited(eventBus, listener),
  };
}

/** One edit of the map landed in the job on `log`: the layer goes away where the job may move it. */
function putAway(log: SessionLog, layer: AnnotationsLayer): void {
  const { standing, inJob } = annotationsStanding(log);
  if (standing === 'user') return;
  if (standing === 'away' && inJob) {
    // Hidden by this job and showing now: the user showed it.
    if (layer.shown()) append(log, { kind: 'annotationsLayer', shown: true, by: 'user' });
    return;
  }
  if (layer.shown()) {
    layer.set(false);
    // A map with no annotations has no layer to hide.
    if (!layer.shown()) append(log, { kind: 'annotationsLayer', shown: false, by: 'job' });
    return;
  }
  // Hidden already: by a job before this one, which this job keeps, or by the user.
  append(log, { kind: 'annotationsLayer', shown: false, by: standing === 'away' ? 'job' : 'user' });
}

/** Puts the layer away as the job on `log` builds, from its first edit of the map on, while
 *  `building` holds; returns the stop. */
export function putAwayWhileBuilding(log: SessionLog, layer: AnnotationsLayer, building: () => boolean): () => void {
  return layer.onBuilt(() => { if (building()) putAway(log, layer); });
}

/** The layer as the job's own annotation calls meet it (`AgentToolDeps.ownAnnotations`). */
export function ownAnnotations(log: () => SessionLog, layer: AnnotationsLayer): NonNullable<AgentToolDeps['ownAnnotations']> {
  const away = (): boolean => annotationsStanding(log()).standing === 'away' && !layer.shown();
  return {
    away,
    show: () => {
      if (!away()) return;
      layer.set(true);
      append(log(), { kind: 'annotationsLayer', shown: true, by: 'job' });
    },
  };
}

/** The job on `log` ran the app command `command` at its order: where that is the layer's own, the
 *  layer stands as the user's setting from here, so the job's later edits leave it. */
export function layerOrdered(log: SessionLog, layer: AnnotationsLayer, command: string): void {
  if (command === LAYER_COMMAND) append(log, { kind: 'annotationsLayer', shown: layer.shown(), by: 'user' });
}

/** The layer a job put away shows again, as a take-back of that job leaves it. Nothing where no job
 *  has it away. */
export function showAgain(log: SessionLog, layer: AnnotationsLayer): void {
  if (annotationsStanding(log).standing !== 'away') return;
  layer.set(true);
  append(log, { kind: 'annotationsLayer', shown: true, by: 'user' });
}
