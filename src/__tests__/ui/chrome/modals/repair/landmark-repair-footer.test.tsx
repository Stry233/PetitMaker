// @vitest-environment jsdom
/**
 * The landmark repair's footer is Change Planet's: Export first at the start, then Cancel and the
 * repair. Export first asks the export notice, downloads the file as it was opened and leaves the
 * choice open over the untouched map; Cancel still brings everything back.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withStandingClock } from '../../../../_support/standing-clock';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';

const downloads = vi.hoisted(() => [] as { blob: Blob; name: string }[]);
vi.mock('../../../../../io/export/download', async (actual) => ({
  ...await actual<typeof import('../../../../../io/export/download')>(),
  downloadBlob: (blob: Blob, name: string) => { downloads.push({ blob, name }); },
}));
// The notice's own reading time is its test's; here it is accepted at once, and each ask is counted.
const asked = vi.hoisted(() => ({ formats: [] as string[] }));
vi.mock('../../../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: (_open: boolean, _revision: unknown, _map: unknown, format: string) => ({
    request: () => { asked.formats.push(format); return Promise.resolve(true); },
    notice: null,
  }),
}));

import { I18nProvider } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { inspectImportFile } from '../../../../../io/import/file';
import { commitImport } from '../../../../../editor/opening/import-flow';
import { cancelRepair, installRepairWatch } from '../../../../../editor/opening/landmark-repair';
import { newMap } from '../../../../../editor/operations';
import { editorPort } from '../../../../../editor/live/context';
import { LandmarkRepairWindow } from '../../../../../ui/chrome/modals/repair/LandmarkRepairWindow';
import { installPictureRenderer } from '../../../../_support/picture-renderer';
import { createGridState } from '../../../../../core/model/planet/template';
import { templateAnchor } from '../../../../../core/model/planet/landmarks';
import { TerrainType } from '../../../../../core/model/types';
import { getMapTemplate } from '../../../../../config/maps';
import { serialize } from '../../../../../io/save/json-codec';

const FILE = join(__dirname, '..', '..', '..', '..', 'fixtures', 'saves', 'hexia-plaza-frame-1.5.557.json.gz');
const store = () => useEditorStore.getState();

let pictures: ReturnType<typeof installPictureRenderer>;
let stopWatch: () => void = () => {};
beforeEach(() => {
  newMap(editorPort, 'hexia');
  stopWatch = installRepairWatch();
  pictures = installPictureRenderer();
});
afterEach(() => {
  cleanup();
  downloads.length = 0;
  asked.formats.length = 0;
  if (store().repairSession) cancelRepair();
  stopWatch();
  pictures.uninstall();
});

async function askRepair(): Promise<Blob> {
  const blob = new Blob([gunzipSync(readFileSync(FILE)).toString('utf8')], { type: 'application/json' });
  const inspection = await inspectImportFile(blob, 'hexia.json');
  if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
  withStandingClock(() => commitImport({ inspection, name: 'hexia.json', file: blob }));
  return blob;
}

describe('the landmark repair of road shapes the editor no longer makes', () => {
  it('[PLAN-28] says the map needs a repair, shows the one picture and offers the automatic repair', async () => {
    const blob = new Blob([readFileSync(join(__dirname, '..', '..', '..', '..', 'fixtures', 'saves', 'road-cuts-retired.json'), 'utf8')], { type: 'application/json' });
    const inspection = await inspectImportFile(blob, 'roads.json');
    if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
    commitImport({ inspection, name: 'roads.json', file: blob });
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const window = within(baseElement).getByTestId('landmark-repair');
    expect(within(window).getAllByText(/don't meet the current building rules/)).toHaveLength(1);
    expect(within(window).queryByText(/Choose automatic repair/), 'no choice where nothing is to place').toBeNull();
    expect(within(window).getByTestId('repair-ground')).toBeTruthy();
    expect(within(window).queryByTestId('repair-hand-option')).toBeNull();
    expect(within(window).getByTestId('repair-go').textContent).toBe('Repair automatically');
  });
});

describe('the landmark repair of a map with nothing to place by hand', () => {
  it('[PLAN-28] shows the same form for terrain the map gives back: the lead once, one picture and the automatic repair', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const a = templateAnchor(state.template)!;
    state.cells[Math.floor(a.y) + 3]![Math.floor(a.x) + 3]!.terrain = { type: TerrainType.Mountain, elevation: 3 };
    const blob = new Blob([serialize(state)], { type: 'application/json' });
    const inspection = await inspectImportFile(blob, 'ground.json');
    if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
    commitImport({ inspection, name: 'ground.json', file: blob });
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const window = within(baseElement).getByTestId('landmark-repair');
    expect(within(window).getAllByText(/don't meet the current building rules/)).toHaveLength(1);
    expect(within(window).queryByText(/Choose automatic repair/)).toBeNull();
    expect(within(window).getByTestId('repair-ground')).toBeTruthy();
    expect(within(window).queryByTestId('repair-hand-option')).toBeNull();
    expect(within(window).getByTestId('repair-go').textContent).toBe('Repair automatically');
  });

  it('[PLAN-28] offers the hand repair and its sentence once a map also holds an object to place', async () => {
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const window = within(baseElement).getByTestId('landmark-repair');
    expect(within(window).getAllByText(/Choose automatic repair/)).toHaveLength(1);
    expect(within(window).getByTestId('repair-hand-option')).toBeTruthy();
    expect(within(window).queryByTestId('repair-ground')).toBeNull();
  });
});

describe('the landmark repair footer', () => {
  it('reads Export first, Cancel, then the repair, left to right', async () => {
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const exportFirst = within(baseElement).getByTestId('repair-export-first');
    const footer = exportFirst.closest('div')!.parentElement!;
    const labels = [...footer.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Export first', 'Cancel', 'Repair automatically']);
  });

  it('downloads the opened file itself after the notice and keeps the choice open over the open map', async () => {
    const open = store().gridState;
    const depth = store().commandExecutor!.historyDepth();
    const file = await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    await act(async () => { fireEvent.click(within(baseElement).getByTestId('repair-export-first')); });
    expect(asked.formats).toEqual(['json']);
    expect(downloads).toEqual([{ blob: file, name: 'hexia.json' }]);
    expect(store().repairSession?.phase).toBe('choose');
    expect(within(baseElement).getByTestId('landmark-repair')).toBeTruthy();
    expect(store().gridState).toBe(open);
    expect(store().commandExecutor!.historyDepth()).toBe(depth);

    fireEvent.click(within(baseElement).getByText('Cancel'));
    expect(store().repairSession).toBeNull();
    expect(store().gridState).toBe(open);
  });
});

describe('the landmark repair while the places for its objects are still being found', () => {
  /** A clock that moves 60 ms at each of its first forty readings and then stands: the plan asked for
   *  next does not end within its first slice, whatever the machine's speed, and ends a few slices on. */
  function slowPlans(): void {
    let reads = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => Math.min(++reads, 40) * 60);
  }
  const planning = () => {
    const session = store().repairSession;
    if (session?.phase !== 'choose' || !session.planning) throw new Error('no plan is being made');
    return session.planning;
  };
  const badgeOf = (option: HTMLElement) => within(option).queryByTestId('planet-dropped')?.textContent ?? null;
  afterEach(() => { vi.restoreAllMocks(); });

  it('[PLAN-39] opens at once with every picture waiting and no count for the automatic repair, then shows the count once the places are found', async () => {
    slowPlans();
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const window = within(baseElement).getByTestId('landmark-repair');
    const pictures = within(window).getAllByTestId('planet-preview');
    expect(pictures.map((picture) => picture.getAttribute('aria-busy'))).toEqual(['true', 'true']);
    // Each picture waits with a ring that fills as the places are found.
    expect(pictures.map((picture) => within(picture).queryAllByTestId('progress-ring').length)).toEqual([1, 1]);
    expect(badgeOf(within(window).getByTestId('repair-auto-option'))).toBeNull();
    expect(badgeOf(within(window).getByTestId('repair-hand-option'))).toBe('90 to place');
    await act(async () => { await planning().ended; });
    expect(store().repairSession?.phase).toBe('choose');
    expect(badgeOf(within(window).getByTestId('repair-auto-option'))).toBe('90 moved');
    expect(within(window).queryAllByTestId('progress-ring')).toEqual([]);
  });

  it('[PLAN-39] shows no ring where the places are found within a moment', async () => {
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const window = within(baseElement).getByTestId('landmark-repair');
    expect(badgeOf(within(window).getByTestId('repair-auto-option'))).toBe('90 moved');
    expect(within(window).queryAllByTestId('progress-ring')).toEqual([]);
  });

  it('[PLAN-31, PLAN-39] is cancelled while it waits, and the open map stays', async () => {
    slowPlans();
    const open = store().gridState;
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const making = planning();
    fireEvent.click(within(baseElement).getByText('Cancel'));
    await act(async () => { await making.ended; });
    expect(store().repairSession).toBeNull();
    expect(store().gridState).toBe(open);
  });

  it('[PLAN-39] takes the automatic repair pressed while it waits: its button is busy, a second press does nothing, and the repair lands once', async () => {
    slowPlans();
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    const making = planning();
    const go = within(baseElement).getByTestId('repair-go');
    fireEvent.click(go);
    expect(go.getAttribute('aria-busy')).toBe('true');
    expect(store().repairSession?.phase).toBe('choose');
    fireEvent.click(go);
    await act(async () => { await making.ended; });
    await vi.waitFor(() => expect(store().repairSession).toBeNull());
    expect(store().gridState!.objects.size).toBe(1271 + 2);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
    // The next repair this window asks starts unpressed.
    await act(async () => { await askRepair(); });
    expect(store().repairSession?.phase).toBe('choose');
    expect(within(baseElement).getByTestId('repair-go').getAttribute('aria-busy')).not.toBe('true');
  });
});

