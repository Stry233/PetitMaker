// @vitest-environment jsdom
/** The tags and the areas the panel stands on the map for the helpers of its running job. */
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { getMapTemplate } from '../../../../config/maps/index';
import { createGridState } from '../../../../core/model/planet/template';
import type { ActiveView, WorkZone } from '../../../../tools/pointer/runtime';
import { useEditorStore } from '../../../../state/store';
import { setActiveView } from '../../../../view/active-view';
import { helperColor } from '../../../../ui/agent/glyphs/helper-forms';
import { emptyView, type HelperState, type HelperView, type PanelView } from '../../../../agent/panel';
import { translateFor } from '../../../../i18n/context';
import type { TextKey } from '../../../../i18n/keys';
import { jobHelpers } from '../../../../ui/agent/derive/helpers';
import { SiteMarks } from '../../../../ui/agent/site/SiteMarks';
import { usePanelSite } from '../../../../ui/agent/site/use-panel-site';
import { makeJob, renderWithI18n } from '../../../_support/agent-panel';
import { resetStore, setStoreState } from '../../../_support/store';

const label = (key: TextKey): string => translateFor('en', key);

function helper(name: string, state: HelperState, doing?: string): HelperView {
  return {
    label: name, task: 'raise a terrace', area: { origin: { x: 2, y: 2 }, width: 8, height: 8 }, state,
    turn: { n: 1, of: 20 }, ops: [], ...(doing ? { doing } : {}),
  };
}

/** A running job that briefed one helper per call, in this order. */
const HELPERS: Record<string, HelperView> = {
  west: helper('West terrace', 'working', 'paint_terrain'),
  east: helper('East terrace', 'thinking'),
  north: helper('North terrace', 'waiting', 'place_object'),
  south: helper('South terrace', 'done'),
  far: helper('Far terrace', 'stopped'),
  lost: helper('Lost terrace', 'failed'),
};
const VIEW: PanelView = emptyView({
  phase: 'executing',
  current: makeJob({
    ops: Object.keys(HELPERS).map((callId) => ({ callId, name: 'delegate_task', status: 'run' as const, summary: '', isRead: false })),
  }),
});

/** The job's helpers as the column counts them, standing as `helpers` says. */
const briefed = (helpers: Record<string, HelperView>) => jobHelpers(VIEW.current!, (row) => helpers[row.callId]);

/** The column's marks as it mounts them: the helpers its site reads, on the layer over the map. */
function Marks({ shown, helpers = HELPERS }: { shown: boolean; helpers?: Record<string, HelperView> }) {
  const cover = useRef<HTMLDivElement>(null);
  const site = usePanelSite({ view: VIEW, restored: false, helpers: briefed(helpers), cover });
  return <SiteMarks shown={shown} helpers={site.helpers} cover={cover}><div ref={cover} /></SiteMarks>;
}

/** A view that draws the zones it is told of and records them. */
function standView(): () => readonly WorkZone[] {
  let drawn: readonly WorkZone[] = [];
  const noop = () => {};
  setActiveView({
    projection: { cellToScreen: (x: number, y: number) => ({ x: x * 4, y: y * 4, scale: 1 }) },
    overlay: new Proxy({ showWorkZones: (zones: readonly WorkZone[]) => { drawn = zones; } }, { get: (part, key) => Reflect.get(part, key) ?? noop }),
    camera: {},
  } as unknown as ActiveView);
  return () => drawn;
}

const tags = (): HTMLElement[] => screen.queryAllByTestId('helper-tag');

beforeEach(() => resetStore());
afterEach(() => { setActiveView(null); vi.useRealTimers(); });

