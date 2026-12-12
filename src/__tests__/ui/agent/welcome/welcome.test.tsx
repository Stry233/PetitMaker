// @vitest-environment jsdom
/** The panel's two welcomes: one list of recommended tasks, the open map's proposals ahead once connected. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { translateFor } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { KeylessWelcome } from '../../../../ui/agent/welcome/KeylessWelcome';
import type { ProposalIdea } from '../../../../ui/agent/welcome/propose';
import { TaskList, type TaskRow } from '../../../../ui/agent/welcome/TaskList';
import { kindPicture, taskPicture } from '../../../../ui/agent/welcome/task-pictures';
import { TASK_POOL, taskNames } from '../../../../ui/agent/welcome/tasks';
import { Welcome } from '../../../../ui/agent/welcome/Welcome';
import { renderWithI18n } from '../../../_support/agent-panel';

const POND: ProposalIdea = {
  kind: 'pond', dir: 'north', params: { n: 4 }, art: { shape: 'pond', cx: 10, cy: 6, rx: 2, ry: 2 },
  capKey: 'agent.sketch_pond_cap', orderKey: 'agent.sketch_pond_order', dirKey: 'agent.sketch_dir_north',
};
const LANE: ProposalIdea = {
  kind: 'lane', dir: 'west', params: { n: 12 }, art: { shape: 'lane', from: { x: 20, y: 20 }, via: { x: 14, y: 18 }, to: { x: 8, y: 20 }, width: 1 },
  capKey: 'agent.sketch_lane_cap', orderKey: 'agent.sketch_lane_order', dirKey: 'agent.sketch_dir_west',
};

/** The order a row hands on, as the locale table words it. */
const orderOf = (idea: ProposalIdea) => translateFor('en', idea.orderKey, { dir: translateFor('en', idea.dirKey), ...idea.params });

/** A source of draws that walks a fixed cycle, so a test names the rows it expects. */
function fixedRandom(): () => number {
  let n = 0;
  return () => ((n++ * 7) % 10) / 10;
}

const ROWS: TaskRow[] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, testId: 'row', picture: '', name: `task ${id}`, caption: `line ${id}` }));
const names = () => screen.getAllByTestId('row').map((row) => row.textContent);

beforeEach(() => { useEditorStore.setState({ locale: 'en', viewMode: '2d' }); });

/** The rows on screen under `testId`: the words each says and the picture it shows. */
const rowsShown = (testId: string) => screen.getAllByTestId(testId).map((row) => ({
  words: row.textContent, picture: within(row).getByRole('presentation').getAttribute('src'),
}));
/** The pool's pictures as `view` shows the places. */
const poolPictures = (view: '2d' | '3d') => TASK_POOL.map((task) => taskPicture(task.id, view));

describe('the connected welcome', () => {
  it('hands a pressed proposal\'s order to the field, word for word', () => {
    const onOrder = vi.fn();
    renderWithI18n(<Welcome ideas={[LANE, POND]} held={null} onOrder={onOrder} random={fixedRandom()} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(orderOf(POND).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }));
    expect(onOrder).toHaveBeenCalledExactlyOnceWith(orderOf(POND));
  });

  it('lists the map\'s proposals ahead of the recommended tasks', () => {
    renderWithI18n(<Welcome ideas={[LANE, POND]} held={null} onOrder={() => {}} random={fixedRandom()} />);
    const rows = screen.getAllByRole('button').map((row) => row.getAttribute('data-testid'));
    expect(rows.slice(0, 2)).toEqual(['welcome-proposal', 'welcome-proposal']);
    expect(rows.slice(2).every((id) => id === 'welcome-sample')).toBe(true);
    expect(rows.length).toBeGreaterThan(2);
  });

  it('pictures a proposal and a task as the view the map is in shows such a place', () => {
    renderWithI18n(<Welcome ideas={[LANE, POND]} held={null} onOrder={() => {}} random={fixedRandom()} />);
    expect(rowsShown('welcome-proposal').map((row) => row.picture)).toEqual([kindPicture('lane', '2d'), kindPicture('pond', '2d')]);
    for (const row of rowsShown('welcome-sample')) expect(poolPictures('2d')).toContain(row.picture);
    act(() => { useEditorStore.setState({ viewMode: '3d' }); });
    expect(rowsShown('welcome-proposal').map((row) => row.picture)).toEqual([kindPicture('lane', '3d'), kindPicture('pond', '3d')]);
    for (const row of rowsShown('welcome-sample')) expect(poolPictures('3d')).toContain(row.picture);
  });

  it('marks as chosen only the row whose order the field holds', () => {
    const random = fixedRandom();
    const view = renderWithI18n(<Welcome ideas={[LANE, POND]} held={orderOf(LANE)} onOrder={() => {}} random={random} />);
    const pressed = () => screen.getAllByRole('button').map((row) => row.getAttribute('aria-pressed'));
    expect(pressed().filter((state) => state === 'true')).toHaveLength(1);
    expect(pressed()[0]).toBe('true');
    view.rerender(<Welcome ideas={[LANE, POND]} held={`${orderOf(LANE)} and a bench`} onOrder={() => {}} random={random} />);
    expect(pressed()).not.toContain('true');
  });

  it('hands a recommended task\'s order to the field on a map that offers nothing', () => {
    const onOrder = vi.fn();
    renderWithI18n(<Welcome ideas={[]} held={null} onOrder={onOrder} random={fixedRandom()} />);
    const rows = screen.getAllByTestId('welcome-sample');
    fireEvent.click(rows[0]!);
    const orders = TASK_POOL.map((task) => translateFor('en', task.orderKey, taskNames('en')));
    expect(onOrder).toHaveBeenCalledOnce();
    expect(orders).toContain(onOrder.mock.calls[0]![0]);
  });
});

