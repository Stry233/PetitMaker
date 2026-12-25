// @vitest-environment jsdom
/** About's rosters: a credited member's card opens their page, and a person without a page is shown by
 *  name with nothing to follow. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const NO_PAGE = vi.hoisted(() => ({ name: 'Sam Roe', sort: 'samroe', profileId: 'samroe', home: 'none' } as const));
vi.mock('../../../../../legal/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../legal/config')>();
  return { ...actual, LEGAL: { ...actual.LEGAL, acknowledgements: [...actual.LEGAL.acknowledgements, NO_PAGE] } };
});

import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import { LEGAL, memberUrl } from '../../../../../legal/config';
import { AboutView } from '../../../../../ui/chrome/modals/about/AboutView';

afterEach(cleanup);

describe('About rosters', () => {
  it('links each member to their page and shows a person without one as a name alone', () => {
    render(<I18nProvider><AboutView wide={false} onOpenDoc={() => {}} rowRefs={{ current: {} }} /></I18nProvider>);
    for (const member of [...LEGAL.team, ...LEGAL.acknowledgements]) {
      const url = memberUrl(member);
      const link = screen.queryByRole('link', { name: translateFor('en', 'about.team_link', { name: member.name }) });
      const name = screen.getByText(member.name);
      if (url === null) {
        expect(link, `${member.name} has no page to link`).toBeNull();
        expect(name.closest('a')).toBeNull();
      } else {
        expect(link?.getAttribute('href')).toBe(url);
        expect(name.closest('a')).toBe(link);
      }
    }
    expect(memberUrl(NO_PAGE)).toBeNull();
  });
});
