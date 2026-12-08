// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteRoot } from '../../../platform/build/site-root';
import { assetSizeKey } from '../../../platform/build/asset-sizes';

afterEach(() => { vi.unstubAllGlobals(); });

/** A page or worker at `href`; a worker has no document. */
function runAt(href: string, page: boolean): void {
  vi.stubGlobal('location', new URL(href));
  if (page) vi.stubGlobal('document', { baseURI: href });
}

describe('[UI-92] files of the site from a package served under any path', () => {
  it('finds the site root from the page and from a worker in assets/ under a relative base', () => {
    runAt('https://tools.example.com/tool/123/petitmaker/index.html', true);
    expect(siteRoot('./')).toBe('https://tools.example.com/tool/123/petitmaker/');
    vi.unstubAllGlobals();
    runAt('https://tools.example.com/tool/123/petitmaker/assets/map-check.worker-a1.js', false);
    expect(siteRoot('./')).toBe('https://tools.example.com/tool/123/petitmaker/');
    expect(assetSizeKey('https://tools.example.com/tool/123/petitmaker/moderation/ab12/nsfw/model.json', siteRoot('./'))).toBe('moderation/ab12/nsfw/model.json');
  });

  it('keeps an absolute base wherever the script runs', () => {
    runAt('https://petitmaker.cc/assets/map-check.worker-a1.js', false);
    expect(siteRoot('/')).toBe('https://petitmaker.cc/');
    expect(siteRoot('/Apollonius/')).toBe('https://petitmaker.cc/Apollonius/');
  });
});