describe('the helpers\' tags on the map', () => {
  it('[ASST-62] tag each helper at work with its name and what it is doing or where it stands, and none that has finished', () => {
    renderWithI18n(<Marks shown />);
    expect(tags()).toHaveLength(3);
    const [west, east, north] = tags();
    expect(within(west!).getByText('West terrace')).toBeTruthy();
    expect(within(west!).getByText(label('agent.verb_paint_terrain'))).toBeTruthy();
    expect(within(east!).getByText('East terrace')).toBeTruthy();
    expect(within(east!).getByText(label('agent.helper_thinking'))).toBeTruthy();
    expect(within(north!).getByText('North terrace')).toBeTruthy();
    expect(within(north!).getByText(label('agent.helper_waiting'))).toBeTruthy();
    for (const gone of ['South terrace', 'Far terrace', 'Lost terrace']) expect(screen.queryByText(gone)).toBeNull();
  });

  it('[ASST-62] stand only while the panel is open', () => {
    renderWithI18n(<Marks shown={false} />);
    expect(tags()).toHaveLength(0);
  });

  it('[ASST-62] take no press', () => {
    renderWithI18n(<Marks shown />);
    const layer = screen.getByTestId('site-marks');
    expect(getComputedStyle(layer).pointerEvents).toBe('none');
    expect(layer.querySelectorAll('button, a, input, [role], [tabindex]')).toHaveLength(0);
  });
});

describe('the helpers\' areas on the map', () => {
  beforeEach(() => setStoreState({ gridState: createGridState(getMapTemplate(undefined)) }));

  it('[ASST-63] draws each working helper\'s area in its mark\'s colour under its name, and none that has finished', () => {
    const drawn = standView();
    renderWithI18n(<Marks shown />);
    expect(drawn().map(({ id, label, color, rect }) => [id, label, color, rect])).toEqual(
      ['West terrace', 'East terrace', 'North terrace'].map((name, ordinal) => [
        Object.keys(HELPERS)[ordinal], name, helperColor(ordinal), { x: 2, y: 2, w: 8, h: 8 },
      ]),
    );
  });

  it('[ASST-63] is never one of the map\'s notes and takes no undo step', () => {
    const drawn = standView();
    const before = useEditorStore.getState();
    const depth = before.commandExecutor?.historyDepth();
    const notes = JSON.stringify(before.gridState?.annotations ?? null);
    renderWithI18n(<Marks shown />);
    expect(drawn()).toHaveLength(3);
    const after = useEditorStore.getState();
    expect(JSON.stringify(after.gridState?.annotations ?? null)).toBe(notes);
    expect(after.annotationsEpoch).toBe(before.annotationsEpoch);
    expect(after.commandExecutor?.historyDepth()).toBe(depth);
    expect(after.annotationDraft).toBeNull();
  });

  it('[ASST-63] leaves with its tag when the helper ends, and with the panel', async () => {
    const drawn = standView();
    const { rerender } = renderWithI18n(<Marks shown />);
    rerender(<Marks shown helpers={{ ...HELPERS, west: helper('West terrace', 'done') }} />);
    expect(drawn().map((zone) => zone.label)).toEqual(['East terrace', 'North terrace']);
    await waitFor(() => expect(screen.queryByText('West terrace')).toBeNull());
    rerender(<Marks shown={false} />);
    expect(drawn()).toHaveLength(0);
  });

  it('[ASST-63] keeps a helper that failed marked for a moment, saying so, and then clears it', () => {
    vi.useFakeTimers();
    const drawn = standView();
    const { rerender } = renderWithI18n(<Marks shown />);
    rerender(<Marks shown helpers={{ ...HELPERS, west: helper('West terrace', 'failed') }} />);
    expect(drawn().map((zone) => zone.label)).toContain('West terrace');
    const west = tags().find((tag) => within(tag).queryByText('West terrace'));
    expect(within(west!).getByText(label('agent.helper_failed'))).toBeTruthy();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(drawn().map((zone) => zone.label)).toEqual(['East terrace', 'North terrace']);
    // A helper that had failed before the map marked it is never marked.
    expect(screen.queryByText('Lost terrace')).toBeNull();
  });
});
