// @vitest-environment jsdom
/**
 * Where a package packs catalog icons into atlases, a shelf card and a selection thumb show the
 * icon's own part of its atlas: a sprite exactly the drawn frame's size, with the atlas scaled and
 * shifted under it so the frame's corner meets the sprite's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { resetStore, setStoreState } from '../../_support/store';
import { I18nProvider } from '../../../i18n/context';
import { ScaleProvider } from '../../../ui/design/scale';
import { ItemCard } from '../../../ui/shell/bars/objects/ItemCard';
import { Thumb } from '../../../ui/chrome/floating/SelectionCard';
import { getCatalogItem } from '../../../state/catalog';
import { iconArt } from '../../../assets/icon-urls';
import { IconImage } from '../../../ui/primitives/IconImage';

const SHEET = 'data:image/webp;base64,c2hlZXQ=';
/** An atlas no other test draws from, so its first sprite meets it unset. */
const LATER_SHEET = 'data:image/webp;base64,bGF0ZXI=';
vi.mock('../../../assets/catalog-icons', () => ({
  CATALOG_PICTURES: {
    files: { 'whole-picture': 'data:image/png;base64,d2hvbGU=' },
    sheets: [{ url: 'data:image/webp;base64,c2hlZXQ=', w: 512, h: 256 }, { url: 'data:image/webp;base64,bGF0ZXI=', w: 256, h: 256 }],
    // A tall frame, so contain fitting it in a square leaves room beside it.
    frames: { 'tree-apple': [0, 200, 40, 100, 160], 'later-frame': [1, 0, 0, 64, 64] },
  },
}));

beforeEach(() => { resetStore(); setStoreState({ locale: 'en' }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The sprite inside a frame's box, and the numbers its style carries. */
function sprite(root: HTMLElement) {
  const box = root.querySelector<HTMLElement>('[data-icon-frame]')!;
  const inner = box.firstElementChild as HTMLElement;
  const [sizeW, sizeH] = inner.style.backgroundSize.split(' ').map(parseFloat);
  const [posX, posY] = inner.style.backgroundPosition.split(' ').map(parseFloat);
  return {
    box, inner, sizeW: sizeW!, sizeH: sizeH!, posX: posX!, posY: posY!,
    w: parseFloat(inner.style.width), h: parseFloat(inner.style.height),
    left: parseFloat(inner.style.left), top: parseFloat(inner.style.top),
  };
}

/** The frame's corner lands on the sprite's, at one scale for the atlas and the frame. */
function expectFrameDrawn(s: ReturnType<typeof sprite>, frame = { x: 200, y: 40, w: 100, h: 160 }): void {
  const scale = s.w / frame.w;
  expect(s.h / frame.h).toBeCloseTo(scale, 6);
  expect(s.sizeW).toBeCloseTo(512 * scale, 6);
  expect(s.sizeH).toBeCloseTo(256 * scale, 6);
  expect(s.posX).toBeCloseTo(-frame.x * scale, 6);
  expect(s.posY).toBeCloseTo(-frame.y * scale, 6);
  expect(s.inner.style.backgroundImage).toMatch(/^var\(--icon-sheet-\d+\)$/);
  const name = /var\((--icon-sheet-\d+)\)/.exec(s.inner.style.backgroundImage)![1]!;
  expect(document.documentElement.style.getPropertyValue(name)).toBe(`url("${SHEET}")`);
}

describe('a packed catalog icon', () => {
  it('resolves to its frame of the atlas', () => {
    expect(iconArt('tree-apple')).toEqual({ url: SHEET, frame: { x: 200, y: 40, w: 100, h: 160, sheetW: 512, sheetH: 256 } });
  });

  it('draws on a shelf card as its frame, sized by the frame\'s own shape', async () => {
    const view = render(
      <MotionConfig reducedMotion="always"><I18nProvider><ScaleProvider value={1}>
        <ItemCard item={getCatalogItem('tree-apple')!} placed={0} selected={false} onToggle={() => {}} onReach={() => {}} carries={false} />
      </ScaleProvider></I18nProvider></MotionConfig>,
    );
    await waitFor(() => expect(view.container.querySelector<HTMLElement>('[data-icon-frame]')?.style.visibility).toBe(''));
    const s = sprite(view.container);
    expect([...view.container.querySelectorAll('img')].filter((img) => img.src === SHEET), 'no picture of the whole atlas').toEqual([]);
    // The box takes the frame's shape to the pixel the scale rounds to, so the sprite fills it.
    expect(parseFloat(s.box.style.width) - s.w).toBeLessThan(1);
    expect(parseFloat(s.box.style.height) - s.h).toBeLessThan(1);
    expect(s.left).toBeCloseTo((parseFloat(s.box.style.width) - s.w) / 2, 6);
    expect(s.top).toBeCloseTo((parseFloat(s.box.style.height) - s.h) / 2, 6);
    expectFrameDrawn(s);
  });

  it('draws a whole picture one card loaded on every card mounted after it from that card\'s first frame', () => {
    const item = { ...getCatalogItem('tree-apple')!, icon: 'whole-picture' };
    const card = () => render(
      <MotionConfig reducedMotion="always"><I18nProvider><ScaleProvider value={1}>
        <ItemCard item={item} placed={0} selected={false} onToggle={() => {}} onReach={() => {}} carries={false} />
      </ScaleProvider></I18nProvider></MotionConfig>,
    ).container.querySelector<HTMLImageElement>('img[src^="data:image/png"]')!;
    const first = card();
    expect(first.style.visibility, 'hidden until its shape is known').toBe('hidden');
    Object.defineProperty(first, 'naturalWidth', { value: 120 });
    Object.defineProperty(first, 'naturalHeight', { value: 80 });
    act(() => { fireEvent.load(first); });
    expect(first.style.visibility).toBe('');
    expect(card().style.visibility).toBe('');
  });

  it('draws in a selection thumb as its frame, centred where the square leaves room', () => {
    const view = render(<Thumb art={iconArt('tree-apple')} />);
    const s = sprite(view.container);
    const side = parseFloat(s.box.style.width);
    expect(parseFloat(s.box.style.height)).toBe(side);
    expect(s.h).toBeCloseTo(side, 6);
    expect(s.w).toBeCloseTo(side * 100 / 160, 6);
    expect(s.left).toBeCloseTo((side - s.w) / 2, 6);
    expect(s.top).toBeCloseTo(0, 6);
    expectFrameDrawn(s);
  });

  it('paints a lazy frame\'s atlas only once its box comes near the viewport, and at once once that atlas is set', () => {
    let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { seen = callback; }
      observe() {}
      disconnect() {}
    });
    const first = render(<IconImage art={iconArt('later-frame')!} width={40} height={40} loading="lazy" />);
    const inner = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-icon-frame] > span')!;
    expect(inner(first.container).style.backgroundImage).toBe('');
    act(() => seen!([{ isIntersecting: true }]));
    expect(inner(first.container).style.backgroundImage).toMatch(/^var\(--icon-sheet-\d+\)$/);
    const name = /var\((--icon-sheet-\d+)\)/.exec(inner(first.container).style.backgroundImage)![1]!;
    expect(document.documentElement.style.getPropertyValue(name)).toBe(`url("${LATER_SHEET}")`);
    // A box mounted far from the viewport after its atlas was set draws its frame from its first paint.
    const next = render(<IconImage art={iconArt('later-frame')!} width={40} height={40} loading="lazy" />);
    expect(inner(next.container).style.backgroundImage).toBe(`var(${name})`);
  });
});
