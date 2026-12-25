// @vitest-environment jsdom
/** About in the TapTap package: the platform's tool programme lets a tool hold no payment entry, so the
 *  sponsorship links are left out and the window's other rows stay. */
import { afterEach, describe, expect, vi } from 'vitest';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: false, __PETIT_WEB_HOST__: 'taptap', __PETIT_TARGET__: 'cn' }); });

import { cleanup, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { AboutView } from '../../../ui/chrome/modals/about/AboutView';

afterEach(cleanup);

describe('About in the TapTap package', () => {
  spec('UI-92', 'shows no sponsorship links and keeps its team and documents', () => {
    render(<I18nProvider><AboutView wide={false} onOpenDoc={() => {}} rowRefs={{ current: {} }} /></I18nProvider>);
    expect(screen.queryByTestId('sponsorship-links')).toBeNull();
    expect(screen.getByTestId('team-grid')).toBeTruthy();
  });
});
