// @vitest-environment jsdom
/**
 * Chromium fires its install offer once, as soon as the page qualifies, which on a first visit comes
 * before the app's module script has run. The offer is held from the page's first moment, so the
 * install controls stand however late the app starts listening.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { installWay, watchInstallOffer } from '../../../platform/device/app-install';

const EARLY = readFileSync('public/install-offer.js', 'utf8');

/** The browser's install offer, as Chromium fires it. */
const offer = (): Event => Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
  prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }),
});

let unwatch: (() => void) | null = null;
afterEach(() => { unwatch?.(); unwatch = null; });

describe('the install offer of a first visit', () => {
  spec('UI-79', 'is held when it comes before the app listens, so the install controls stand', () => {
    window.eval(EARLY);
    const early = offer();
    window.dispatchEvent(early);
    expect(early.defaultPrevented).toBe(true);
    unwatch = watchInstallOffer();
    expect(installWay()).toBe('dialog');
  });

  spec('UI-80', 'is let go when the app is installed before the app listens', () => {
    window.eval(EARLY);
    window.dispatchEvent(offer());
    window.dispatchEvent(new Event('appinstalled'));
    unwatch = watchInstallOffer();
    expect(installWay()).not.toBe('dialog');
  });
});
