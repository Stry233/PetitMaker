// @vitest-environment jsdom
// Settings' choices by keyboard: each group is one tab stop, and the arrows choose within it.
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { SettingsModal } from '../../../../../ui/chrome/modals/settings/SettingsModal';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { setStoreState } from '../../../../_support/store';


beforeEach(() => {
  setStoreState({ locale: 'en', uiZoom: 1 });
  localStorage.clear();
  useEditorStore.getState().setMotionPref('system');
});

describe('Settings radio groups by keyboard', () => {
  it('lets Tab reach only the chosen motion, and the arrows choose and focus the next one round the ends', () => {
    render(<I18nProvider><SettingsModal open onClose={() => {}} /></I18nProvider>);
    const group = screen.getByRole('radiogroup', { name: translateFor('en', 'modal.settings_motion') });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(radios[1]!, { key: 'ArrowRight' });
    expect(useEditorStore.getState().motionPref).toBe('full');
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[2]!, { key: 'ArrowRight' });
    expect(useEditorStore.getState().motionPref).toBe('reduced');
    expect(document.activeElement).toBe(radios[0]);
    fireEvent.keyDown(radios[0]!, { key: 'ArrowUp' });
    expect(useEditorStore.getState().motionPref).toBe('full');
  });
});
