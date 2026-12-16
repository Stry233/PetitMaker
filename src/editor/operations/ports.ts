/** What the operations ask of the editor that runs them: the ports a verb that opens a map or runs a
 *  planet session is handed. The live editor's are `live/context.ts:editorPort`. */
import type { GridState, MapTemplate } from '../../core/model/types';
import type { EditorEvents } from '../../state/editing/events';
import type { EventBus } from '../../core/commands/event-bus';
import type { RuleRegistry } from '../../rules/registry';
import type { EditContext } from '../../core/commands/edit-context';
import type { ParkedEditor, PlanetSession } from '../../state/slices/planet-session';

/** What opening a map asks of the editor. */
export interface MapPort {
  /** Opens `template` as the live map under `registry`. */
  install(template: MapTemplate, registry: RuleRegistry): void;
  /** Opens `state` as the live map under `registry`. */
  installLoaded(state: GridState, registry: RuleRegistry): void;
}

/** What a planet session asks of the editor. */
export interface SessionPort {
  /** The live editor, or null before a map is loaded. */
  live(): EditContext | null;
  /** The editor's event bus, which outlives every installed map. */
  events(): EventBus<EditorEvents>;
  /** The planet session in progress, or null. */
  planetSession(): PlanetSession | null;
  /** The live editor by identity with the cameras the caller read; null before a map is loaded. */
  park(camera2d: ParkedEditor['camera2d'], camera3d: ParkedEditor['camera3d']): ParkedEditor | null;
  /** Opens the planet canvas as the live map (`installPlanetCanvas`). */
  openPlanetCanvas(template: MapTemplate, registry: RuleRegistry, session: PlanetSession): void;
  /** Reinstates the parked map and ends the session (`restoreParkedMap`). */
  endSession(parked: ParkedEditor): void;
}
