/**
 * The commands behind the settings and switches no key runs: the Settings window's choices, the
 * regional load switch, a planet session's review switch, the assistant panel's place, the view's
 * turn buttons, immersive mode, installing the app, the welcome tips and the Keyboard window's style
 * and reset. Each calls the setter or verb its control calls. A `destroy` command stands here so its
 * control and any other caller run one body; which callers may run it is each caller's policy.
 */
import { isChunkLoadEnforced } from '../../core/model/load';
import { translate } from '../../i18n/context';
import { resetUnfinishedCopy } from '../../i18n/terms/host-copy';
import type { I18nKey } from '../../i18n/keys';
import { SUPPORTS_ASSISTANT } from '../../platform/build/edition';
import { installMayArrive, installWay, onInstallWayChange, openInstallDialog, type HomeScreenSteps } from '../../platform/device/install/app-install';
import { fullscreenAvailable, isFullscreen, isInstalledApp, setImmersive } from '../../platform/device/fullscreen';
import { showToast } from '../../platform/channels/toast-bus';
import { normalizeCombo } from '../../platform/input/combo';
import { DOCK_SIDES, NEW_MAP_STARTS, QUALITIES_3D, type DockSide, type Quality3d } from '../../platform/storage/setting-values';
import type { PlanetStart } from '../../core/model/planet/template';
import { FARM_PLOTS, type PlanetLevelSetting } from '../../core/game/profile';
import { mapHeld } from '../../state/session/frame-pose';
import { parseKeybinds } from '../../io/save/keymap-codec';
import { META_BY_ID, PRESETS } from '../../state/keymap/registry';
import type { RebindResult } from '../../state/keymap/rebind';
import { detectPreset } from '../../state/keymap/resolve';
import { useKeybinds } from '../../state/keymap/store';
import { TOOLBAR_CONTEXTS, toolbarContextOf, type ToolbarContext } from '../../state/keymap/toolbar';
import { tourOpenable } from '../../state/slices/tour';
import { useEditorStore } from '../../state/store';
import { host } from '../host/host';
import { resetLocalData } from '../settings/local-reset';
import { startTour } from '../greetings/tour';
import { choice, toggle } from './app';
import { type Command, type CommandArg, refuse, NO_MAP } from './types';

const store = () => useEditorStore.getState();

/** `command`, refused with the reason `barred` gives for its arguments, before anything is written. */
function unless(command: Command, barred: (args: Parameters<Command['invoke']>[0]) => string | null): Command {
  return {
    ...command,
    invoke(args, ctx) {
      const reason = barred(args);
      return reason === null ? command.invoke(args, ctx) : refuse(reason);
    },
  };
}

const NO_ASSISTANT = 'This edition has no assistant.';
const noAssistant = (): string | null => (SUPPORTS_ASSISTANT ? null : NO_ASSISTANT);

const TURNS = { left: -1, right: 1 } as const;
const TURN_DIRECTIONS = Object.keys(TURNS) as (keyof typeof TURNS)[];

/** The steps through the browser's own menu, where the page is installed without a dialog the page
 *  can open: the Share menu on iPhone and iPad, the browser menu on HarmonyOS and Android. */
const INSTALL_STEPS: Readonly<Record<HomeScreenSteps, I18nKey>> = { share: 'install.steps', menu: 'install.steps_menu', android: 'install.steps_android' };
const showInstallSteps = (steps: HomeScreenSteps): string => {
  showToast(translate(INSTALL_STEPS[steps]), 'info');
  return 'The steps to add the app to the home screen through the browser\'s menu are shown.';
};

const PRESET_IDS: readonly string[] = PRESETS.map((preset) => preset.id);
const PRESET_LABELS: Readonly<Partial<Record<string, I18nKey>>> = Object.fromEntries(PRESETS.map((preset) => [preset.id, preset.labelKey]));

/** A command the keymap gives a key to. */
const KEYED_COMMAND_ARG = {
  name: 'command', kind: 'string', description: 'The id of a command with a key, as help.key_bindings lists them.',
} as const satisfies CommandArg;
const NO_KEYED_COMMAND = 'No command with a key has that id; help.key_bindings lists them.';

/** The toolbar whose keys a rebind reads. */
const TOOLBAR_ARG = {
  name: 'toolbar', kind: 'enum', values: TOOLBAR_CONTEXTS, optional: true,
  description: 'The toolbar whose keys it reads, where a command has a key per toolbar; left out, the toolbar on screen.',
} as const satisfies CommandArg;
const toolbarOf = (toolbar: unknown): ToolbarContext => (toolbar === undefined ? toolbarContextOf(store()) : toolbar as ToolbarContext);