describe('the keyless welcome', () => {
  it('pictures each task as the view the map is in shows the place, and changes with the view', () => {
    renderWithI18n(<KeylessWelcome random={fixedRandom()} />);
    const flat = rowsShown('welcome-sample');
    expect(flat.length).toBeGreaterThan(0);
    for (const row of flat) expect(poolPictures('2d')).toContain(row.picture);
    act(() => { useEditorStore.setState({ viewMode: '3d' }); });
    const lifted = rowsShown('welcome-sample');
    expect(lifted.map((row) => row.words)).toEqual(flat.map((row) => row.words));
    // Each row keeps its task: the picture it shows now is the 3D one of the task it showed in 2D.
    expect(lifted.map((row) => poolPictures('3d').indexOf(row.picture!))).toEqual(flat.map((row) => poolPictures('2d').indexOf(row.picture!)));
    act(() => { useEditorStore.setState({ viewMode: '2d' }); });
    expect(rowsShown('welcome-sample')).toEqual(flat);
  });

  it('shows recommended tasks as pictures and words, none of them a control', () => {
    renderWithI18n(<KeylessWelcome random={fixedRandom()} />);
    const samples = screen.getAllByTestId('welcome-sample');
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) expect(within(sample).queryAllByRole('button')).toHaveLength(0);
    expect(samples.some((sample) => sample.closest('button'))).toBe(false);
  });
});

describe('the list of recommended tasks', () => {
  it('shows no task twice and gives a row to a task not shown at each turn', async () => {
    const random = fixedRandom();
    const view = renderWithI18n(<TaskList rows={ROWS} beat={0} random={random} />);
    const before = names();
    expect(new Set(before).size).toBe(before.length);
    view.rerender(<TaskList rows={ROWS} beat={1} random={random} />);
    await waitFor(() => expect(names()).not.toEqual(before));
    const after = names();
    expect(after).toHaveLength(before.length);
    expect(new Set(after).size).toBe(after.length);
    expect(after.filter((name) => !before.includes(name))).toHaveLength(1);
  });

  it('keeps its rows while the pointer or the focus is on it', () => {
    const random = fixedRandom();
    const view = renderWithI18n(<TaskList rows={ROWS} beat={0} onPick={() => {}} random={random} />);
    const before = names();
    fireEvent.pointerEnter(screen.getAllByTestId('row')[0]!.parentElement!.parentElement!.parentElement!);
    view.rerender(<TaskList rows={ROWS} beat={1} onPick={() => {}} random={random} />);
    expect(names()).toEqual(before);
    fireEvent.pointerLeave(screen.getAllByTestId('row')[0]!.parentElement!.parentElement!.parentElement!);
    fireEvent.focus(screen.getAllByTestId('row')[0]!);
    view.rerender(<TaskList rows={ROWS} beat={2} onPick={() => {}} random={random} />);
    expect(names()).toEqual(before);
  });

  it('never gives away the row that is chosen', async () => {
    const random = fixedRandom();
    const view = renderWithI18n(<TaskList rows={ROWS} beat={0} onPick={() => {}} random={random} />);
    const chosen = ROWS.find((row) => names()[0]!.includes(row.name))!;
    for (let beat = 1; beat <= 8; beat++) {
      view.rerender(<TaskList rows={ROWS} beat={beat} chosen={chosen.id} onPick={() => {}} random={random} />);
      await waitFor(() => expect(names()).toHaveLength(3));
      expect(names().some((name) => name!.includes(chosen.name))).toBe(true);
    }
  });
});
