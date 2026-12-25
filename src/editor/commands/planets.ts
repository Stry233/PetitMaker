/**
 * The commands over the saved planets with the planet the map stands on, the start question's
 * answer, and the planet editor's session (its start, its leave and its save). Each calls the verb
 * its control calls, so a notice the control raises is raised here too.
 */
import { PLANET_NAME_MAX } from '../../io/save/planet-codec';
import { useEditorStore } from '../../state/store';
import { sessionHasGround } from '../../state/session/planet-canvas';
import { givenNameIssue } from '../review/text-review';
import {
  finishPlanetEditing, leavingLosesWork, openPlanetEditor,
  planetEditingRefusal, sessionPlanetName, stopPlanetEditing,
} from '../planet/planet-editing';
import { duplicatePlanetEntry, removePlanetEntry, renamePlanetEntry, shownPlanetEntries } from '../planet/planet-library';
import { shownPlanetName } from '../planet/planet-names';
import { changePlanet, defaultStart, planetPick, startsOffered, type PlanetChoice } from '../opening/planet-switch';
import { keepsEachMap } from '../opening/map-library';
import { answerStartChoice } from '../greetings/start-choice';
import { NEW_MAP_STARTS } from '../../platform/storage/setting-values';
import type { PlanetStart } from '../../core/model/planet/template';
import { hasCarriableContent } from '../operations/transfer-map';
import { type Command, type CommandResult, type CommandValue, refuse, NO_MAP, NAME_ISSUES } from './types';
import { LIST_CAP, NOT_SAVED, quoted, trimmed, withName } from './library';

const store = () => useEditorStore.getState();

/** `planetPick`'s inputs but for the pick: the saved planets as shown and the planet the map stands on. */
function planetInputs(): Omit<Parameters<typeof planetPick>[0], 'chosenKey'> {
  const { locale, gridState } = store();
  const template = gridState?.template;
  return { entries: shownPlanetEntries(locale), locale, here: template ? { template, name: shownPlanetName(template, locale) } : null };
}

/** The planets the planet window lists, with `chosenKey` picked among them, else the planet the map stands on. */
const planets = (chosenKey: string | null = null) => planetPick({ ...planetInputs(), chosenKey });

const PLANETS_LIST = 'A planet id from planets.list';
/** The name the planet window shows for the planet `id` names. */
const planetShown = (id: string): string | undefined => {
  const { builtin, mine } = planets();
  return [...builtin, ...mine].find((choice) => choice.key === id)?.name;
};
/** The saved planet `id` names, which the planet window lists among the player's own. */
const savedPlanet = (id: CommandValue | undefined) => planets().mine.find((choice) => choice.key === id)?.entry;
const NO_SAVED_PLANET = (id: CommandValue | undefined): string => `No saved planet has the id ${String(id)}; planets.list gives the ids.`;
const shownChoice = ({ key, name }: PlanetChoice): { id: string; name: string } => ({ id: key, name });
const tally = ({ cells, objects }: { cells: number; objects: number }): string => `${cells} terrain cells and ${objects} objects`;