const REBIND_REFUSALS = {
  'no-key': 'That names no key.',
  'unbindable-key': 'The browser or the system takes that key, so no command can sit on it.',
  'reserved-combo': 'That combination is the shifted twin of an interface scale key, which answers it too.',
} as const;

/** What a rebind did to the other commands, for a caller that reads it. */
function othersAfter(done: Extract<RebindResult, { ok: true }>): string {
  const exchanged = done.exchanged ? `${done.exchanged} took the key it had.` : '';
  const unbound = done.unbound.length ? `Left without a key: ${done.unbound.join(', ')}.` : '';
  return [exchanged, unbound].filter(Boolean).join(' ') || 'No other command changed.';
}

/** The planet levels Settings offers, as a choice's values: each level, then no limit. */
const PLANET_LEVELS = [...Array.from({ length: FARM_PLOTS.maxLevel }, (_, i) => String(i + 1)), 'unlimited'] as const;
const levelOf = (value: string): PlanetLevelSetting => (value === 'unlimited' ? value : Number(value));

export const SETTINGS_COMMANDS: readonly Command[] = [
  choice<string>(
    { id: 'settings.planet_level', labelKey: 'modal.settings_planet_level', description: `The planet's Luca Arbor level, which sets how many farm plots a map may hold, from 1 to ${FARM_PLOTS.maxLevel}, or unlimited for no limit.` },
    PLANET_LEVELS, () => String(store().planetLevel), (value) => store().setPlanetLevel(levelOf(value)),
  ),
  choice<Quality3d>(
    { id: 'settings.quality_3d', labelKey: 'modal.settings_quality3d', description: 'The graphics quality of the 3D view: auto follows the device, full and lite pin it.' },
    QUALITIES_3D, () => store().quality3d, (value) => store().setQuality3d(value),
    { auto: 'modal.settings_quality3d_auto', full: 'modal.settings_quality3d_full', lite: 'modal.settings_quality3d_lite' },
  ),
  choice<PlanetStart>(
    { id: 'settings.new_map_start', labelKey: 'modal.settings_new_map_start', description: 'How every new map starts where its planet has terrain of its own: from that original terrain or from flat ground. The open map stays as it is.' },
    NEW_MAP_STARTS, () => store().newMapStart, (value) => store().setNewMapStart(value),
    { original: 'modal.settings_start_original', flat: 'modal.settings_start_flat' },
  ),
  toggle(
    { id: 'settings.system_cursors', labelKey: 'modal.settings_cursor', description: 'Whether the pointer is drawn with the system\'s cursors instead of the app\'s own.' },
    () => store().systemCursors, (on) => store().setSystemCursors(on),
  ),
  unless(
    {
      ...toggle(
        { id: 'map.load_enforced', labelKey: 'load.enforce', description: 'Whether the regional load limit is enforced on the open map; off, an edit may take a region past its limit.' },
        () => { const { gridState } = store(); return !!gridState && isChunkLoadEnforced(gridState); },
        (on) => store().setLoadEnforced(on),
      ),
      target: 'map',
    },
    () => (store().gridState ? null : NO_MAP),
  ),
  unless(
    toggle(
      { id: 'planet.review_shown', labelKey: 'planet.review_toggle', description: 'Whether a planet being edited draws the cells still to check on the map.' },
      () => store().planetReviewShown, (on) => store().setPlanetReviewShown(on),
    ),
    () => (store().planetSession?.review ? null : 'No planet with cells to check is being edited.'),
  ),
  unless(
    toggle(
      { id: 'app.assistant', labelKey: 'mode.assistant', description: 'Whether the assistant\'s panel is open.' },
      () => store().assistantOpen, (on) => store().setAssistantOpen(on),
    ),
    // A panel left open as a hand repair began still closes there; none opens while the map is held.
    ({ on }) => noAssistant() ?? (on === true && mapHeld(store()) ? 'The assistant opens only over the whole map editor; finish the planet or the repair first.' : null),
  ),
  unless(
    toggle(
      { id: 'assistant.pinned', labelKey: 'agent.pin_dock', description: 'Whether the assistant\'s panel docks to an edge of the window; a window too narrow keeps it free until there is room.' },
      () => store().assistantPinned, (on) => store().setAssistantPinned(on),
    ),
    noAssistant,
  ),
  unless(
    choice<DockSide>(
      { id: 'assistant.dock_side', labelKey: 'agent.pin_dock', description: 'Which side of the window the assistant\'s panel docks at.' },
      DOCK_SIDES, () => store().assistantDockSide, (value) => store().setAssistantDockSide(value),
      { left: 'agent.dock_switch_left', right: 'agent.dock_switch_right' },
    ),
    noAssistant,
  ),
  {
    id: 'camera.turn', effect: 'change', target: 'app', labelKey: 'a11y.rotate',
    description: 'Turns the map view one step, as the view\'s turn buttons do.',
    args: [{ name: 'direction', kind: 'enum', values: TURN_DIRECTIONS, labels: { left: 'a11y.rotate_left', right: 'a11y.rotate_right' }, description: 'Which way the view turns.' }],
    invoke({ direction }) {
      return host.camera.turnStep(TURNS[direction as keyof typeof TURNS]) ? `The view turned one step ${String(direction)}.` : refuse('No view is showing the map.');
    },
  },
  {
    id: 'view.fullscreen', effect: 'change', target: 'app', labelKey: 'modal.settings_immersive',
    description: 'Immersive mode: the page fills the screen. The browser grants it only to a press of the user\'s own, so a caller without one is refused by the browser and the page stays as it is.',
    args: [{ name: 'on', kind: 'boolean', optional: true, description: 'The state to set; left out, the command switches it.' }],
    current: isFullscreen,
    offered: { now: fullscreenAvailable },
    // No await before `setImmersive`: the browser's request needs the press's user activation.
    invoke({ on }) {
      if (!fullscreenAvailable()) return refuse('This browser or edition has no fullscreen.');
      const wanted = on === undefined ? !isFullscreen() : on === true;
      return setImmersive(wanted).then(() => (isFullscreen() === wanted
        ? `view.fullscreen is now ${wanted ? 'on' : 'off'}.` : refuse('The browser did not change fullscreen; it needs a press of the user\'s own.')));
    },
  },
  {
    id: 'app.install', effect: 'outward', target: 'app', labelKey: 'install.app',
    description: 'Installs the app from the page: the browser\'s own install dialog where it offers one, else, and where a phone browser opens no dialog, the steps through the browser\'s menu (its Share menu on iPhone and iPad). The browser opens its dialog only for a press of the user\'s own.',
    args: [],
    offered: { now: () => installWay() !== null, watch: onInstallWayChange, later: installMayArrive },
    // No await before `openInstallDialog`: the browser's dialog needs the press's user activation.
    invoke() {
      const way = installWay();
      if (way !== null && way !== 'dialog') return showInstallSteps(way);
      const asked = way === 'dialog' ? openInstallDialog() : null;
      if (!asked) return refuse(isInstalledApp() ? 'The app already runs installed.' : 'This browser offers no way to install the app from the page.');
      return asked.then((outcome) => {
        if (outcome === 'installed') return 'The app is installed.';
        // An offer that opened no dialog is spent, so the way left is the menu's steps.
        const after = outcome === 'no-dialog' ? installWay() : null;
        if (after !== null && after !== 'dialog') return showInstallSteps(after);
        return refuse('The app was not installed: the dialog was closed, or the browser asks for a press of the user\'s own.');
      });
    },
  },
  {
    id: 'tour.start', effect: 'change', target: 'app', labelKey: 'modal.settings_tour',
    description: 'Shows the welcome tips from their first card, over the app.',
    // Starting over a standing Show me ends it, which returns the map to where the Show me began.
    rewinds: true,
    args: [],
    offered: {
      now: () => tourOpenable(useEditorStore.getState()),
      watch: (tell) => useEditorStore.subscribe((s, before) => { if (tourOpenable(s) !== tourOpenable(before)) tell(); }),
    },
    invoke: () => (startTour() ? 'The welcome tips are open on their first card.' : refuse('The welcome tips cannot open while a planet is being edited.')),
  },
  {
    id: 'keymap.preset', effect: 'change', target: 'app', labelKey: 'kbd.preset',
    description: 'The keyboard shortcut style. Setting one replaces every key the user assigned; custom is read when the keymap matches no style.',
    args: [{ name: 'value', kind: 'enum', values: PRESET_IDS, labels: PRESET_LABELS, description: 'The style to apply.' }],
    current: () => detectPreset(useKeybinds.getState().overrides),
    invoke({ value }) {
      const preset = PRESETS.find((entry) => entry.id === value);
      if (!preset) return refuse('Unknown shortcut style.');
      useKeybinds.getState().applyBinds(preset.binds);
      return `keymap.preset is now ${preset.id}.`;
    },
  },
  {
    id: 'keymap.import', effect: 'change', target: 'app', labelKey: 'kbd.import',
    description: 'Replaces the keymap with a keybinds file\'s, as Import in the Keyboard window does; a file the keymap cannot read changes nothing.',
    args: [{ name: 'text', kind: 'string', description: 'The text of a keybinds file, as Export in the Keyboard window writes it.' }],
    invoke({ text }) {
      const read = parseKeybinds(String(text));
      if (!read.ok || !read.binds) {
        showToast(translate('kbd.import_failed'), 'error');
        return refuse(`The keymap could not read that file (${read.error ?? 'empty'}).`);
      }
      useKeybinds.getState().applyBinds(read.binds, read.overrides);
      showToast(translate('kbd.imported'), 'info');
      return 'The keymap is the file\'s.';
    },
  },
  {
    id: 'keymap.clear', effect: 'change', target: 'app', labelKey: 'kbd.clear',
    description: 'Leaves one command with no key, as Clear in the Keyboard window does.',
    args: [KEYED_COMMAND_ARG],
    invoke({ command }) {
      const id = String(command);
      if (!META_BY_ID.has(id)) return refuse(NO_KEYED_COMMAND);
      useKeybinds.getState().clear(id);
      return `${id} has no key.`;
    },
  },
  {
    id: 'keymap.bind', effect: 'change', target: 'app', labelKey: 'kbd.record',
    description: 'Gives one command a key, as Record in the Keyboard window does. A command that holds the key takes the key this one had; where this one had none, the holder is left without a key.',
    args: [
      KEYED_COMMAND_ARG,
      { name: 'key', kind: 'string', description: 'The key, written as a keybinds file writes it: q, ctrl+shift+k, numadd.' },
      TOOLBAR_ARG,
    ],
    invoke({ command, key, toolbar }) {
      const id = String(command);
      if (!META_BY_ID.has(id)) return refuse(NO_KEYED_COMMAND);
      const done = useKeybinds.getState().rebind(id, String(key), toolbarOf(toolbar));
      if (!done.ok) return refuse(REBIND_REFUSALS[done.reason ?? 'no-key']);
      return `${id} has the key ${normalizeCombo(String(key))}. ${othersAfter(done)}`;
    },
  },
  {
    id: 'keymap.restore', effect: 'change', target: 'app', labelKey: 'kbd.reset',
    description: 'Gives one command back the key the app ships for it, as Reset in the Keyboard window does. A command that holds that key takes the key this one had; where this one had none, the holder is left without a key.',
    args: [KEYED_COMMAND_ARG, TOOLBAR_ARG],
    invoke({ command, toolbar }) {
      const id = String(command);
      if (!META_BY_ID.has(id)) return refuse(NO_KEYED_COMMAND);
      const done = useKeybinds.getState().restoreDefault(id, toolbarOf(toolbar));
      if (!done.ok) return refuse(REBIND_REFUSALS[done.reason ?? 'no-key']);
      return `${id} has the key the app ships for it. ${othersAfter(done)}`;
    },
  },
  {
    id: 'keymap.reset', effect: 'destroy', target: 'app', labelKey: 'kbd.reset_all',
    description: 'Returns every key to the one the app ships, dropping the keys the user assigned.',
    args: [],
    invoke() {
      useKeybinds.getState().resetAll();
      return 'Every key is back to the one the app ships.';
    },
  },
  {
    id: 'app.reset_local_data', effect: 'destroy', target: 'app', labelKey: 'modal.settings_reset_btn',
    description: 'Erases everything this browser keeps for the app (the saved map, blueprints, settings, keys) and reloads the page.',
    args: [],
    async invoke() {
      if (await resetLocalData()) return 'Local data is erased and the page reloads.';
      const line = resetUnfinishedCopy();
      showToast(translate(line), 'error');
      if (line === 'modal.settings_reset_unreachable_host') return refuse('The host\'s storage cannot be used in this visit, so it could not be erased; what the page could reach was erased. The page was not reloaded and stores nothing more.');
      return refuse('The browser could not delete all of the app\'s data, as happens while another tab of the app is open; the page was not reloaded and stores nothing more. Run it again once the other tabs are closed.');
    },
  },
];
