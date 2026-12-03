// @vitest-environment jsdom
// measureTargets names no particular target and is pure geometry over the marked elements.
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { measureTargets, sheetRoomBesideClip } from '../../../../ui/chrome/tour/measure';
import { tourTargetAttr } from '../../../../ui/chrome/tour/steps';
import { poseLegacyZoom } from '../../../_support/legacy-zoom';

afterEach(cleanup);

describe('measureTargets', () => {
  it('returns null when the target is not on screen', () => {
    expect(measureTargets(['bar'])).toBeNull();
  });

  it('measures the marked element', () => {
    render(<div {...tourTargetAttr('bar')} />);
    const el = document.querySelector('[data-tour-target="bar"]') as HTMLElement;
    // jsdom gives every element a zero rect, so the value has to be supplied to assert on it.
    el.getBoundingClientRect = () => ({ x: 10, y: 20, width: 30, height: 40, top: 20, left: 10, right: 40, bottom: 60, toJSON: () => ({}) }) as DOMRect;
    const rect = measureTargets(['bar']);
    expect(rect?.left).toBe(10);
    expect(rect?.width).toBe(30);
  });

  it('ignores an element with no size, which is one that has not laid out yet', () => {
    render(<div {...tourTargetAttr('menu')} />);
    expect(measureTargets(['menu'])).toBeNull();
  });
});

describe('measureTargets on an engine that measures zoomed subtrees in their own pixels', () => {
  it('reports the target in screen pixels', () => {
    render(<div data-testid="frame"><div {...tourTargetAttr('bar')} /></div>);
    const frame = document.querySelector('[data-testid="frame"]')!;
    const el = document.querySelector('[data-tour-target="bar"]') as HTMLElement;
    el.getBoundingClientRect = () => ({ x: 10, y: 20, width: 30, height: 40, top: 20, left: 10, right: 40, bottom: 60, toJSON: () => ({}) }) as DOMRect;
    const restore = poseLegacyZoom((node) => (node === frame ? 0.5 : 1));
    try {
      const rect = measureTargets(['bar']);
      expect(rect?.left).toBe(5);
      expect(rect?.top).toBe(10);
      expect(rect?.width).toBe(15);
    } finally {
      restore();
    }
  });
});

describe('measureTargets over several targets', () => {
  it('rings the box around every target shown, and skips one that is not', () => {
    render(<><div {...tourTargetAttr('brush')} /><div {...tourTargetAttr('eraser')} /><div {...tourTargetAttr('fit')} /></>);
    const at = (id: string, left: number, top: number) => {
      (document.querySelector(`[data-tour-target="${id}"]`) as HTMLElement).getBoundingClientRect = () =>
        ({ x: left, y: top, width: 20, height: 10, top, left, right: left + 20, bottom: top + 10, toJSON: () => ({}) }) as DOMRect;
    };
    at('brush', 10, 50);
    at('eraser', 40, 60);
    expect(measureTargets(['brush', 'eraser', 'fit'])).toEqual({ left: 10, top: 50, width: 50, height: 20 });
  });

  it('points at the first carrier on screen when several elements carry one target', () => {
    render(<><div data-testid="a" {...tourTargetAttr('shelf-card')} /><div data-testid="b" {...tourTargetAttr('shelf-card')} /></>);
    const [a, b] = [...document.querySelectorAll('[data-tour-target="shelf-card"]')] as HTMLElement[];
    a!.getBoundingClientRect = () => ({ x: -200, y: 0, width: 40, height: 40, top: 0, left: -200, right: -160, bottom: 40, toJSON: () => ({}) }) as DOMRect;
    b!.getBoundingClientRect = () => ({ x: 30, y: 0, width: 40, height: 40, top: 0, left: 30, right: 70, bottom: 40, toJSON: () => ({}) }) as DOMRect;
    expect(measureTargets(['shelf-card'])?.left).toBe(30);
  });
});

