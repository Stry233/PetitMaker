/* The recommended tasks both welcomes draw their rows from. */
import { NEIGHBORS } from '../../../config/neighbors';
import { groundZone, isSandZone } from '../../../core/game/zones';
import { hasLandmark, templateLandmark } from '../../../core/model/planet/landmarks';
import type { Locale } from '../../../core/model/locale';
import type { GridState } from '../../../core/model/types';
import { localizedName } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import type { SubtitleKey } from '../derive/subtitles';
import { getCatalogItem } from '../../../state/catalog/catalog';
import type { TaskId } from './task-pictures';

/** The station's item, which is also its object on every map that has one. */
const STATION = 'facility-station';
/** The resident one order builds a home for. */
const RESIDENT = 'msafiri';

/** A place of the open map an order names. A planet made in the planet editor may lack any of them. */
type NamedPlace = 'centre' | 'station' | 'shore';

export interface Task {
  id: TaskId;
  /** The order the row names, and hands to the field where it is pressed. */
  orderKey: I18nKey;
  /** What the built place holds, in one line. */
  noteKey: SubtitleKey;
  /** The places of the open map the order names; the task is offered only where each stands. */
  names?: readonly NamedPlace[];
}

/** Literal keys, so the i18n drift scan sees every one. The rows are in the order the pool is
 *  listed, which sets kinds of place apart. */
const WORDS: Record<TaskId, Omit<Task, 'id' | 'picture'>> = {
  village: { orderKey: 'agent.welcome_sample_village', noteKey: 'agent.welcome_sample_village_note', names: ['shore'] },
  hill: { orderKey: 'agent.welcome_sample_hill', noteKey: 'agent.welcome_sample_hill_note' },
  pond_garden: { orderKey: 'agent.welcome_sample_pond_garden', noteKey: 'agent.welcome_sample_pond_garden_note' },
  cafe_park: { orderKey: 'agent.welcome_sample_cafe_park', noteKey: 'agent.welcome_sample_cafe_park_note' },
  road: { orderKey: 'agent.welcome_sample_road', noteKey: 'agent.welcome_sample_road_note', names: ['centre', 'station'] },
  river: { orderKey: 'agent.welcome_sample_river', noteKey: 'agent.welcome_sample_river_note' },
  msafiri_home: { orderKey: 'agent.welcome_sample_msafiri_home', noteKey: 'agent.welcome_sample_msafiri_home_note' },
  fountain: { orderKey: 'agent.welcome_sample_fountain', noteKey: 'agent.welcome_sample_fountain_note' },
  neighbours: { orderKey: 'agent.welcome_sample_neighbours', noteKey: 'agent.welcome_sample_neighbours_note', names: ['centre'] },
  waterfall: { orderKey: 'agent.welcome_sample_waterfall', noteKey: 'agent.welcome_sample_waterfall_note' },
  orchard: { orderKey: 'agent.welcome_sample_orchard', noteKey: 'agent.welcome_sample_orchard_note' },
  station_square: { orderKey: 'agent.welcome_sample_station_square', noteKey: 'agent.welcome_sample_station_square_note', names: ['station'] },
  stream_bank: { orderKey: 'agent.welcome_sample_stream_bank', noteKey: 'agent.welcome_sample_stream_bank_note' },
  cafe: { orderKey: 'agent.welcome_sample_cafe', noteKey: 'agent.welcome_sample_cafe_note' },
  house_garden: { orderKey: 'agent.welcome_sample_house_garden', noteKey: 'agent.welcome_sample_house_garden_note' },
  water_front: { orderKey: 'agent.welcome_sample_water_front', noteKey: 'agent.welcome_sample_water_front_note', names: ['centre'] },
  picnic: { orderKey: 'agent.welcome_sample_picnic', noteKey: 'agent.welcome_sample_picnic_note' },
  bus_stop: { orderKey: 'agent.welcome_sample_bus_stop', noteKey: 'agent.welcome_sample_bus_stop_note' },
  star_islet: { orderKey: 'agent.welcome_sample_star_islet', noteKey: 'agent.welcome_sample_star_islet_note' },
  square: { orderKey: 'agent.welcome_sample_square', noteKey: 'agent.welcome_sample_square_note' },
};

export const TASK_POOL: readonly Task[] = (Object.keys(WORDS) as TaskId[]).map((id) => ({ id, ...WORDS[id] }));

const STANDS: Record<NamedPlace, (map: Pick<GridState, 'cells' | 'objects'>) => boolean> = {
  centre: (map) => hasLandmark(templateLandmark(map)),
  station: (map) => hasLandmark(map.objects.get(STATION)),
  shore: (map) => map.cells.some((row) => row.some((cell) => isSandZone(groundZone(cell)))),
};

/** Whether `map` holds every place the task's order names. */
export function offeredOn(task: Task, map: Pick<GridState, 'cells' | 'objects'>): boolean {
  return (task.names ?? []).every((place) => STANDS[place](map));
}

/** The game's names the pool's orders carry, as `locale` writes them: the params of every order. */
export function taskNames(locale: Locale): { station: string; resident: string } {
  const station = getCatalogItem(STATION);
  const resident = NEIGHBORS.find((neighbour) => neighbour.id === RESIDENT);
  return {
    station: station ? localizedName(station.name, locale) : '',
    resident: resident ? localizedName(resident.name, locale) : '',
  };
}
