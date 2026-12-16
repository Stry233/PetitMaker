// @vitest-environment jsdom
/**
 * An item's picture packed in an atlas that has not arrived holds its place with a plain block, never
 * an empty card, and draws once the atlas has loaded: fading in where the block was painted, at once
 * under reduced motion or where the atlas came before the first frame.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { IconImage } from '../../../ui/primitives/media/IconImage';
import type { IconArt } from '../../../assets/icon-urls';
import { retryHeldImages } from '../../../platform/async/art-retry';

/** Every picture the page started loading, in order. */
let loads: FakeImage[] = [];

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decoding = 'auto';
  complete = false;
  naturalWidth = 0;
  url = '';
  set src(url: string) { this.url = url; loads.push(this); }
  get src(): string { return this.url; }
}

let atlases = 0;
/** A packed icon in an atlas no earlier test has loaded. */
function packedArt(): IconArt {
  atlases += 1;
  return { url: `/catalog-atlas-${atlases}.png`, frame: { x: 0, y: 0, w: 64, h: 64, sheetW: 256, sheetH: 256 } };
}

function fail(url: string): void {
  act(() => { for (const img of loads.filter((l) => l.url === url)) img.onerror?.(); });
}

function arrive(url: string): void {
  act(() => { for (const img of loads.filter((l) => l.url === url)) { img.complete = true; img.naturalWidth = 256; img.onload?.(); } });
}

const box = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-icon-frame]')!;
const block = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-icon-wait]')!;
const picture = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-icon-sprite]')!;

describe('an item picture waits on a plain block until its atlas arrives', () => {
  beforeEach(() => { loads = []; vi.stubGlobal('Image', FakeImage); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  spec('UI-37', 'a picture whose atlas is pending shows the block, then fades in once it loads', async () => {
    const art = packedArt();
    const { container } = render(<IconImage art={art} width={96} height={96} />);
    expect(loads.map((l) => l.url)).toContain(art.url);
    expect(box(container).hasAttribute('data-icon-arrived')).toBe(false);
    expect(Number(block(container).style.opacity)).toBeGreaterThan(0);
    expect(picture(container).style.opacity).toBe('0');
    // The block is painted before the atlas arrives.
    await act(() => new Promise<void>((done) => { requestAnimationFrame(() => done()); }));

    arrive(art.url);
    expect(box(container).hasAttribute('data-icon-arrived')).toBe(true);
    expect(block(container).style.opacity).toBe('0');
    expect(picture(container).style.opacity).toBe('1');
    expect(picture(container).style.transition).toContain('opacity');
  });

  spec('UI-37', 'under reduced motion the arrived picture shows at once', () => {
    const art = packedArt();
    const { container } = render(<MotionConfig reducedMotion="always"><IconImage art={art} width={96} height={96} /></MotionConfig>);
    expect(Number(block(container).style.opacity)).toBeGreaterThan(0);
    arrive(art.url);
    expect(picture(container).style.opacity).toBe('1');
    expect(picture(container).style.transition).toBe('none');
  });

  spec('UI-37', 'a picture whose atlas has already arrived draws at once, with no block', () => {
    const art = packedArt();
    render(<IconImage art={art} width={96} height={96} />);
    arrive(art.url);
    cleanup();
    const { container } = render(<IconImage art={art} width={48} height={48} />);
    expect(block(container).style.opacity).toBe('0');
    expect(picture(container).style.opacity).toBe('1');
    expect(picture(container).style.transition).toBe('none');
  });

  spec('UI-25', 'a picture whose atlas failed to load keeps its block and draws once a retry loads the atlas', () => {
    const art = packedArt();
    const { container } = render(<IconImage art={art} width={96} height={96} />);
    fail(art.url);
    expect(picture(container).style.opacity).toBe('0');
    expect(document.documentElement.style.cssText).not.toContain(art.url);
    loads = [];
    retryHeldImages();
    expect(loads.map((l) => l.url)).toEqual([art.url]);
    arrive(art.url);
    expect(picture(container).style.opacity).toBe('1');
    expect(document.documentElement.style.cssText).toContain(art.url);
  });
});
