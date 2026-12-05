import { afterEach, describe, expect, it, vi } from 'vitest';

const SHEETS = [{ url: '/assets/catalog-atlas-a.webp', avif: '/assets/catalog-atlas-a.avif', w: 64, h: 64 }];

/** `icon-urls` over a packed table of one atlas, with the boot's AVIF probe answered `decodes`. */
async function iconsWhereAvif(decodes: boolean) {
  vi.resetModules();
  vi.doMock('../../assets/catalog-icons', () => ({ CATALOG_PICTURES: { files: {}, sheets: SHEETS, frames: { 'tree-oak': [0, 4, 4, 32, 40] } } }));
  vi.doMock('../../platform/device/image-format', () => ({ decodesAvif: () => decodes }));
  return import('../../assets/icon-urls');
}

afterEach(() => { vi.doUnmock('../../assets/catalog-icons'); vi.doUnmock('../../platform/device/image-format'); });

describe('item pictures packed into atlases', () => {
  it('draw from the AVIF sheet where the engine decodes AVIF', async () => {
    const icons = await iconsWhereAvif(true);
    expect(icons.iconArt('tree-oak')).toEqual({ url: SHEETS[0]!.avif, frame: { x: 4, y: 4, w: 32, h: 40, sheetW: 64, sheetH: 64 } });
    expect(icons.allIconUrls()).toContain(SHEETS[0]!.avif);
    expect(icons.allIconUrls()).not.toContain(SHEETS[0]!.url);
  });

  it('draw from the WebP sheet where it does not, and fetch no AVIF', async () => {
    const icons = await iconsWhereAvif(false);
    expect(icons.iconArt('tree-oak')?.url).toBe(SHEETS[0]!.url);
    expect(icons.allIconUrls()).not.toContain(SHEETS[0]!.avif);
  });
});
