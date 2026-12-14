/** Routes submitted text by session phase: a new order, a note for the running job, a gate's
 *  answer, or a note that continues the held job. */
import { answerGate, pendingGate } from './gates';
import { append, type SessionLog } from '../log';
import type { SessionPhase } from '../view/project-view';
import { queueSteer } from './steering';
import type { OrderRegion } from '../types';

export type ComposerRoute = 'order' | 'steer' | 'gate-words' | 'resume-note';

export function composerRoute(phase: SessionPhase): ComposerRoute {
  switch (phase) {
    case 'idle': case 'ended': case 'failed': return 'order';
    case 'gated': return 'gate-words';
    case 'stopped': case 'capped': case 'incident': return 'resume-note';
    case 'thinking': case 'streaming': case 'executing': case 'retrying':
      return 'steer';
    default: {
      // Exhaustiveness guard: a new SessionPhase member must be routed above, not silently
      // dropped here as a no-op.
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
}

/** Applies the phase route. Map context, region, pictures and template identity attach only to new orders,
 *  and `memoryLost` only to a note that continues a held job. */
export function submitComposer(
  log: SessionLog, phase: SessionPhase, text: string,
  opts?: {
    mapContext?: string; region?: OrderRegion; mapId?: string; memoryLost?: boolean;
    images?: readonly string[]; thumbs?: readonly string[];
  },
): { route: ComposerRoute; startsJob: boolean } {
  const trimmed = text.trim();
  const route = composerRoute(phase);
  if (trimmed === '') return { route, startsJob: false };

  switch (route) {
    case 'order':
      append(log, {
        kind: 'order', text: trimmed, mapContext: opts?.mapContext ?? '',
        ...(opts?.region ? { region: opts.region } : {}),
        ...(opts?.mapId ? { mapId: opts.mapId } : {}),
        ...(opts?.images?.length ? { images: [...opts.images] } : {}),
        ...(opts?.thumbs?.length ? { thumbs: [...opts.thumbs] } : {}),
      });
      return { route, startsJob: true };
    case 'steer':
      queueSteer(log, trimmed);
      return { route, startsJob: false };
    case 'gate-words': {
      const gate = pendingGate(log);
      if (gate) {
        answerGate(log, gate.gateId, 'words', trimmed);
        return { route, startsJob: false };
      }
      // If projection and log disagree, preserve the submitted text as steering guidance.
      queueSteer(log, trimmed);
      return { route: 'steer', startsJob: false };
    }
    case 'resume-note':
      append(log, { kind: 'resumed', note: trimmed, ...(opts?.memoryLost ? { memoryLost: true as const } : {}) });
      // Queue the note as steering so it reaches the continued job's first provider turn.
      queueSteer(log, trimmed);
      return { route, startsJob: false };
  }
}
