// @vitest-environment jsdom
/**
 * Change Planet: the list of built-in and saved planets, the chosen planet's preview with the tools
 * a saved planet offers, the ways a map can start on it, and the footer verb that names what the
 * press does.
 *
 * Two things it must never get wrong. Export first stands on every step whose press makes the map.
 * And the verb: it reports the way to start exactly as the visitor
 * left it, and acts once.
 */
import { afterPaint } from '../../../../../platform/async/after-paint';
import { MAX_IMPORT_BYTES } from '../../../../../io/save/admission/limits';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { ChangePlanetModal } from '../../../../../ui/chrome/modals/planet/ChangePlanetModal';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { CommandExecutor } from '../../../../../core/commands/command-executor';
import { createDefaultRegistry } from '../../../../../rules';
import { createGrid } from '../../../../../core/model/grid-model';
import { MAP_TEMPLATES } from '../../../../../config/maps';
import { CommandType, TerrainType, type Corners, type GridState, type MapTemplate } from '../../../../../core/model/types';
import { listPlanets, savePlanet, type PlanetEntry } from '../../../../../io/storage/planet-library';
import { writePlanetFile } from '../../../../../io/save/planet-codec';
import { setToastPresenter } from '../../../../../platform/channels/toast-bus';
import { planetFixture, NO_PLAZA } from '../../../../_support/planet';
import { jsonFile } from '../../../../_support/json-file';
import { newMap } from '../../../../../editor/operations';
import { transferPreviewOf } from '../../../../../tools/generation/run/planet-preview';
import { currentEditor, editorPort } from '../../../../../editor/live/context';
import { __setLiveMaps } from '../../../../../editor/live/tab-map';
import { createMapLibrary } from '../../../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../../../io/storage/maps/map-backend';
import { tabWorld } from '../../../../_support/tab-world';
import { stopPlanetEditing } from '../../../../../editor/planet/planet-editing';
import { createExecutor } from '../../../../../state/executor';
import { installPictureRenderer } from '../../../../_support/picture-renderer';
import { watchUncheckedPlanetNames } from '../../../../../editor/session/planet-name-watch';
import { reviewPlanetNames } from '../../../../../editor/review/edition-review';

