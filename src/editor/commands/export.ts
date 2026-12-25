/** The commands over the save-and-share window's choices that are not a switch of `app.export_image`
 *  or `app.export_json`. Each runs the verb its control runs; none starts a download. */
import { NOTE_LIMITS } from '../../core/model/notes';
import { noteAttribution } from '../../state/map/notes-attribution';
import { translate } from '../../i18n/context';
import { useEditorStore } from '../../state/store';
import { selectedVersion, versionStore } from '../live/stylize-versions';
import { MAX_SHOTS } from '../../view/map3d/capture/shot-list';
import { addExportShot, exportShots, removeExportShot } from '../export/picture/shots';
import { beginShareRange, chooseShareScope, confirmShareRange } from '../export/share-range';
import { paintsRegion } from '../../state/editing/region';
import { designNotesTexts } from '../../core/model/design-notes';
import { designNotesUnanswered, textVerdictKnown } from '../../state/text-check/text-verdicts';
import { retryDesignNotes } from '../review/edition-review';
import { type Command, refuse, NO_MAP } from './types';

const store = () => useEditorStore.getState();

const NOTE_FIELDS = ['title', 'description'] as const;

/** What the share range chooses: the whole map or a part of it. */
const SCOPES = ['whole', 'part'] as const;
/** The chosen range by its labels, as typed. */
const rangeWords = () => `from ${JSON.stringify(store().shareRange.from)} to ${JSON.stringify(store().shareRange.to)}`;

/** The value naming the map's own picture where a take's id would stand. */
const ORIGINAL = 'original';
const takeCalled = (id: string) => versionStore.getState().versions.find((version) => version.id === id);
/** A take as the shelf names it. */
const shownTake = (id: string): string | undefined => {
  if (id === ORIGINAL) return translate('stylize.original');
  const take = takeCalled(id);
  return take ? translate('stylize.version_label', { n: take.no }) : undefined;
};
const takeIds = (): string => versionStore.getState().versions.map((version) => version.id).join(', ') || 'none';

