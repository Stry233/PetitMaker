/** Changing the open planet, from its original terrain, from flat ground or with the build carried
 *  across: what Change Planet offers and what its main action does, and the switch itself
 *  (`changePlanet`), run once at a time, which closes the window and announces the arrival for every
 *  caller. */
import type { MapTemplate } from '../../core/model/types';
import { hasOriginalTerrain, type PlanetStart } from '../../core/model/planet/template';
import type { Locale } from '../../core/model/locale';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { MAP_LIST } from '../../config/maps';
import { translate } from '../../i18n/context';
import { onAfterPaint } from '../../platform/async/after-paint';
import { showToast } from '../../platform/channels/toast-bus';
import { planetEntryFor, type PlanetEntry } from '../planet/planet-library';
import { shownPlanetName } from '../planet/planet-names';
import { useEditorStore } from '../../state/store';
import { clearUnderLandmarks } from '../../tools/repair';
import { cloneGridState } from '../../core/model/grid-model';
import { announceArrival, transferArrival } from './arrival';
import { currentEditor, editorPort, type EditorPort } from '../live/context';
import { landRepairNow, openThroughRepair } from './landmark-repair';
import { newMap, transferMap, type TransferOutcome } from '../operations';

/** What carrying the build reported, or null where the planet started over. */
type PlanetChange = TransferOutcome | null;

/** A way a map starts on the planet chosen: from its original terrain, from flat ground, or with the
 *  current build carried across. */
export type StartChoice = PlanetStart | 'carry';

/** The editor's port with a map from elsewhere, carried or laid from a planet's own terrain, opened as
 *  any loaded map is: through the load's repair and its gate (`opening/landmark-repair.ts:openThroughRepair`). */
const gatedPort: EditorPort = {
  ...editorPort,
  installLoaded: (state, registry) => {
    // The map before the clearance, for Export first: its cells and objects copied, the rest shared.
    const asCarried = { ...state, ...cloneGridState(state) };
    const { report } = clearUnderLandmarks(state, registry);
    openThroughRepair(report, state, () => editorPort.installLoaded(state, registry), { kind: 'map', state: asCarried });
  },
};

/** Opens `target` afresh from its original terrain or from flat ground, as `start` asks: what a
 *  fresh start of Change Planet opens and what the page opens first. */
export function openFresh(target: string | MapTemplate, start: PlanetStart): void {
  if (start === 'original') newMap(gatedPort, target, 'original');
  else newMap(editorPort, target);
}

/** Opens `target` as `start` asks, carrying the build where it asks and there is one, and puts the
 *  armed tool down. */
export function switchPlanet(target: string | MapTemplate, start: StartChoice): PlanetChange {
  const kit = start === 'carry' ? currentEditor() : null;
  const outcome = kit ? transferMap(gatedPort, kit, { target, carry: true }) : null;
  if (!outcome) openFresh(target, start === 'original' ? 'original' : 'flat');
  useEditorStore.getState().setEditMode({ mode: null });
  return outcome;
}

/** The ways a map can start on `target`, in the order the window shows them: its original terrain
 *  where it has terrain beyond its base, flat ground always, and the build where the map holds one
 *  and `target` is another planet. */
export function startsOffered(f: { target: MapTemplate; startingOver: boolean; hasBuild: boolean }): StartChoice[] {
  return [
    ...(hasOriginalTerrain(f.target) ? ['original' as const] : []),
    'flat',
    ...(f.hasBuild && !f.startingOver ? ['carry' as const] : []),
  ];
}

/** The way chosen when the start step opens: the build where it can come along, else `preferred`
 *  (Settings' start for new maps) where offered, else the original terrain, else flat ground. */
export function defaultStart(offered: readonly StartChoice[], preferred: PlanetStart): StartChoice {
  if (offered.includes('carry')) return 'carry';
  if (offered.includes(preferred)) return preferred;
  return offered.includes('original') ? 'original' : 'flat';
}

/** One planet the window can choose: a built-in by its template id, a saved one by its entry id, and an
 *  unsaved current planet by its template id with no entry. */
export interface PlanetChoice { key: string; name: string; template: MapTemplate; entry: PlanetEntry | null }

/** The planets the window lists: the built-ins in their order, then My planets. */
function planetChoices(entries: readonly PlanetEntry[], locale: Locale): { builtin: PlanetChoice[]; mine: PlanetChoice[] } {
  return {
    builtin: MAP_LIST.map((template) => ({ key: template.id, name: shownPlanetName(template, locale), template, entry: null })),
    mine: entries.map((entry) => ({ key: entry.entryId, name: entry.name, template: entry.template, entry })),
  };
}