export const PLANET_COMMANDS: readonly Command[] = [
  {
    id: 'planets.list', effect: 'answer', target: 'app', labelKey: 'planet.mine_group',
    description: `Lists the planets as JSON: the built-in ones, the saved ones (at most ${LIST_CAP}) and the id of the planet the map stands on.`,
    args: [],
    invoke() {
      const { builtin, mine, current, chosen } = planets();
      return JSON.stringify({
        current: store().gridState ? chosen.key : null,
        ...(current ? { unsaved: shownChoice(current) } : {}),
        builtin: builtin.map(shownChoice),
        saved: mine.slice(0, LIST_CAP).map(shownChoice),
        ...(mine.length > LIST_CAP ? { omitted: mine.length - LIST_CAP } : {}),
      });
    },
  },
  {
    id: 'planets.rename', effect: 'change', target: 'app', labelKey: 'planet.rename_title',
    description: 'Renames one saved planet. A built-in planet keeps its name.',
    args: [
      { name: 'planet', kind: 'string', shown: planetShown, description: `${PLANETS_LIST}, among the saved ones.` },
      { name: 'name', kind: 'string', description: `The new name, at most ${PLANET_NAME_MAX} characters.` },
    ],
    invoke({ planet, name }) {
      const entry = savedPlanet(planet);
      if (!entry) return refuse(NO_SAVED_PLANET(planet));
      const next = trimmed(name);
      return withName(next, entry.name, 'planet', PLANET_NAME_MAX, () => (
        renamePlanetEntry(entry, next) ? `The planet ${quoted(entry.name)} is now named ${quoted(next)}.` : refuse(NOT_SAVED)
      ));
    },
  },
  {
    id: 'planets.duplicate', effect: 'change', target: 'app', labelKey: 'planet.duplicate',
    description: 'Saves a copy of one saved planet under the copy name, as Duplicate in the planet window does.',
    args: [{ name: 'planet', kind: 'string', shown: planetShown, description: `${PLANETS_LIST}, among the saved ones.` }],
    invoke({ planet }) {
      const entry = savedPlanet(planet);
      if (!entry) return refuse(NO_SAVED_PLANET(planet));
      const copy = duplicatePlanetEntry(entry);
      return copy ? `The copy ${quoted(copy.name)} is saved with the id ${copy.entryId}.` : refuse(NOT_SAVED);
    },
  },
  {
    id: 'planets.remove', effect: 'destroy', target: 'app', labelKey: 'planet.delete',
    description: 'Deletes one saved planet from the library, as Delete in the planet window does once confirmed. A built-in planet stays.',
    args: [{ name: 'planet', kind: 'string', shown: planetShown, description: `${PLANETS_LIST}, among the saved ones.` }],
    invoke({ planet }) {
      const entry = savedPlanet(planet);
      if (!entry) return refuse(NO_SAVED_PLANET(planet));
      return removePlanetEntry(entry) ? `The planet ${quoted(entry.name)} is deleted.` : refuse(NOT_SAVED);
    },
  },
  {
    id: 'planets.switch', effect: 'outward', target: 'app', discardsHistory: true, leftMapKept: keepsEachMap, labelKey: 'modal.new_title',
    description: 'Makes a new map on another planet as the planet window\'s default does: a map holding a build has it brought along, so what fits the new planet comes over and the rest is left behind; a map with nothing built opens the planet from its original terrain where it has one. The planet window closes and the arrival notice says what came along. The new map starts with no undo history, so nothing done before the switch can be undone after it. Where the browser keeps each map (maps.list says so), the map that was open stays in Maps as it was, with its own undo history; where it keeps one map, the new map replaces it and that history is gone for good. Opening a planet from flat ground, or leaving the build behind, is the user\'s own to do in the planet window.',
    args: [
      { name: 'planet', kind: 'string', shown: planetShown, description: `${PLANETS_LIST}: a built-in or a saved one, other than the planet the map stands on.` },
    ],
    current() {
      const { locale, gridState } = store();
      return gridState ? shownPlanetName(gridState.template, locale) : 'no map is open';
    },
    invoke({ planet }) {
      const { builtin, mine } = planets();
      const choice = [...builtin, ...mine].find((c) => c.key === planet);
      if (!choice) return refuse(`No planet has the id ${String(planet)}; planets.list gives the ids.`);
      const pick = planets(choice.key);
      if (pick.startingOver) return refuse(`The map already stands on ${quoted(choice.name)}.`);
      const open = store().gridState;
      const offered = startsOffered({ target: choice.template, startingOver: false, hasBuild: !!open && hasCarriableContent(open) });
      const start = defaultStart(offered, store().newMapStart);
      return new Promise<CommandResult>((resolve) => {
        const started = changePlanet(pick.target, start, (end) => {
          if (end === 'failed') {
            resolve(refuse('The switch failed and the open map stands as it was.'));
          } else if (store().gridState?.template.id !== choice.template.id) {
            resolve(start === 'carry'
              ? `The build was carried towards ${quoted(choice.name)}, and it changes what stands under a landmark there, so the planet opens once the user has chosen in the repair window.`
              : `${quoted(choice.name)}'s original terrain needs the repair, so the planet opens once the user has chosen in the repair window.`);
          } else if (end?.carried) {
            resolve(`A new map stands on ${quoted(choice.name)}. Brought along: ${tally(end.moved)}; left behind: ${tally(end.dropped)}. ${leftBehind()}`);
          } else {
            const from = start === 'original' ? ', opened from its original terrain,' : '';
            resolve(`A new map stands on ${quoted(choice.name)}${from} with nothing brought along. ${leftBehind()}`);
          }
        });
        if (!started) resolve(refuse('A planet switch is already under way.'));
      });
    },
  },
  {
    id: 'planets.first_start', effect: 'outward', target: 'map', labelKey: 'planet.start_question_title',
    description: 'Answers the start question the editor asks once per browser: the open map, which holds no build, opens afresh on the same planet from its original terrain or from flat ground, and every new map starts that way from then on. It runs only while that question is on screen.',
    args: [{ name: 'value', kind: 'enum', values: NEW_MAP_STARTS, description: 'How the map starts.', labels: { original: 'planet.start_original', flat: 'planet.start_flat' } }],
    invoke({ value }) {
      if (!answerStartChoice(value as PlanetStart)) return refuse('The start question is not on screen; it is asked once per browser, after the welcome tips.');
      return value === 'original' ? 'The map opens from its planet\'s original terrain, as new maps will.' : 'The map opens from flat ground, as new maps will.';
    },
  },
];

/** What a finished switch says of the map that was open and of the history, as this browser keeps maps. */
function leftBehind(): string {
  return keepsEachMap()
    ? 'The map that was open stays in Maps as it was, with its undo history; the new map starts with none.'
    : 'It replaced the map that was open, whose undo history is gone.';
}

