/**
 * The name of every file a map hands out, decided once: the map's title names its files, as a
 * blueprint's and a planet's names name theirs. Only a title the text check approved is written into
 * a name (`state/text-check/text-verdicts.ts:shownMapTitle`), in the form every platform's file
 * names take (`io/export/download.ts:safeName`); a map without one keeps the names its files had
 * before maps were named, its planet or the moment of the download.
 */
import type { GridState } from '../../core/model/types';
import type { Locale } from '../../core/model/locale';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { exportFileName, safeName } from '../../io/export/download';
import { shownMapTitle } from '../../state/text-check/text-verdicts';
import { shownPlanetName } from '../planet/planet-names';

/** What a file of a map is: the map file, a picture of the map or of a range of it named by its
 *  load region labels, the terrain workbook and its picture, a still of the 3D view. */
export type MapFile =
  | { kind: 'map' }
  | { kind: 'picture'; range?: { from: string; to: string } }
  | { kind: 'workbook' }
  | { kind: 'terrain-picture' }
  | { kind: 'still' };

const EXTENSION: Readonly<Record<MapFile['kind'], string>> = {
  map: 'json', picture: 'png', workbook: 'xlsx', 'terrain-picture': 'png', still: 'png',
};

/** The map's title as a file name carries it; '' for a map without an approved one, and for a title
 *  that holds no letter or digit. */
function titlePart(map: GridState): string {
  const title = shownMapTitle(map.notes?.title);
  return title === null ? '' : safeName(title, '');
}

/** The parts after `petitmaker-` in the name of `file` of `map`, downloaded at `now` (epoch ms). */
function fileParts(map: GridState, file: MapFile, locale: Locale, now: number): (string | number)[] {
  const title = titlePart(map);
  switch (file.kind) {
    case 'map':
      return title ? [title] : [isCustomTemplate(map.template) ? safeName(shownPlanetName(map.template, locale)) : map.template.id, now];
    case 'picture': {
      const range = [file.range?.from, file.range?.to].flatMap((label) => (label ? [safeName(label, '')] : [])).filter(Boolean);
      return title ? [title, ...range] : [now];
    }
    case 'workbook': return [title || safeName(map.template.name.en), 'map'];
    case 'terrain-picture': return [title || safeName(map.template.name.en), 'terrain'];
    case 'still': return title ? [title, '3d'] : ['3d', now];
  }
}

/** The name `file` of `map` downloads under. */
export function mapFileName(map: GridState, file: MapFile, locale: Locale, now: number = Date.now()): string {
  return exportFileName(fileParts(map, file, locale, now), EXTENSION[file.kind]);
}