/** What the window reads to know what a switch would do. */
interface PickInputs {
  /** The library's entries as shown. */
  entries: readonly PlanetEntry[];
  locale: Locale;
  /** The planet the map stands on, and its shown name. */
  here: { template: MapTemplate; name: string } | null;
  /** The visitor's pick, null for the planet the map stands on. */
  chosenKey: string | null;
}

interface PlanetPick {
  /** The row for the planet the map stands on where neither list holds it: its saved shape was
   *  edited or deleted, or saving it failed. It still gets its row, so it can be started over. */
  current: PlanetChoice | undefined;
  builtin: PlanetChoice[];
  mine: PlanetChoice[];
  /** The pick, else the planet the map stands on, else the first built-in. */
  chosen: PlanetChoice;
  /** The pick is the planet the map stands on: the switch starts it over. */
  startingOver: boolean;
  /** What the switch opens: a built-in by its id, any other planet by its template, which no id lookup can find. */
  target: string | MapTemplate;
}

export function planetPick({ entries, locale, here, chosenKey }: PickInputs): PlanetPick {
  const choices = planetChoices(entries, locale);
  const hereId = here?.template.id;
  const listed = [...choices.builtin, ...choices.mine].some((c) => c.template.id === hereId);
  const current: PlanetChoice | undefined = listed || !here
    ? undefined
    : { key: here.template.id, name: here.name, template: here.template, entry: null };
  const all = [...(current ? [current] : []), ...choices.builtin, ...choices.mine];
  // A copy shares its original's template id; the entry that names the map's planet is the current one.
  const hereEntryId = here ? planetEntryFor(here.template)?.entryId : undefined;
  const currentChoice = all.find((c) => c.entry !== null && c.entry.entryId === hereEntryId) ?? all.find((c) => c.template.id === hereId);
  const chosen = all.find((c) => c.key === chosenKey) ?? currentChoice ?? choices.builtin[0]!;
  return {
    current, ...choices, chosen,
    startingOver: chosen.template.id === hereId,
    target: isCustomTemplate(chosen.template) ? chosen.template : chosen.key,
  };
}

/** Where the window stands: choosing the planet, or choosing how the map starts on it. */
export type SwitchStep = 'pick' | 'start';

/** What the window's footer offers on `step`: the main action's verb (a new map on the pick where
 *  the browser keeps the map being left (`keeps`), else switch to the pick or start it over, or go
 *  on to the ways to start where `offered` holds more than one), whether it is unavailable (the same
 *  planet again for a map with nothing on it where flat ground is the planet's one start), and
 *  whether Export first stands beside it, which it does on every step whose press makes the map. */
export function switchFooter(f: {
  step: SwitchStep; offered: readonly StartChoice[]; startingOver: boolean; hasBuild: boolean; keeps?: boolean;
}): {
  verb: 'new' | 'switch' | 'start-over' | 'next'; disabled: boolean; exportFirst: boolean;
} {
  const asks = f.step === 'pick' && f.offered.length > 1;
  return {
    verb: asks ? 'next' : f.keeps ? 'new' : f.startingOver ? 'start-over' : 'switch',
    disabled: !asks && f.step === 'pick' && f.startingOver && !f.hasBuild,
    exportFirst: !asks,
  };
}

/** How a switch ended: what its carry reported, null where the planet started over, or that it threw. */
type PlanetSwitchEnd = PlanetChange | 'failed';

/**
 * Moves the map to `target`, started as `start` asks, as Change Planet's main action and
 * `planets.switch` both do, one switch at a time, after the busy state paints, since the replay takes
 * the thread. A switch that ran closes Change Planet and announces the arrival (`opening/arrival.ts`) to
 * whichever surface says it; one that throws leaves the visitor where they were with the window
 * working, and says so. `settled` hears how it ended. False when a switch is already under way.
 */
export function changePlanet(target: string | MapTemplate, start: StartChoice, settled?: (end: PlanetSwitchEnd) => void): boolean {
  const store = useEditorStore.getState();
  if (store.planetSwitching) return false;
  store.setPlanetSwitching(true);
  onAfterPaint(function settle() {
    // A repair still landing lands whole first, so the build carried, and the map left, are whole.
    const waited = landRepairNow();
    if (waited) { void waited.then(settle); return; }
    let end: PlanetSwitchEnd = 'failed';
    try {
      end = switchPlanet(target, start);
    } catch (error) {
      console.error('[planet] switch failed', error);
      showToast(translate('planet.switch_failed'), 'error');
    } finally {
      useEditorStore.getState().setPlanetSwitching(false);
    }
    if (end !== 'failed') {
      useEditorStore.getState().setModal('newProject', false);
      announceArrival(transferArrival(end));
    }
    settled?.(end);
  });
  return true;
}
