// @vitest-environment jsdom
/** The names of the files a map hands out: the map's approved title, in a form every platform takes,
 *  and the earlier names for a map without one. */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { workingMap } from '../../_support/stored-maps';
import { mapFileName, type MapFile } from '../../../editor/export/map-file-name';
import { __resetTextVerdicts, recordTextVerdict } from '../../../state/text-check/text-verdicts';

const AT = 1_766_400_000_000;
const FILES: readonly MapFile[] = [
  { kind: 'map' }, { kind: 'picture' }, { kind: 'picture', range: { from: 'B2', to: 'D4' } },
  { kind: 'workbook' }, { kind: 'terrain-picture' }, { kind: 'still' },
];
/** The six names of a map titled `title`, whose title the check answered `approved` for (no answer when undefined). */
function names(title: string | undefined, approved?: boolean): string[] {
  const map = workingMap(title);
  if (title === undefined) delete map.notes;
  else if (approved !== undefined) recordTextVerdict(title.trim(), approved);
  return FILES.map((file) => mapFileName(map, file, 'en', AT));
}
const EARLIER = [
  `petitmaker-hexia-${AT}.json`, `petitmaker-${AT}.png`, `petitmaker-${AT}.png`,
  'petitmaker-Hexia-map.xlsx', 'petitmaker-Hexia-terrain.png', `petitmaker-3d-${AT}.png`,
];

beforeEach(() => { __resetTextVerdicts(); });

describe('the names of a map\'s files', () => {
  spec('FILE-56', 'names every file of a map after its approved title', () => {
    expect(names('Harbour town', true)).toEqual([
      'petitmaker-Harbour-town.json', 'petitmaker-Harbour-town.png', 'petitmaker-Harbour-town-B2-D4.png',
      'petitmaker-Harbour-town-map.xlsx', 'petitmaker-Harbour-town-terrain.png', 'petitmaker-Harbour-town-3d.png',
    ]);
  });

  spec('FILE-56', 'keeps a title\'s letters in any script, with the marks they carry', () => {
    expect(names('海边小镇', true)[0]).toBe('petitmaker-海边小镇.json');
    expect(names('เมืองท่าเรือ', true)[0]).toBe('petitmaker-เมืองท่าเรือ.json');
    expect(names('  Été à Hexia  ', true)[0]).toBe('petitmaker-Été-à-Hexia.json');
  });

  spec('FILE-56', 'writes one hyphen for each run of characters a file name cannot hold', () => {
    const name = names('a/b\\c:d*e?"f<g>h|i. ', true)[0]!;
    expect(name).toBe('petitmaker-a-b-c-d-e-f-g-h-i.json');
    expect(name).not.toMatch(/[\\/:*?"<>|\u0000-\u001f]/);
    expect(names('CON', true)[0]).toBe('petitmaker-CON.json');
  });

  spec('FILE-56', 'keeps the earlier names for a map without a title, with one not approved and with one of no letter or digit', () => {
    expect(names(undefined)).toEqual(EARLIER);
    expect(names('Harbour town')).toEqual(EARLIER);
    expect(names('Harbour town', false)).toEqual(EARLIER);
    expect(names('🌊 ~ 🌊', true)).toEqual(EARLIER);
  });
});
