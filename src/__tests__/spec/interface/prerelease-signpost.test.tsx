// @vitest-environment jsdom
/** A published build signposts itself as a pre-release on a candidate host and says nothing on the release. */
import { afterEach, describe, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { DevBuildNotice } from '../../../ui/chrome/guards/DevBuildNotice';
import { I18nProvider, translate } from '../../../i18n/context';
import { DEPLOY_TARGETS } from '../../../platform/build/deploy-targets';

vi.mock('../../../platform/build/build-info', async (original) => ({
  ...await original<typeof import('../../../platform/build/build-info')>(), APP_VERSION: '2.2.1100', IS_DEV_BUILD: false,
}));

declare const jsdom: { reconfigure(options: { url: string }): void };

/** The signpost a published build shows when its page is served from `origin`. */
function servedFrom(origin: string): void {
  jsdom.reconfigure({ url: `${origin}/` });
  render(<I18nProvider><DevBuildNotice /></I18nProvider>);
}

afterEach(cleanup);

describe('pre-release signpost', () => {
  for (const target of Object.values(DEPLOY_TARGETS)) {
    spec('UI-87', `on ${new URL(target.candidateOrigin).hostname} says it is the pre-release site and links to the release`, () => {
      servedFrom(target.candidateOrigin);
      expect(screen.getAllByRole('status').some((s) => s.textContent?.includes(translate('prerelease.notice')))).toBe(true);
      expect(screen.getByRole('link').getAttribute('href')).toMatch(/^https:\/\/petitmaker\./);
      expect(screen.getByText(`${translate('prerelease.watermark')} 2.2.1100`)).toBeTruthy();
    });

    spec('UI-87', `on ${new URL(target.canonicalOrigin).hostname} shows no notice and no watermark`, () => {
      servedFrom(target.canonicalOrigin);
      expect(screen.queryAllByRole('status').some((s) => s.textContent?.includes(translate('prerelease.notice')))).toBe(false);
      expect(screen.queryByText(new RegExp(translate('prerelease.watermark')))).toBeNull();
    });
  }
});
