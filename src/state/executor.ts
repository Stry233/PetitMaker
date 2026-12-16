/** The one way to bind an executor to a map. Its rules arrive as an argument, and with them the
 *  repairs its strokes run (`RuleDispatcher.strokePolicy`). */
import { CommandExecutor, type ExecutorDeps } from '../core/commands/command-executor';
import { EventBus } from '../core/commands/event-bus';
import { ProvenanceRecorder } from '../core/commands/provenance-recorder';
import { applyTrim } from '../core/domain/edge-cut/trim-apply';
import type { RuleDispatcher } from '../core/commands/rule-dispatcher';
import type { GridState } from '../core/model/types';
import type { MapProvenanceSummary } from '../core/provenance/types';
import type { EditorEvents } from './editing/events';
import { MAP_RIDERS } from './map/map-riders';
import { APP_VERSION } from '../platform/build/build-info';

/** What the editor builds an executor over `state` from. A detached map passes no bus and gets one
 *  nobody listens to. */
function executorDeps(
  state: GridState, registry: RuleDispatcher, bus: EventBus<EditorEvents> = new EventBus<EditorEvents>(),
): ExecutorDeps {
  return { bus, rules: registry, provenance: new ProvenanceRecorder(state, APP_VERSION), trims: applyTrim, riders: MAP_RIDERS };
}

/** An executor over `state` with the editor's rules and their repairs. */
export function createExecutor(
  state: GridState, registry: RuleDispatcher, bus?: EventBus<EditorEvents>,
): CommandExecutor {
  return new CommandExecutor(state, executorDeps(state, registry, bus));
}

/** The live map's provenance summary, for a selector over the store; undefined before a map loads. */
export function provenanceSummaryOf(s: { commandExecutor?: CommandExecutor | null }): MapProvenanceSummary | undefined {
  return s.commandExecutor?.getProvenanceSummary();
}
