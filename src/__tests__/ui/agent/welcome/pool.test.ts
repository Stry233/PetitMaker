/** The pool of recommended tasks: what each row says in every language, and which maps it is offered on. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MAP } from '../../../../config/maps/index';
import { NEIGHBORS } from '../../../../config/neighbors';
import { ANCHOR_LANDMARK, LANDMARKS } from '../../../../core/game/profile';
import { GRASS_ZONE, isSandZone } from '../../../../core/game/zones';
import { LOCALES } from '../../../../core/model/locale';
import { createGridState } from '../../../../core/model/planet/template';
import type { GridState } from '../../../../core/model/types';
import { localizedName, translateFor } from '../../../../i18n/context';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { kindPicture, taskPicture, warmPictures } from '../../../../ui/agent/welcome/task-pictures';
import { TASK_POOL, offeredOn, taskNames } from '../../../../ui/agent/welcome/tasks';

const CENTRE = ANCHOR_LANDMARK!.id;
const STATION = LANDMARKS.find((landmark) => !landmark.anchor)!.id;

const orderIn = (locale: (typeof LOCALES)[number], task: (typeof TASK_POOL)[number]) => translateFor(locale, task.orderKey, taskNames(locale));
const offered = (map: GridState) => TASK_POOL.filter((task) => offeredOn(task, map)).map((task) => task.id);
/** The tasks whose English order carries `name`. */
const naming = (name: string) => TASK_POOL.filter((task) => orderIn('en', task).includes(name)).map((task) => task.id);

/** The default planet without the landmark `id`. */
function without(id: string): GridState {
  const map = createGridState(DEFAULT_MAP);
  map.objects.delete(id);
  return map;
}

describe('the pool of recommended tasks', () => {
  it('gives every task an order and a note of its own in every language', () => {
    for (const locale of LOCALES) {
      const orders = TASK_POOL.map((task) => orderIn(locale, task));
      const notes = TASK_POOL.map((task) => translateFor(locale, task.noteKey));
      for (const line of [...orders, ...notes]) {
        expect(line).not.toBe('');
        expect(line).not.toMatch(/[{}]|agent\.welcome/);
      }
      expect(new Set(orders).size).toBe(TASK_POOL.length);
      expect(new Set(notes).size).toBe(TASK_POOL.length);
    }
  });

  it('pictures every task and every kind of proposal in the 2D view and in the 3D view, each with a file of its own', () => {
    const pictures = (['2d', '3d'] as const).flatMap((view) => [
      ...TASK_POOL.map((task) => taskPicture(task.id, view)),
      ...(['lane', 'pond', 'bridge', 'grove'] as const).map((kind) => kindPicture(kind, view)),
    ]);
    expect(new Set(pictures).size).toBe(2 * (TASK_POOL.length + 4));
    for (const picture of pictures) expect(existsSync(join(process.cwd(), picture))).toBe(true);
  });

  it('fetches ahead only pictures of the view the map is in', () => {
    for (const view of ['2d', '3d'] as const) {
      const ofView = TASK_POOL.map((task) => taskPicture(task.id, view));
      expect(warmPictures(view).length).toBeGreaterThan(0);
      for (const picture of warmPictures(view)) expect(ofView).toContain(picture);
    }
  });

  it('names the centre, the station and the resident as the game does in every language', () => {
    const resident = NEIGHBORS.find((neighbour) => neighbour.id === 'msafiri')!;
    const fixed = [getCatalogItem(CENTRE)!.name, getCatalogItem(STATION)!.name, resident.name];
    for (const name of fixed) {
      const tasks = TASK_POOL.filter((task) => orderIn('en', task).includes(localizedName(name, 'en')));
      expect(tasks.length).toBeGreaterThan(0);
      for (const locale of LOCALES) {
        for (const task of tasks) expect(orderIn(locale, task)).toContain(localizedName(name, locale));
      }
    }
  });

  it('offers every task on a planet that has its centre, its station and a shore', () => {
    expect(offered(createGridState(DEFAULT_MAP))).toEqual(TASK_POOL.map((task) => task.id));
  });

  it('offers no task whose order names a place the open planet lacks', () => {
    for (const id of [CENTRE, STATION]) {
      const named = naming(localizedName(getCatalogItem(id)!.name, 'en'));
      expect(named.length).toBeGreaterThan(0);
      const left = offered(without(id));
      expect(left.filter((task) => named.includes(task))).toEqual([]);
      expect(left).toHaveLength(TASK_POOL.length - named.length);
    }
    const inland = createGridState(DEFAULT_MAP);
    for (const row of inland.cells) for (const cell of row) if (isSandZone(cell.zone)) cell.zone = GRASS_ZONE;
    const village = TASK_POOL.find((task) => task.orderKey === 'agent.welcome_sample_village')!;
    expect(offeredOn(village, inland)).toBe(false);
  });
});
