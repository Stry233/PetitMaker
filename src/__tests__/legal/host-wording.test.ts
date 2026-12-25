/** A paragraph a document addresses to one platform's package is shown in that package alone. */
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: false, __PETIT_WEB_HOST__: 'taptap', __PETIT_TARGET__: 'cn' }); });

import { DISCLOSED_PROVIDERS } from '../../agent/providers/disclosed';
import { LEGAL } from '../../legal/config';
import { editionWording } from '../../legal/edition-wording';
import { inlineText, parseLegalMarkdown } from '../../legal/markdown';
import { DOCS, docBody } from '../../legal/registry';

/** The paragraphs of `body` as the reader sees them. */
function paragraphs(body: string): string[] {
  return parseLegalMarkdown(body).flatMap((node) => (node.t === 'p' ? [inlineText(node.children)] : []));
}

/** The paragraphs `source` marks for the TapTap package alone. */
function markedForPackage(source: string): string[] {
  return Array.from(source.matchAll(/<!-- host taptap: ([\s\S]*?) -->/g)).flatMap((marker) => paragraphs(marker[1]!));
}

describe('a paragraph for one platform\'s package', () => {
  it('is kept for the platform it names and dropped for the site, another platform and the offline edition', () => {
    const source = 'before\n\n<!-- host taptap: only there -->\n\nafter';
    expect(editionWording(source, false, 'taptap')).toContain('only there');
    for (const other of [editionWording(source, false, null), editionWording(source, false, 'elsewhere'), editionWording(source, true, 'taptap'), editionWording(source, true, null)]) {
      expect(other).not.toContain('only there');
      expect(other).not.toContain('<!--');
    }
  });

  it('stands in the privacy policy of the package it is marked for, in both languages, and nowhere in the site\'s', () => {
    for (const lang of ['zh', 'en'] as const) {
      const source = lang === 'zh' ? DOCS.privacy.source.zh! : DOCS.privacy.source.en;
      const marked = markedForPackage(source);
      expect(marked.length).toBeGreaterThan(0);
      const packaged = paragraphs(docBody('privacy', lang, LEGAL, DISCLOSED_PROVIDERS));
      const site = paragraphs(editionWording(source, false, null));
      for (const paragraph of marked) {
        expect(packaged).toContain(paragraph);
        expect(site).not.toContain(paragraph);
      }
    }
  });
});