describe('sheetRoomBesideClip', () => {
  const createRange = document.createRange.bind(document);
  afterEach(() => { document.createRange = createRange; });

  /** An upright sheet's screen as WebKit lays it out under the card's zoom: the reel's clip `clip` px
   *  tall, the words' place `place` px tall around its room of stand-ins, and the rest of the screen
   *  (bars and buttons) `others` px, every element's computed height exact and its `scrollHeight` and
   *  `clientHeight` rounded. Each stand-in is a scroller whose content reaches `content` px, with a
   *  `button` px row under it, 12 px apart. */
  function sheet({ clip, place, others, zoom = 1, standIns }: {
    clip: number; place: number; others: number; zoom?: number; standIns: { content: number; button: number }[];
  }) {
    const columns = standIns.map(({ content, button }) =>
      `<div style="row-gap: 12px; height: ${place}px"><div data-scroller data-content="${content}" style="overflow-y: auto; height: ${Math.max(0, place - button - 12)}px"></div><div style="height: ${button}px"></div></div>`).join('');
    document.body.innerHTML = `<div data-s><div data-c style="height: ${clip}px"></div><div data-p style="height: ${place}px"><div data-r>${columns}</div></div></div>`;
    const screen = document.querySelector('[data-s]') as HTMLElement;
    const screenH = clip + place + others;
    screen.style.height = `${screenH}px`;
    Object.defineProperty(screen, 'scrollHeight', { configurable: true, value: Math.round(screenH) });
    Object.defineProperty(screen, 'clientHeight', { configurable: true, value: Math.round(screenH) });
    screen.getBoundingClientRect = () => ({ height: screenH * zoom }) as DOMRect;
    // A range's rect is where its content is drawn, in screen px; jsdom draws nothing, so it is posed.
    document.createRange = () => {
      let node: HTMLElement | null = null;
      return {
        selectNodeContents: (n: Node) => { node = n as HTMLElement; },
        getBoundingClientRect: () => ({ height: Number(node?.dataset.content ?? 0) * zoom }) as DOMRect,
      } as unknown as Range;
    };
    return { screen, clip: document.querySelector('[data-c]') as HTMLElement, room: document.querySelector('[data-r]') as HTMLElement };
  }
  const STAND_INS = [{ content: 100.04, button: 40 }, { content: 160.6, button: 40 }];

  it('reads the same room whether the reel squeezes the words\' place or frees it, so the reel lands at once', () => {
    // Two frames of a capped sheet: the clip 42 px shorter hands the place its 42 px.
    const squeezed = sheet({ clip: 148.77, place: 172.62, others: 190.03, zoom: 0.5357, standIns: STAND_INS });
    const squeezedRoom = sheetRoomBesideClip(squeezed.screen, squeezed.clip, squeezed.room);
    const freed = sheet({ clip: 106.7, place: 214.69, others: 190.03, zoom: 0.5357, standIns: STAND_INS });
    expect(sheetRoomBesideClip(freed.screen, freed.clip, freed.room)).toBeCloseTo(squeezedRoom, 3);
  });

  it('gives the words the tallest card\'s natural height, its words unscrolled and its buttons under them', () => {
    const s = sheet({ clip: 120, place: 150, others: 190, standIns: STAND_INS });
    expect(sheetRoomBesideClip(s.screen, s.clip, s.room)).toBeCloseTo(190 + 160.6 + 12 + 40, 3);
  });

  it('reads the same room whatever height the reel itself takes, under a zoom that rounds its reads', () => {
    const taller = sheet({ clip: 97.363636, place: 200, others: 152.63, zoom: 1.294118, standIns: STAND_INS });
    const shorter = sheet({ clip: 96.363636, place: 201, others: 152.63, zoom: 1.294118, standIns: STAND_INS });
    expect(sheetRoomBesideClip(shorter.screen, shorter.clip, shorter.room)).toBeCloseTo(sheetRoomBesideClip(taller.screen, taller.clip, taller.room), 3);
  });
});
