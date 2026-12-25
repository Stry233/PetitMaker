import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LEGAL } from '../../legal/config';
import { assertDocParity } from './parity-helpers';

// Translation parity. The generic helper in
// parity-helpers.ts is shared across docs; this file grows a case per
// bilingual authored doc as they are written.
describe('translation parity — bilingual legal docs', () => {
  it('privacy: en and zh are material equivalents', () => {
    assertDocParity('privacy', LEGAL);
  });

  it('privacy: Clear and restart is said to clear what the application saved, as the reset does, and not the site\'s storage', () => {
    // The reset removes the app's own databases and keys and leaves the rest of an origin a host may share.
    const english = readFileSync(fileURLToPath(new URL('../../legal/content/privacy.en.md', import.meta.url)), 'utf8');
    const sentence = english.split('\n').find((line) => line.startsWith('Clear and restart in Settings clears'));
    expect(sentence).toContain('the data this application has saved in the current browser');
    expect(sentence).not.toContain('for the current site');
  });

  it('terms: en and zh are material equivalents', () => {
    assertDocParity('terms', LEGAL);
  });

  it('about: en and zh are material equivalents', () => {
    assertDocParity('about', LEGAL);
  });

  it('contact: en and zh are material equivalents', () => {
    assertDocParity('contact', LEGAL);
  });
});