describe('the landmark repair while the automatic repair is landing', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('[PLAN-39] keeps its window with the repair busy and Cancel, Close and Export first unavailable until the plan has landed, then closes', async () => {
    await askRepair();
    const { baseElement } = render(<I18nProvider><LandmarkRepairWindow /></I18nProvider>);
    // A clock that moves 60 ms a reading for a while: the landing's first slice runs out.
    let reads = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => Math.min(++reads, 40) * 60);
    const go = within(baseElement).getByTestId('repair-go');
    fireEvent.click(go);
    const session = store().repairSession;
    if (session?.phase !== 'choose' || !session.landing) throw new Error('the plan is not landing');
    expect(go.getAttribute('aria-busy')).toBe('true');
    // The busy button fills a ring as the plan lands.
    expect(within(go).queryAllByTestId('progress-ring')).toHaveLength(1);
    expect((within(baseElement).getByText('Cancel').closest('button') as HTMLButtonElement).disabled).toBe(true);
    expect((within(baseElement).getByTestId('repair-export-first') as HTMLButtonElement).disabled).toBe(true);
    expect((within(baseElement).getByLabelText('Close') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(baseElement).getByText('Cancel'));
    expect(store().repairSession).toBe(session);
    await act(async () => { await session.landing!.landed; });
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(1271 + 2);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
  });
});