export const EXPORT_COMMANDS: readonly Command[] = [
  {
    id: 'share.range_scope', effect: 'change', target: 'app', labelKey: 'export.range_title',
    description: 'Chooses whether the save-and-share window exports the whole map or a range of its load regions. A range chosen with no labels set starts as the map\'s first and last region.',
    args: [{ name: 'scope', kind: 'enum', values: SCOPES, labels: { whole: 'export.range_whole', part: 'export.range_part' }, description: 'The whole map, or a part of it named by share.range_set.' }],
    current: () => (store().shareRange.part ? 'part' : 'whole'),
    invoke({ scope }) {
      chooseShareScope(scope === 'part');
      return scope === 'part' ? `The range is ${rangeWords()}.` : 'The whole map is exported.';
    },
  },
  {
    id: 'share.range_set', effect: 'change', target: 'app', labelKey: 'export.excel_from',
    description: 'Chooses a range of load regions for the save-and-share window to export, by its first and last region\'s labels as the map shows them (a row letter, then a column number). Both labels are needed: a label the map has no region for, an empty one included, refuses the export.',
    args: [
      { name: 'from', kind: 'string', description: 'The first region\'s label.' },
      { name: 'to', kind: 'string', description: 'The last region\'s label.' },
    ],
    current: () => (store().shareRange.part ? rangeWords() : 'the whole map'),
    invoke({ from, to }) {
      store().setShareRange({ part: true, from: String(from), to: String(to) });
      return 'The share range is set.';
    },
  },
  {
    id: 'share.range_pick', effect: 'change', target: 'map', labelKey: 'export.range_pick',
    description: 'Folds the save-and-share window away and starts framing its range on the map with a rectangle that covers whole load regions; share.range_done takes the frame back to the window.',
    args: [],
    current: () => (paintsRegion(store(), 'share') ? 'framing' : 'not framing'),
    invoke() {
      if (!store().gridState) return refuse(NO_MAP);
      if (!store().modals.share) return refuse('The save-and-share window is not open.');
      return beginShareRange() ? 'The range is being framed on the map.' : refuse('The range cannot be framed now.');
    },
  },
  {
    id: 'share.range_done', effect: 'change', target: 'map', labelKey: 'generate.scope_done',
    description: 'Ends framing the save-and-share range: the framed load regions become the range chosen, nothing framed chooses the whole map, and the window comes back.',
    args: [],
    invoke() {
      return confirmShareRange() ? (store().shareRange.part ? `The range is ${rangeWords()}.` : 'The whole map is exported.') : refuse('No range is being framed.');
    },
  },
  {
    id: 'map.notes', effect: 'change', target: 'map', labelKey: 'export.json_notes',
    description: 'Sets the map\'s title and description, the words its share picture, save file and share code carry. The title is the map\'s one name: once the text check has passed it, it names the map on its card in Maps, on the browser tab and in the names of its exported files. A field left out stays as it is and an empty one is cleared; the words are checked before they are shown or exported.',
    args: NOTE_FIELDS.map((name) => ({
      name, kind: 'string', optional: true, description: `The ${name}, cut to ${NOTE_LIMITS[name]} characters.`,
    })),
    current() {
      const { title = '', description = '' } = store().gridState?.notes ?? {};
      return `title: ${JSON.stringify(title)}, description: ${JSON.stringify(description)}`;
    },
    invoke(args) {
      const map = store().gridState;
      if (!map) return refuse(NO_MAP);
      const held = noteAttribution(map);
      // A map read from a picture keeps that picture's words until it has changed enough.
      const locked = NOTE_FIELDS.find((name) => held[`${name}Locked`] && args[name] !== undefined && args[name] !== held.notes[name]);
      if (locked) return refuse(`The ${locked} is the imported picture's own and cannot be changed yet.`);
      const given = Object.fromEntries(NOTE_FIELDS.flatMap((name) => (args[name] === undefined ? [] : [[name, String(args[name])]])));
      store().setMapNotes({ ...held.notes, ...given });
      return 'The map\'s title and description are set.';
    },
  },
  {
    id: 'map.design_notes_remove', effect: 'change', target: 'map', labelKey: 'agent.design_notes_remove',
    description: 'Removes the design notes the map was opened with, the orders its sharer gave an assistant and that assistant\'s closing words: they leave this map for good, and no later order to the assistant carries them. The file, picture or link the map came from is unchanged.',
    args: [],
    current: () => (store().gridState?.designNotes ? `design notes of ${store().gridState!.designNotes!.jobs.length} job(s)` : 'no design notes'),
    invoke() {
      const map = store().gridState;
      if (!map) return refuse(NO_MAP);
      if (!map.designNotes) return refuse('This map holds no design notes.');
      store().removeDesignNotes();
      return 'The design notes are removed from the map.';
    },
  },
  {
    id: 'map.design_notes_check', effect: 'change', target: 'map', labelKey: 'export.review.retry',
    description: 'Has the on-device text check read again the design notes the map was opened with, after a check that could not finish reading them. Notes the check approves are shown in the assistant\'s panel; refused notes never are.',
    args: [],
    current: () => (designNotesUnanswered(store().gridState) ? 'the check could not finish reading the notes' : 'nothing to read again'),
    async invoke() {
      const map = store().gridState;
      if (!map) return refuse(NO_MAP);
      if (!designNotesUnanswered(map)) return refuse('The check has nothing to read again on this map.');
      // The reply is of the notes that were checked, whatever map is open once the check ends.
      const texts = designNotesTexts(map.designNotes);
      await retryDesignNotes();
      return texts.every(textVerdictKnown) ? 'The check has read the design notes.' : 'The check could not finish reading the design notes.';
    },
  },
  {
    id: 'export.illustration', effect: 'change', target: 'app', labelKey: 'stylize.entry',
    description: 'Chooses the picture of the map the share picture carries: one of this session\'s illustration takes, or the map as drawn. Takes are made in the Map illustration window, and a map edit or another map opened in the tab retires them.',
    args: [{ name: 'version', kind: 'string', shown: shownTake, description: `A take's id, or ${ORIGINAL} for the map as drawn.` }],
    current: () => selectedVersion()?.id ?? ORIGINAL,
    invoke({ version }) {
      const id = String(version);
      if (id !== ORIGINAL && !takeCalled(id)) return refuse(`No illustration take is called ${id}; the takes are: ${takeIds()}.`);
      versionStore.select(id === ORIGINAL ? null : id);
      return id === ORIGINAL ? 'The share picture carries the map as drawn.' : `The share picture carries take ${id}.`;
    },
  },
  {
    id: 'export.illustration_retire', effect: 'change', target: 'app', labelKey: 'stylize.retire',
    description: 'Removes one illustration take from this session\'s shelf; a take chosen for the share picture gives way to the map as drawn.',
    args: [{ name: 'version', kind: 'string', shown: shownTake, description: 'The take\'s id.' }],
    invoke({ version }) {
      const id = String(version);
      if (!takeCalled(id)) return refuse(`No illustration take is called ${id}; the takes are: ${takeIds()}.`);
      versionStore.retire(id);
      return `Take ${id} is removed.`;
    },
  },
  {
    id: 'export.shot_add', effect: 'change', target: 'app', labelKey: 'export.shot_add',
    description: 'Adds one 3D thumbnail to the share picture\'s 3D card.',
    args: [],
    current: () => exportShots().length,
    invoke() {
      if (!store().gridState) return refuse(NO_MAP);
      if (!addExportShot()) return refuse(`The 3D card holds at most ${MAX_SHOTS} thumbnails.`);
      return `The 3D card now holds ${exportShots().length} thumbnails.`;
    },
  },
  {
    id: 'export.shot_remove', effect: 'change', target: 'app', labelKey: 'export.shot_delete',
    description: 'Removes one 3D thumbnail from the share picture\'s 3D card; the last one stays.',
    args: [{ name: 'index', kind: 'number', integer: true, min: 0, max: MAX_SHOTS - 1, description: 'The thumbnail\'s place in the row, the first being 0.' }],
    current: () => exportShots().length,
    invoke({ index }) {
      if (!store().gridState) return refuse(NO_MAP);
      if (!removeExportShot(Number(index))) return refuse('The 3D card has no such thumbnail, or it is the only one left.');
      return `The 3D card now holds ${exportShots().length} thumbnails.`;
    },
  },
];
