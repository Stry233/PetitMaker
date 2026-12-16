// @vitest-environment jsdom
/** The planet level's − and + in Settings: one level a press, + past the last level to no limit and −
 *  back from it, with the farm plots the level allows read under it. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { renderWithI18n } from '../../_support/agent-panel';
import { useEditorStore } from '../../../state/store';
import { removePref } from '../../../platform/storage/prefs';
import { FARM_PLOTS, farmPlotsAt } from '../../../core/game/profile';
import { translate } from '../../../i18n/context';
import { GESTURE_TIMING, STEP_REPEAT_MS } from '../../../platform/input/gesture-timing';
import { PlanetLevelChoice } from '../../../ui/chrome/modals/settings/PlanetLevelChoice';

const level = translate('modal.settings_planet_level');
const press = (name: string): void => { act(() => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(() => { removePref('planetLevel'); useEditorStore.getState().setPlanetLevel(FARM_PLOTS.maxLevel); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const hold = (name: string, ms: number): void => {
  const button = screen.getByRole('button', { name });
  act(() => { fireEvent.pointerDown(button); });
  act(() => { vi.advanceTimersByTime(ms); });
  act(() => { fireEvent.pointerUp(button); });
};

describe('the planet level steps', () => {
  spec('UI-103', 'step one level a press and show the plots the level allows', () => {
    renderWithI18n(<PlanetLevelChoice />);
    press(`${level} ${FARM_PLOTS.maxLevel - 1}`);
    expect(useEditorStore.getState().planetLevel).toBe(FARM_PLOTS.maxLevel - 1);
    const shown = translate('modal.settings_planet_level_value', { level: FARM_PLOTS.maxLevel - 1, plots: farmPlotsAt(FARM_PLOTS.maxLevel - 1) });
    expect(screen.getByRole('status', { name: shown })).toBeTruthy();
  });

  spec('UI-103', 'reach no limit with + past the last level, and come back to it with −', () => {
    renderWithI18n(<PlanetLevelChoice />);
    press(translate('modal.settings_planet_level_unlimited'));
    expect(useEditorStore.getState().planetLevel).toBe('unlimited');
    expect(screen.getByRole('status', { name: translate('modal.settings_planet_level_unlimited') })).toBeTruthy();
    press(`${level} ${FARM_PLOTS.maxLevel}`);
    expect(useEditorStore.getState().planetLevel).toBe(FARM_PLOTS.maxLevel);
  });

  spec('UI-103', 'keep stepping while − or + is held, and stop at the ends of the levels', () => {
    vi.useFakeTimers();
    useEditorStore.getState().setPlanetLevel(10);
    renderWithI18n(<PlanetLevelChoice />);
    // One step on the press, then one each repeat once the press has held.
    hold(`${level} 11`, GESTURE_TIMING.pc.holdMs + 3 * STEP_REPEAT_MS);
    expect(useEditorStore.getState().planetLevel).toBe(15);
    act(() => { vi.advanceTimersByTime(10 * STEP_REPEAT_MS); });
    expect(useEditorStore.getState().planetLevel).toBe(15);
    hold(`${level} 16`, GESTURE_TIMING.pc.holdMs + 60 * STEP_REPEAT_MS);
    expect(useEditorStore.getState().planetLevel).toBe(FARM_PLOTS.maxLevel);
    hold(`${level} ${FARM_PLOTS.maxLevel - 1}`, GESTURE_TIMING.pc.holdMs + 60 * STEP_REPEAT_MS);
    expect(useEditorStore.getState().planetLevel).toBe(1);
  });
});