// Names are checked by the export text review; these tests stub its verdict as approved.
vi.mock('../../../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

const HEXIA = MAP_TEMPLATES['hexia']!;
const TAFA = MAP_TEMPLATES['tafa']!;

/** The live editor, standing on a real planet: the window reads which one it is. */
function world(template: MapTemplate = HEXIA) {
  const state: GridState = { template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
  const executor = createExecutor(state, createDefaultRegistry());
  act(() => { useEditorStore.setState({ commandExecutor: executor, gridState: state, exportedAt: null, locale: 'en', tourRunning: false }); });
  return { state, executor };
}

const paint = (executor: CommandExecutor, x: number, y = 60) => act(() => {
  executor.execute({
    type: CommandType.PaintTerrain, cells: [{ x, y }],
    terrainType: TerrainType.Mountain, elevation: 1,
  });
});

/** A ground-level edge cut: a `None` cell at elevation 0 carrying corners, which no layer tally sees. */
function cutGround(state: GridState, x: number, y: number) {
  const cell = state.cells[y]?.[x];
  if (cell) cell.terrain = { type: TerrainType.None, elevation: 0, corners: ['fan', 'square', 'square', 'square'] as Corners };
}

/** A saved planet with no terrain of its own, where flat ground is the one fresh start. */
const PLAIN = () => planetFixture({ terrain: null });

function saved(name = 'Bay', template = planetFixture()): PlanetEntry {
  const r = savePlanet(name, template);
  if (!r.ok) throw new Error('save failed');
  return r.entry;
}

const show = (props: Partial<React.ComponentProps<typeof ChangePlanetModal>> = {}) => render(
  <I18nProvider>
    <ChangePlanetModal open onSwitch={() => {}} onClose={() => {}} {...props} />
  </I18nProvider>,
);

// By testid, not by name: while the transfer runs the button's label is the busy dots.
const verb = () => screen.getByTestId('planet-switch') as HTMLButtonElement;
// The planet chosen in the list: its row is the pressed one, and its words are the planet's name.
const chosenName = () => screen.getAllByRole('button', { pressed: true }).find((el) => !el.closest('[data-leaving]'))?.textContent;
const flush = () => act(async () => { await afterPaint(); });
const press = async () => { await act(async () => { fireEvent.click(verb()); await afterPaint(); }); };

const toasts: [string, string][] = [];
let unpresent: () => void = () => {};
let pictures: ReturnType<typeof installPictureRenderer>;
/** The editor's background check of planet names, as the live session installs it. */
let stopNameChecks = () => {};

beforeEach(() => {
  // The pictures come from the map's renderer, which jsdom stands in for.
  pictures = installPictureRenderer();
  localStorage.clear();
  toasts.length = 0;
  unpresent = setToastPresenter((text, type) => { toasts.push([text, type]); });
  useEditorStore.setState({ exportedAt: null, locale: 'en' });
  stopNameChecks = watchUncheckedPlanetNames(() => { void reviewPlanetNames(); });
});
afterEach(() => {
  stopNameChecks();
  cleanup(); unpresent(); pictures.uninstall(); useEditorStore.setState({ exportedAt: null, tourRunning: false });
  useEditorStore.getState().setPlanetSwitching(false);
  useEditorStore.getState().setModal('newProject', false);
});

/** Row test ids under the Current planet and My planets headings of the list. */
function listGroups() {
  const rows = screen.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('planet-') && b.hasAttribute('aria-pressed'));
  const heading = (text: string) => screen.queryByText(text, { selector: 'div' });
  const after = (h: HTMLElement | null, r: HTMLElement) => !!h && !!(h.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
  const current = heading('Current planet'), builtin = heading('Built-in planets'), mine = heading('My planets');
  return {
    current: rows.filter((r) => after(current, r) && !after(builtin, r)).map((r) => r.dataset.testid),
    mine: rows.filter((r) => after(mine, r) && r.dataset.testid !== 'planet-new' && r.dataset.testid !== 'planet-import').map((r) => r.dataset.testid),
  };
}

describe('the planet list', () => {
  it('groups the built-in planets and My planets, with the new and import rows ahead of saved ones', () => {
    world();
    const bay = saved();
    show();
    expect(screen.getByText('Built-in planets')).toBeTruthy();
    expect(screen.getByText('My planets')).toBeTruthy();
    const order = ['planet-hexia', 'planet-tafa', 'planet-new', 'planet-import', `planet-${bay.entryId}`]
      .map((id) => screen.getByTestId(id));
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByTestId('planet-new').textContent).toBe('New planet');
    expect(screen.getByTestId('planet-import').textContent).toBe('Import planet');
    expect(screen.getByTestId(`planet-${bay.entryId}`).textContent).toContain('Bay');
  });

  it('marks the planet the map stands on, and opens with it chosen', () => {
    world();
    show();
    const here = screen.getByTestId('planet-hexia');
    expect(here.getAttribute('aria-current')).toBe('true');
    expect(within(here).getByRole('img', { name: 'Current planet' })).toBeTruthy();
    expect(here.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('planet-tafa').getAttribute('aria-current')).toBeNull();
    expect(chosenName()).toBe(HEXIA.name.en);
  });

  it('shows the chosen planet in the preview, with its chunk count', () => {
    world();
    show();
    fireEvent.click(screen.getByTestId('planet-tafa'));
    expect(chosenName()).toBe(TAFA.name.en);
    expect(screen.getByTestId('planet-tafa').getAttribute('aria-pressed')).toBe('true');
    // A planet saved while the window is open joins the list.
    let bay!: PlanetEntry;
    act(() => { bay = saved(); });
    fireEvent.click(screen.getByTestId(`planet-${bay.entryId}`));
    expect(chosenName()).toBe('Bay');
    expect(screen.getAllByText(translateFor('en', 'planet.chunks', { w: 3, h: 2 })).length).toBeGreaterThan(0);
  });

  it('keeps a row for the current planet once its saved entry is deleted', async () => {
    const bay = saved('Bay', PLAIN());
    world(bay.template);
    show();
    fireEvent.click(within(screen.getByTestId('planet-tools')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete “Bay”?' })).getByRole('button', { name: 'Delete' }));
    const here = screen.getByTestId(`planet-${bay.template.id}`);
    expect(here.getAttribute('aria-current')).toBe('true');
    expect(here.getAttribute('aria-pressed')).toBe('true');
    expect(within(here).getByRole('img', { name: 'Current planet' })).toBeTruthy();
    // The row has no saved entry behind it, so there is nothing for the tools to act on.
    await waitFor(() => expect(screen.queryByTestId('planet-tools')).toBeNull());
    // The name no entry carries is shown once the check approves it.
    await waitFor(() => expect(verb().textContent).toBe('Start over on Bay'));
    // It leaves My planets and stands in the Current planet group, above the built-ins.
    expect(listGroups().mine).not.toContain(`planet-${bay.template.id}`);
    expect(listGroups().current).toEqual([`planet-${bay.template.id}`]);
  });

  it('starts over on the current planet a saved entry no longer holds, on that same planet', async () => {
    const older = planetFixture({ plaza: NO_PLAZA, terrain: null });
    const w = world(older);
    const view = show({ onSwitch: (target) => { newMap(editorPort, target); } });
    // Nothing built: nothing to start over.
    await waitFor(() => expect(verb().textContent).toBe('Start over on Bay'));
    expect(verb().disabled).toBe(true);
    view.unmount();
    act(() => {
      w.executor.execute({ type: CommandType.PaintTerrain, cells: [{ x: 20, y: 15 }], terrainType: TerrainType.Mountain, elevation: 1 });
    });
    show({ onSwitch: (target) => { newMap(editorPort, target); } });
    expect(verb().disabled).toBe(false);
    await press();
    expect(useEditorStore.getState().gridState!.template.id).toBe(older.id);
    expect(useEditorStore.getState().gridState).not.toBe(w.state);
  });

  it('lists the current planet beside the saved planet it was edited from', () => {
    const bay = saved('Bay', planetFixture());
    const older = planetFixture({ plaza: NO_PLAZA });
    world(older);
    show();
    const here = screen.getByTestId(`planet-${older.id}`);
    const entry = screen.getByTestId(`planet-${bay.entryId}`);
    expect(here.getAttribute('aria-current')).toBe('true');
    expect(entry.getAttribute('aria-current')).toBeNull();
    expect(here.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(listGroups().current).toEqual([`planet-${older.id}`]);
    expect(listGroups().mine).toEqual([`planet-${bay.entryId}`]);
    expect(within(here).getByRole('img', { name: 'Current planet' })).toBeTruthy();
  });

  it('has no Current planet group while the map stands on a listed planet', () => {
    world();
    show();
    expect(screen.queryByText('Current planet', { selector: 'div' })).toBeNull();
  });

  it('marks a saved planet as current when the map stands on it', () => {
    const bay = saved();
    world(bay.template);
    show();
    expect(screen.getByTestId(`planet-${bay.entryId}`).getAttribute('aria-current')).toBe('true');
    expect(chosenName()).toBe('Bay');
  });
});

describe('the preview tools', () => {
  it('stand over a saved planet and not over a built-in one', () => {
    world();
    const bay = saved();
    show();
    expect(screen.queryByTestId('planet-tools')).toBeNull();
    fireEvent.click(screen.getByTestId(`planet-${bay.entryId}`));
    const tools = within(screen.getByTestId('planet-tools'));
    for (const name of ['Edit shape', 'Rename', 'Duplicate', 'Export', 'Delete']) expect(tools.getByRole('button', { name })).toBeTruthy();
  });

  it('rename asks for the name and renames through the library', async () => {
    world();
    const bay = saved();
    show({ initialChosen: bay.entryId });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const card = within(screen.getByRole('dialog', { name: 'Rename' }));
    const field = card.getByRole('textbox', { name: 'Planet name' }) as HTMLInputElement;
    expect(field.value).toBe('Bay');
    fireEvent.change(field, { target: { value: '  Reef  ' } });
    const ok = card.getByRole('button', { name: 'OK' }) as HTMLButtonElement;
    await waitFor(() => expect(ok.disabled).toBe(false));
    fireEvent.click(ok);
    expect(listPlanets().map((e) => e.name)).toEqual(['Reef']);
    expect(chosenName()).toBe('Reef');
  });

  it('delete asks by name, removes the planet and falls back to the current planet', async () => {
    world();
    const bay = saved();
    show({ initialChosen: bay.entryId });
    fireEvent.click(within(screen.getByTestId('planet-tools')).getByRole('button', { name: 'Delete' }));
    const card = within(screen.getByRole('dialog', { name: 'Delete “Bay”?' }));
    fireEvent.click(card.getByRole('button', { name: 'Delete' }));
    expect(listPlanets()).toEqual([]);
    expect(screen.queryByTestId(`planet-${bay.entryId}`)).toBeNull();
    expect(chosenName()).toBe(HEXIA.name.en);
  });

  it('duplicate adds a copy and chooses it', () => {
    world();
    const bay = saved();
    show({ initialChosen: bay.entryId });
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(listPlanets().map((e) => e.name)).toEqual(['Bay', 'Bay copy']);
    expect(chosenName()).toBe('Bay copy');
  });

  it('edit opens the planet editor on the chosen planet, and New planet on a new one', () => {
    world();
    const bay = saved();
    show({ canEditPlanet: true, initialChosen: bay.entryId });
    fireEvent.click(screen.getByRole('button', { name: 'Edit shape' }));
    expect(useEditorStore.getState().planetSession).toMatchObject({ entryId: bay.entryId });
    act(() => { stopPlanetEditing({ discard: true }); });
    fireEvent.click(screen.getByTestId('planet-new'));
    expect(useEditorStore.getState().planetSession).toMatchObject({ entryId: null });
    act(() => { stopPlanetEditing({ discard: true }); });
  });

  it('keeps the editor entries unavailable while its owner says a planet session cannot start', () => {
    world();
    const bay = saved();
    show({ canEditPlanet: false, initialChosen: bay.entryId });
    expect((screen.getByTestId('planet-new') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Edit shape' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('planet-new'));
    expect(useEditorStore.getState().planetSession).toBeNull();
  });
});

describe('the list follows each library write in the same render', () => {
  const rowNames = () => screen.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('planet-') && b.hasAttribute('aria-pressed')).map((b) => b.textContent);

  it('drops a deleted row at once and falls back to the current planet, opened on that row from a session', () => {
    world();
    const bay = saved('Bay');
    const cove = saved('Cove', planetFixture({ plaza: NO_PLAZA }));
    show({ initialChosen: bay.entryId });
    fireEvent.click(within(screen.getByTestId('planet-tools')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete “Bay”?' })).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByTestId(`planet-${bay.entryId}`)).toBeNull();
    expect(screen.getByTestId(`planet-${cove.entryId}`).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('planet-hexia').getAttribute('aria-pressed')).toBe('true');
    expect(rowNames()).toEqual([HEXIA.name.en, TAFA.name.en, 'Cove']);
    expect(chosenName()).toBe(HEXIA.name.en);
  });

  it('renames, duplicates and imports into the list at once', async () => {
    world();
    const bay = saved('Bay');
    show({ initialChosen: bay.entryId });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const card = within(screen.getByRole('dialog', { name: 'Rename' }));
    fireEvent.change(card.getByRole('textbox', { name: 'Planet name' }), { target: { value: 'Reef' } });
    const ok = card.getByRole('button', { name: 'OK' }) as HTMLButtonElement;
    await waitFor(() => expect(ok.disabled).toBe(false));
    fireEvent.click(ok);
    expect(rowNames()).toEqual([HEXIA.name.en, TAFA.name.en, 'Reef']);

    fireEvent.click(within(screen.getByTestId('planet-tools')).getByRole('button', { name: 'Duplicate' }));
    expect(rowNames()).toEqual([HEXIA.name.en, TAFA.name.en, 'Reef', 'Reef copy']);

    await act(async () => {
      fireEvent.change(screen.getByTestId('planet-file'), { target: { files: [jsonFile(writePlanetFile('Lagoon', planetFixture({ plaza: NO_PLAZA })), 'application/json')] } });
    });
    await flush();
    expect(rowNames()).toEqual([HEXIA.name.en, TAFA.name.en, 'Reef', 'Reef copy', 'Lagoon']);
  });
});

describe('importing a planet file', () => {
  const choose = async (text: string) => {
    await act(async () => { fireEvent.change(screen.getByTestId('planet-file'), { target: { files: [jsonFile(text, 'application/json')] } }); });
    await flush();
  };

  it('adds a valid planet and chooses it', async () => {
    world();
    show();
    await choose(writePlanetFile('Reef', planetFixture()));
    await waitFor(() => expect(listPlanets().map((e) => e.name)).toEqual(['Reef']));
    expect(chosenName()).toBe('Reef');
  });

  it('chooses the saved planet a file already holds, without adding it twice', async () => {
    world();
    const bay = saved('Bay', planetFixture());
    saved('Lagoon', planetFixture({ plaza: NO_PLAZA }));
    show();
    await choose(writePlanetFile('Other name', planetFixture()));
    await waitFor(() => expect(screen.getByTestId(`planet-${bay.entryId}`).getAttribute('aria-pressed')).toBe('true'));
    expect(listPlanets()).toHaveLength(2);
  });

  it('says so when the file is not a planet', async () => {
    world();
    show();
    await choose('{"format":"something else"}');
    await waitFor(() => expect(toasts).toEqual([['Import: this planet file cannot be read', 'error']]));
    expect(listPlanets()).toEqual([]);
  });

  it('refuses a file past the import limit without reading it', async () => {
    world();
    show();
    const file = new File(['{}'], 'huge.planet.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: MAX_IMPORT_BYTES + 1 });
    const read = vi.fn(async () => '{}');
    Object.defineProperty(file, 'text', { value: read });
    await act(async () => { fireEvent.change(screen.getByTestId('planet-file'), { target: { files: [file] } }); });
    await waitFor(() => expect(toasts).toEqual([['Import: this planet file cannot be read', 'error']]));
    expect(read).not.toHaveBeenCalled();
    expect(listPlanets()).toEqual([]);
  });
});

describe('the verb', () => {
  it('asks for the next step when the map has a build and another planet is chosen', () => {
    const w = world();
    paint(w.executor, 40);
    show();
    fireEvent.click(screen.getByTestId('planet-tafa'));
    expect(verb().textContent).toBe('Next');
  });

  it('asks for the next step on a planet with terrain of its own, and takes its original terrain by default', async () => {
    world();
    const onSwitch = vi.fn();
    show({ onSwitch });
    fireEvent.click(screen.getByTestId('planet-tafa'));
    expect(verb().textContent).toBe('Next');
    fireEvent.click(verb());
    expect(onSwitch).not.toHaveBeenCalled();
    expect(verb().textContent).toBe(`Switch to ${TAFA.name.en}`);
    await press();
    expect(onSwitch).toHaveBeenCalledWith(TAFA.id, 'original');
  });

  it('switches outright to a planet with no terrain of its own when the map has nothing to carry, passing it as its template', async () => {
    world();
    const bay = saved('Bay', PLAIN());
    const onSwitch = vi.fn();
    show({ onSwitch, initialChosen: bay.entryId });
    expect(verb().textContent).toBe('Switch to Bay');
    await press();
    expect(onSwitch).toHaveBeenCalledWith(bay.template, 'flat');
  });

  it('on the current planet means starting over there, from its original terrain or flat ground', async () => {
    world();
    const onSwitch = vi.fn();
    show({ onSwitch });
    expect(verb().textContent).toBe('Next');
    fireEvent.click(verb());
    const group = screen.getByRole('radiogroup', { name: `Start over on ${HEXIA.name.en}` });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Start from original terrain', 'Start from flat ground']);
    expect(verb().textContent).toBe(`Start over on ${HEXIA.name.en}`);
    await press();
    expect(onSwitch).toHaveBeenCalledWith(HEXIA.id, 'original');
  });

  it('needs a build to start over a planet whose one start is flat ground', async () => {
    const plain = PLAIN();
    const w = world(plain);
    const onSwitch = vi.fn();
    const view = show({ onSwitch });
    expect(verb().textContent).toBe('Start over on Bay');
    expect(verb().disabled).toBe(true);
    view.unmount();
    paint(w.executor, 20, 15);
    show({ onSwitch });
    expect(verb().disabled).toBe(false);
    await press();
    expect(onSwitch).toHaveBeenCalledWith(plain, 'flat');
  });

  it('takes the build along by default from the next step', async () => {
    const w = world();
    paint(w.executor, 40);
    const onSwitch = vi.fn();
    show({ onSwitch });
    fireEvent.click(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    expect(onSwitch).not.toHaveBeenCalled();
    expect(verb().textContent).toBe(`Switch to ${TAFA.name.en}`);
    await press();
    expect(onSwitch).toHaveBeenCalledWith(TAFA.id, 'carry');
  });

  it('counts a map whose only work is ground-level cuts as a build', async () => {
    const w = world();
    const bay = saved('Bay', PLAIN());
    cutGround(w.state, 40, 60);
    show({ initialChosen: bay.entryId });
    expect(verb().textContent).toBe('Next');
  });

  it('leaves the build behind when the visitor says so', async () => {
    const w = world();
    paint(w.executor, 40);
    const onSwitch = vi.fn();
    show({ onSwitch });
    fireEvent.click(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    fireEvent.click(screen.getByRole('radio', { name: /^Start from flat ground/ }));
    await press();
    expect(onSwitch).toHaveBeenLastCalledWith(TAFA.id, 'flat');
    fireEvent.click(screen.getByRole('radio', { name: /^Start from original terrain/ }));
    await press();
    expect(onSwitch).toHaveBeenLastCalledWith(TAFA.id, 'original');
  });

  it('goes back to the list from the next step', () => {
    const w = world();
    paint(w.executor, 40);
    show();
    fireEvent.click(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('planet-tafa').getAttribute('aria-pressed')).toBe('true');
  });

  /** The app's own window: opened by the store, switching through the editor's verb. */
  const showLive = () => {
    act(() => { useEditorStore.getState().setModal('newProject', true); });
    return render(<I18nProvider><ChangePlanetModal /></I18nProvider>);
  };
  const windowOpen = () => useEditorStore.getState().modals.newProject;

  it('acts once however many times it is pressed', async () => {
    world();
    showLive();
    let maps = 0;
    const off = useEditorStore.subscribe((now, was) => { if (now.gridState !== was.gridState) maps += 1; });
    fireEvent.click(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    await act(async () => {
      fireEvent.click(verb());
      fireEvent.click(verb());
      fireEvent.click(verb());
      await afterPaint();
    });
    off();
    expect(maps).toBe(1);
    expect(useEditorStore.getState().gridState!.template.id).toBe(TAFA.id);
  });

  it('cannot be dismissed while the transfer is running, and closes once it lands', async () => {
    world();
    showLive();
    fireEvent.click(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    fireEvent.click(verb());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(windowOpen()).toBe(true);
    await flush();
    expect(useEditorStore.getState().gridState!.template.id).toBe(TAFA.id);
    expect(windowOpen()).toBe(false);
  });

  it('and a transfer that throws says so and leaves the window usable', () => {
    vi.useFakeTimers();
    try {
      world();
      showLive();
      vi.spyOn(editorPort, 'installLoaded').mockImplementation(() => { throw new Error('replay failed'); });
      fireEvent.click(screen.getByTestId('planet-tafa'));
      fireEvent.click(verb());
      fireEvent.click(verb());
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      act(() => { vi.runAllTimers(); });
      expect(logged).toHaveBeenCalledWith('[planet] switch failed', expect.objectContaining({ message: 'replay failed' }));
      expect(toasts).toContainEqual([translateFor('en', 'planet.switch_failed'), 'error']);
      act(() => {});
      expect(verb().disabled).toBe(false);
      expect(windowOpen()).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(windowOpen()).toBe(false);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('and Cancel just closes', () => {
    world();
    const onClose = vi.fn();
    const onSwitch = vi.fn();
    show({ onClose, onSwitch });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(onSwitch).not.toHaveBeenCalled();
  });
});

describe('the start step', () => {
  /** The start step for `pick`. */
  const toStart = (pick = 'planet-tafa') => {
    fireEvent.click(screen.getByTestId(pick));
    fireEvent.click(verb());
  };
  const option = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) });
  const originalOption = () => option('Start from original terrain');
  const flatOption = () => option('Start from flat ground');
  const carryOption = () => option('Bring your build along');
  const preview = (el: HTMLElement) => within(el).getByTestId('planet-preview');
  const ready = () => waitFor(() => expect(preview(carryOption()).getAttribute('aria-busy')).toBeNull());
  const drag = (stage: HTMLElement, dx: number, dy: number) => {
    fireEvent.pointerDown(stage, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 10 + dx, clientY: 10 + dy, pointerId: 1 });
    fireEvent.pointerUp(stage, { clientX: 10 + dx, clientY: 10 + dy, pointerId: 1 });
    fireEvent.click(stage);
  };
  // jsdom has no PointerEvent, and a plain Event carries no coordinates.
  beforeEach(() => { vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId = 1; }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is titled by the destination and holds the three ways to start, the build chosen', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    toStart();
    const group = screen.getByRole('radiogroup', { name: `Switch to ${TAFA.name.en}` });
    expect(within(group).getAllByRole('radio').map((r) => r.dataset.testid)).toEqual(['planet-start-original', 'planet-start-flat', 'planet-start-carry']);
    expect(within(group).getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    expect(carryOption().tabIndex).toBe(0);
    expect(flatOption().tabIndex).toBe(-1);
    await ready();
  });

  it('notes on each fresh start that the build is lost, and notes nothing where the map holds none', async () => {
    const w = world();
    paint(w.executor, 40);
    const view = show();
    toStart();
    expect(within(originalOption()).getByTestId('picture-note').textContent).toBe(translateFor('en', 'planet.build_stays'));
    expect(within(flatOption()).getByTestId('picture-note').textContent).toBe(translateFor('en', 'planet.build_stays'));
    expect(within(carryOption()).queryByTestId('picture-note')).toBeNull();
    await ready();
    view.unmount();
    world();
    show();
    toStart();
    expect(screen.queryAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByTestId('picture-note')).toBeNull();
  });

  it('offers flat ground, named Start fresh, and the build on a planet with no terrain of its own', async () => {
    const w = world();
    paint(w.executor, 40);
    const bay = saved('Bay', PLAIN());
    show();
    toStart(`planet-${bay.entryId}`);
    expect(screen.getAllByRole('radio').map((r) => r.dataset.testid)).toEqual(['planet-start-flat', 'planet-start-carry']);
    expect(within(screen.getByTestId('planet-start-flat')).getByText('Start fresh')).toBeTruthy();
    await ready();
  });

  it('shows the loader on every picture until the transfer is worked out, and again only for a changed map', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    toStart();
    // The step paints first; the transfer is worked out after it.
    expect(preview(carryOption()).getAttribute('aria-busy')).toBe('true');
    // The shared fit needs the dropped cells, so the fresh pictures wait too rather than rescale.
    expect(preview(flatOption()).getAttribute('aria-busy')).toBe('true');
    expect(preview(originalOption()).getAttribute('aria-busy')).toBe('true');
    await ready();
    expect(preview(flatOption()).getAttribute('aria-busy')).toBeNull();
    expect(preview(originalOption()).getAttribute('aria-busy')).toBeNull();
    // Panning, going back and coming again reuse it.
    drag(preview(carryOption()), 50, 30);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(verb());
    expect(preview(carryOption()).getAttribute('aria-busy')).toBeNull();
    await flush();
    // A changed map is a different question.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    paint(w.executor, 42);
    fireEvent.click(verb());
    await ready();
  });

  it('chooses an option on a tap of its picture, and not on a drag', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    toStart();
    drag(preview(flatOption()), 60, 20);
    expect(flatOption().getAttribute('aria-checked')).toBe('false');
    drag(preview(flatOption()), 2, 1);
    expect(flatOption().getAttribute('aria-checked')).toBe('true');
    expect(carryOption().getAttribute('aria-checked')).toBe('false');
    await ready();
  });

  it('moves the choice with the arrow keys and takes Space and Enter', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    toStart();
    fireEvent.keyDown(carryOption(), { key: 'ArrowLeft' });
    expect(flatOption().getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(flatOption());
    fireEvent.keyDown(flatOption(), { key: 'ArrowLeft' });
    expect(originalOption().getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(originalOption(), { key: 'ArrowRight' });
    expect(flatOption().getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(carryOption(), { key: ' ' });
    expect(carryOption().getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(originalOption(), { key: 'Enter' });
    expect(originalOption().getAttribute('aria-checked')).toBe('true');
    await ready();
  });

  it('switches as chosen: with the build, from flat ground or from the original terrain', async () => {
    const w = world();
    paint(w.executor, 40);
    const onSwitch = vi.fn();
    show({ onSwitch });
    toStart();
    await ready();
    await press();
    expect(onSwitch).toHaveBeenLastCalledWith(TAFA.id, 'carry');
    fireEvent.click(flatOption());
    await press();
    expect(onSwitch).toHaveBeenLastCalledWith(TAFA.id, 'flat');
    fireEvent.click(originalOption());
    await press();
    expect(onSwitch).toHaveBeenLastCalledWith(TAFA.id, 'original');
  });

  it('keeps the keyboard in the window across the steps', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    fireEvent.click(screen.getByTestId('planet-tafa'));
    verb().focus();
    fireEvent.click(verb());
    expect(document.activeElement).toBe(carryOption());
    fireEvent.keyDown(carryOption(), { key: 'ArrowLeft' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(document.activeElement).toBe(screen.getByTestId('planet-tafa'));
    fireEvent.click(verb());
    // Coming again, the choice starts over on the build.
    expect(document.activeElement).toBe(carryOption());
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await ready();
  });

  it('comes back to the list with the same planet chosen', async () => {
    const w = world();
    paint(w.executor, 40);
    const bay = saved();
    show();
    toStart(`planet-${bay.entryId}`);
    expect(screen.getByRole('radiogroup', { name: 'Switch to Bay' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId(`planet-${bay.entryId}`).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(chosenName()).toBe('Bay'));
  });

  it('counts every cell marked as not fitting on the kept build', async () => {
    const w = world();
    for (let x = 20; x <= 110; x += 6) paint(w.executor, x);
    const bay = saved();
    show();
    toStart(`planet-${bay.entryId}`);
    await ready();
    const lost = transferPreviewOf(currentEditor()!.state, bay.template).dropped.length;
    expect(lost).toBeGreaterThan(1);
    const count = within(carryOption()).getByTestId('planet-dropped');
    expect(count.textContent).toBe(translateFor('en', 'planet.cells_dropped', { n: lost }));
    expect(carryOption().getAttribute('aria-describedby')).toBe(count.id);
    expect(within(flatOption()).queryByTestId('planet-dropped')).toBeNull();
  });

  it('shows no count when the whole build fits', async () => {
    const w = world();
    paint(w.executor, 40);
    show();
    toStart();
    await ready();
    expect(transferPreviewOf(currentEditor()!.state, TAFA).dropped.length).toBe(0);
    expect(screen.queryByTestId('planet-dropped')).toBeNull();
  });

});

describe('Export first', () => {
  const offered = () => !!screen.queryByTestId('planet-export-first');

  it('stands on the step whose press makes the map, whichever way it starts, and not beside Next', () => {
    const w = world();
    paint(w.executor, 40);
    show();
    expect(verb().textContent).toBe('Next');
    expect(offered()).toBe(false);
    fireEvent.click(verb());
    expect(offered()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByTestId('planet-tafa'));
    expect(offered()).toBe(false);
    fireEvent.click(verb());
    expect(offered()).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /^Start from flat ground/ }));
    expect(offered()).toBe(true);
  });

  it('stands at once where the press starts a planet over with nothing to ask', () => {
    const plain = PLAIN();
    const w = world(plain);
    paint(w.executor, 20, 15);
    show();
    expect(verb().textContent).toBe('Start over on Bay');
    expect(offered()).toBe(true);
  });

  it('stands whether or not the map was exported', () => {
    const w = world();
    paint(w.executor, 40);
    act(() => { useEditorStore.getState().markExported(); });
    const view = show();
    fireEvent.click(verb());
    expect(offered(), 'a map exported as it stands').toBe(true);
    view.unmount();
    paint(w.executor, 42);
    show();
    fireEvent.click(verb());
    expect(offered(), 'a map edited since').toBe(true);
  });

  it('stands on a map nobody has touched, and its press opens the export of that map', () => {
    world();
    show();
    fireEvent.click(verb());
    expect(offered()).toBe(true);
    fireEvent.click(screen.getByTestId('planet-export-first'));
    expect(useEditorStore.getState().modals.share).toBe(true);
    expect(useEditorStore.getState().shareTarget).toBe('keep');
    act(() => { useEditorStore.getState().setModal('share', false); });
  });

  it('stands on a map with nothing on it whose planet has one start, beside a main action that takes no press', () => {
    world(PLAIN());
    show();
    expect(verb().disabled).toBe(true);
    expect(offered()).toBe(true);
  });

  it('stands where the browser keeps the map being left, beside a verb that names a new map on the open map\'s planet', () => {
    __setLiveMaps(createMapLibrary(memoryMapBackend()), tabWorld().open().ports);
    try {
      const plain = PLAIN();
      const w = world(plain);
      paint(w.executor, 20, 15);
      show();
      expect(verb().textContent).toBe(translateFor('en', 'planet.new_map_on', { name: 'Bay' }));
      expect(offered()).toBe(true);
    } finally {
      __setLiveMaps();
    }
  });

  it('names the fresh start on the open map\'s planet where the browser keeps one map, which the press replaces', () => {
    const w = world(PLAIN());
    paint(w.executor, 20, 15);
    show();
    expect(verb().textContent).toBe(translateFor('en', 'planet.start_over_on', { name: 'Bay' }));
  });

  it('closes this window and opens the export', () => {
    const w = world();
    paint(w.executor, 40);
    const onClose = vi.fn();
    show({ onClose });
    fireEvent.click(verb());
    fireEvent.click(screen.getByText('Export first'));
    expect(onClose).toHaveBeenCalled();
    expect(useEditorStore.getState().modals.share).toBe(true);
    expect(useEditorStore.getState().shareTarget).toBe('keep');
    act(() => { useEditorStore.getState().setModal('share', false); });
  });
});
