import { afterEach, describe, expect, it, vi } from 'vitest';

type Edition = typeof import('../../../platform/build/edition');
type Legal = typeof import('../../../legal/config');

/** The edition and legal modules as the mainland web build for `host` evaluates them; no host is the site. */
async function build(host: string): Promise<{ edition: Edition; legal: Legal }> {
  vi.resetModules();
  vi.stubGlobal('__PETIT_LITE__', false);
  vi.stubGlobal('__PETIT_WEB_HOST__', host);
  vi.stubGlobal('__PETIT_TARGET__', 'cn');
  return { edition: await import('../../../platform/build/edition'), legal: await import('../../../legal/config') };
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('[UI-92] the TapTap package', () => {
  it('keeps every capability of the web edition but what needs the site\'s own address', async () => {
    const { edition: site } = await build('');
    const { edition: taptap } = await build('taptap');
    const differing = (Object.keys(site) as (keyof Edition)[])
      .filter((name) => /^(?:SUPPORTS|ADVISES|ON)_/.test(name) && site[name] !== taptap[name]);
    expect(differing.sort()).toEqual(['ADVISES_OTHER_BROWSER', 'ON_OWN_SITE', 'SUPPORTS_APP_INSTALL', 'SUPPORTS_OUTSIDE_AGENT', 'SUPPORTS_SIGN_IN']);
    expect([taptap.SUPPORTS_SIGN_IN, taptap.SUPPORTS_APP_INSTALL, taptap.ADVISES_OTHER_BROWSER]).toEqual([false, false, false]);
    expect(taptap.SUPPORTS_OUTSIDE_AGENT).toBe(false);
    expect(taptap.SUPPORTS_ASSISTANT).toBe(true);
    expect(taptap.EDITION_LOCALES).toEqual(site.EDITION_LOCALES);
  });

  it('leaves About\'s sponsorship links out, since the platform\'s tool programme lets a tool hold no payment entry', async () => {
    const { edition: site } = await build('');
    const { edition: taptap } = await build('taptap');
    expect([site.SHOWS_SUPPORT_LINKS, taptap.SHOWS_SUPPORT_LINKS]).toEqual([true, false]);
    expect(taptap.SUPPORTS_EXTERNAL_LINKS).toBe(true);
  });

  it('shows no filing numbers and says the platform hosts its files', async () => {
    const { legal: site } = await build('');
    const { legal: taptap } = await build('taptap');
    expect(site.LEGAL.icpNumber).not.toBeNull();
    expect([taptap.LEGAL.icpNumber, taptap.LEGAL.icpUrl, taptap.LEGAL.psbNumber, taptap.LEGAL.psbUrl]).toEqual([null, null, null, null]);
    expect(taptap.LEGAL.privacyHostNetwork).not.toEqual(site.LEGAL.privacyHostNetwork);
    expect(taptap.LEGAL.canonicalOrigin).toBe(site.LEGAL.canonicalOrigin);
  });

  it('leaves sign-in, the outside agent and installing as an app out of Help, and the site\'s Help unchanged', async () => {
    const help = async (host: string) => {
      await build(host);
      const { HELP_PAGES } = await import('../../../editor/help/catalog');
      const anchors = (id: 'agent-setup' | 'settings') => HELP_PAGES[id].sections.map((s) => ('anchor' in s ? s.anchor : null));
      const immersive = HELP_PAGES.settings.sections.find((s) => 'anchor' in s && s.anchor === 'settings-immersive');
      return { setup: anchors('agent-setup'), immersive: immersive && 'bodyKeys' in immersive ? immersive.bodyKeys : null };
    };
    const [site, taptap] = [await help(''), await help('taptap')];
    const siteOnly = ['agsetup-signin', 'agsetup-outside'];
    expect(site.setup).toEqual(expect.arrayContaining(siteOnly));
    expect(taptap.setup).toEqual(site.setup.filter((anchor) => !siteOnly.includes(anchor ?? '')));
    expect(site.immersive).toEqual(['help.settings.immersive_b1', 'help.settings.install_b1', 'help.settings.install_b2', 'help.settings.install_b3']);
    expect(taptap.immersive).toEqual(['help.settings.immersive_hosted_b1']);
  });
});