const NO_PLANET_SESSION = 'No planet is being edited; planet.edit opens the planet editor.';

const EDIT_REFUSALS: Readonly<Record<NonNullable<ReturnType<typeof planetEditingRefusal>>, string>> = {
  'no-map': NO_MAP,
  session: 'A planet is already being edited; planet.finish saves it and planet.leave leaves it.',
  note: 'A note is waiting for its discard question to be answered first.',
  tour: 'The welcome tips are running; the planet editor opens once they end.',
  job: 'The assistant is working on the map; the planet editor opens once its job ends.',
};

/** The planet editor's session over the map: the start the planet window's Edit shape and New planet
 *  press, and the nameplate's Back and Done. They act on the map, which the session sets aside. */
export const PLANET_SESSION_COMMANDS: readonly Command[] = [
  {
    id: 'planet.edit', effect: 'change', target: 'map', labelKey: 'planet.edit',
    description: 'Opens the planet editor, as Edit shape and New planet do in the planet window: on a saved planet, or on an empty sea for a new one. The map that was open is set aside and comes back unchanged when the session ends.',
    args: [{ name: 'planet', kind: 'string', optional: true, shown: planetShown, description: `${PLANETS_LIST}, among the saved ones. Left out, a new planet is started.` }],
    invoke({ planet }) {
      const { builtin, mine } = planets();
      const choice = planet === undefined ? null : [...builtin, ...mine].find((c) => c.key === planet);
      if (choice === undefined) return refuse(`No planet has the id ${String(planet)}; planets.list gives the ids.`);
      if (choice && !choice.entry) return refuse(`${quoted(choice.name)} is a built-in planet, whose shape is fixed; only a saved planet or a new one opens in the planet editor.`);
      const refusal = planetEditingRefusal();
      if (refusal) return refuse(EDIT_REFUSALS[refusal]);
      if (!openPlanetEditor(choice?.entry ?? null)) return refuse('The planet editor did not open.');
      return choice ? `The planet editor is open on ${quoted(choice.name)}; the map that was open waits behind it.`
        : 'The planet editor is open on a new planet; the map that was open waits behind it.';
    },
  },
  {
    id: 'planet.leave', effect: 'destroy', target: 'map', labelKey: 'planet.back',
    description: 'Leaves the planet editor without saving the planet, as its Back does, and brings back the map that was open. A planet with changes, or one read from a video and not yet saved, is left only with discard, which throws that work away for good.',
    args: [{ name: 'discard', kind: 'boolean', optional: true, description: 'True to leave a planet whose changes would be lost; left out, such a planet stays open.' }],
    invoke({ discard }) {
      if (!store().planetSession) return refuse(NO_PLANET_SESSION);
      const loses = leavingLosesWork();
      if (!stopPlanetEditing({ discard: discard === true })) {
        return refuse('The planet has changes that leaving would discard, so it stays open; planet.finish saves it, and discard: true leaves without saving.');
      }
      return loses ? 'The planet editor was left and its unsaved planet discarded; the map that was open is back.'
        : 'The planet editor was left; the map that was open is back.';
    },
  },
  {
    id: 'planet.finish', effect: 'change', target: 'map', labelKey: 'planet.done',
    description: 'Saves the planet being edited to the saved planets, as Done does, and brings back the map that was open. A planet opened from a saved one replaces it unless copy is true.',
    args: [
      { name: 'name', kind: 'string', optional: true, description: `The planet's name, at most ${PLANET_NAME_MAX} characters. Left out, it keeps the name the nameplate shows.` },
      { name: 'copy', kind: 'boolean', optional: true, description: 'True to save a planet opened from a saved one as a new planet beside it.' },
    ],
    current: () => (store().planetSession ? sessionPlanetName() : ''),
    invoke({ name, copy }) {
      if (!store().planetSession) return refuse(NO_PLANET_SESSION);
      if (!sessionHasGround(store().gridState)) return refuse('The planet has no ground yet, so there is nothing to save.');
      const shown = sessionPlanetName();
      const named = name === undefined ? shown : trimmed(name);
      if (!named) return refuse('name must not be blank; leave it out to keep the name shown.');
      if (named.length > PLANET_NAME_MAX) return refuse(`name must be at most ${PLANET_NAME_MAX} characters.`);
      const save = (): CommandResult => {
        const result = finishPlanetEditing(named, copy === true);
        if (result.ok) return `The planet was saved as ${quoted(named)}; the map that was open is back.`;
        return refuse(result.reason === 'quota' ? NOT_SAVED : 'The planet could not be saved and is still open.');
      };
      // A name its field's check approved is saved within the press, as Done saves it.
      const check = givenNameIssue(named, shown, 'planet');
      return check === null ? save() : check.then((issue) => (issue === null ? save() : refuse(NAME_ISSUES[issue])));
    },
  },
];
