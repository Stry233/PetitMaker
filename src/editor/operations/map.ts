/**
 * Opening a map: a fresh template, or one that already exists.
 *
 * Generation scopes are kept per map, so a fresh template starts with none; a loaded map drops any
 * scope it carried, because a scope describes the map that was there before.
 */
import { createDefaultRegistry } from '../../rules/index';
import type { GridState, MapTemplate } from '../../core/model/types';
import { createGridState, type PlanetStart } from '../../core/model/template';
import { templateOf } from '../../config/maps/resolve';
import type { MapPort } from '../session/context';
import { forgetGenerationScope } from './generate';

/** `template` names a built-in map, or is the map: a template the built-in registry does not hold.
 *  An id that names no built-in throws rather than opening the default planet. A map from the
 *  original terrain opens as a loaded map does, so a port that gates loads gates it too. */
export function newMap(port: MapPort, template: string | MapTemplate, start: PlanetStart = 'flat'): void {
  const t = templateOf(template);
  if (start === 'flat') port.install(t, createDefaultRegistry());
  else port.installLoaded(createGridState(t, start), createDefaultRegistry());
}

export function loadMap(port: MapPort, state: GridState): void {
  port.installLoaded(state, createDefaultRegistry());
  forgetGenerationScope(state);
}
