// @vitest-environment jsdom
/** The pictures chosen for the next order: what the field holds of them, what a file that gives none says, how many an order takes, and when they leave. */
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { translateFor } from '../../../../i18n/context';
import { useAgentSession } from '../../../../agent/boot';
import { setToastPresenter } from '../../../../platform/channels/toast-bus';
import { useOrderPicture, type PictureMaker } from '../../../../ui/agent/column/use-order-picture';

const en = (key: Parameters<typeof translateFor>[1], params?: Record<string, number>): string => translateFor('en', key, params);
const t = ((key: Parameters<typeof translateFor>[1], params?: Record<string, number>) => en(key, params)) as Parameters<typeof useOrderPicture>[2];
const PICTURE = 'data:image/jpeg;base64,AAAA';
const MAX = 4;
const file = (name: string): File => new File(['pixels'], name, { type: 'image/png' });
/** The picture the maker reads from `ok-<n>.png`. */
const pictureOf = (n: number): string => `${PICTURE}${n}`;

/** A maker that reads `ok.png` as `PICTURE`, `ok-<n>.png` as its own picture and every other file as the fault it is
 *  named for, and takes the view where `view` stands. */
function makerOf(view: boolean): PictureMaker {
  return {
    accept: 'image/png', maxMb: 32, max: MAX,
    fromFile: async (given) => {
      const name = (given as File).name;
      const numbered = /^ok-(\d+)\.png$/.exec(name);
      if (numbered) return { picture: { from: 'file', image: pictureOf(Number(numbered[1])) } };
      return name === 'ok.png' ? { picture: { from: 'file', image: PICTURE } } : { fault: name.replace('.png', '') as 'type' | 'size' | 'unreadable' };
    },
    ofView: async () => (view ? { from: 'view', image: PICTURE } : null),
  };
}

/** The hook over `maker`, with the toasts it raises. */
function stand(maker: PictureMaker, reads = true) {
  const toasts: string[] = [];
  const quiet = setToastPresenter((text) => { toasts.push(text); });
  const hook = renderHook(({ on }: { on: boolean }) => useOrderPicture(on, maker, t), { initialProps: { on: reads } });
  return { hook, toasts, quiet };
}

describe('the picture chosen for the next order', () => {
  it('[ASST-128] holds chosen files and the current view for the order, in the order chosen, until an order takes them', async () => {
    const { hook, quiet } = stand(makerOf(true));
    act(() => hook.result.current.attach.onFiles([file('ok.png')]));
    await waitFor(() => expect(hook.result.current.attach.chosen).toEqual([{ from: 'file', src: PICTURE }]));
    act(() => hook.result.current.attach.onView());
    await waitFor(() => expect(hook.result.current.held).toEqual([{ from: 'file', image: PICTURE }, { from: 'view', image: PICTURE }]));
    act(() => hook.result.current.attach.onFiles([file('ok-1.png'), file('ok-2.png')]));
    await waitFor(() => expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([PICTURE, PICTURE, pictureOf(1), pictureOf(2)]));
    act(() => hook.result.current.clear());
    expect([hook.result.current.held, hook.result.current.attach.chosen]).toEqual([undefined, []]);
    quiet();
  });

  it('[ASST-128] says while a chosen picture is still being read, and holds it for the order once it is read', async () => {
    let read: (image: string) => void = () => {};
    const slow: PictureMaker = {
      ...makerOf(true),
      fromFile: () => new Promise((done) => { read = (image) => done({ picture: { from: 'file', image } }); }),
    };
    const { hook, quiet } = stand(slow);
    act(() => hook.result.current.attach.onFiles([file('slow.png')]));
    expect([hook.result.current.attach.reading, hook.result.current.held]).toEqual([true, undefined]);
    await act(async () => { read(PICTURE); await Promise.resolve(); });
    await waitFor(() => expect(hook.result.current.attach.reading).toBe(false));
    expect(hook.result.current.held).toEqual([{ from: 'file', image: PICTURE }]);
    quiet();
  });

  it('[ASST-128] takes back the pictures of an order refused for its words, ahead of any chosen since, and says so of what an order cannot carry', async () => {
    const { hook, toasts, quiet } = stand(makerOf(true));
    const back = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ from: 'file' as const, image: pictureOf(from + i) }));
    act(() => hook.result.current.attach.onFiles([file('ok-9.png')]));
    await waitFor(() => expect(hook.result.current.held).toHaveLength(1));
    // The session hands the refused order's pictures back: they stand ahead of the one chosen since, which stays.
    act(() => useAgentSession.getState().returnPictures(back(1, 2)));
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([pictureOf(1), pictureOf(2), pictureOf(9)]);
    expect([toasts, useAgentSession.getState().returnedPictures]).toEqual([[], null]);
    // More come back than an order has room for: the returned ones stand first, and the limit is said.
    act(() => useAgentSession.getState().returnPictures(back(3, 4)));
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([pictureOf(3), pictureOf(4), pictureOf(1), pictureOf(2)]);
    expect(toasts).toEqual([en('agent.pictures_full_toast', { n: MAX })]);
    quiet();
  });

  it('[ASST-128] says the limit of a picture read after pictures came back and left it no room, and of a file that cannot be read only that', async () => {
    let land: (read: Awaited<ReturnType<PictureMaker['fromFile']>>) => void = () => {};
    const slow: PictureMaker = { ...makerOf(true), fromFile: () => new Promise((done) => { land = done; }) };
    const four = () => [1, 2, 3, 4].map((n) => ({ from: 'file' as const, image: pictureOf(n) }));
    const { hook, toasts, quiet } = stand(slow);
    act(() => hook.result.current.attach.onFiles([file('slow.png')]));
    act(() => useAgentSession.getState().returnPictures(four()));
    // Nothing is said while the file is still read: it may yet give no picture.
    expect(toasts).toEqual([]);
    await act(async () => { land({ picture: { from: 'file', image: PICTURE } }); await Promise.resolve(); });
    await waitFor(() => expect(hook.result.current.attach.reading).toBe(false));
    // The returned pictures stand, the one read meanwhile does not, and the limit is said of it once.
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([1, 2, 3, 4].map(pictureOf));
    expect(toasts).toEqual([en('agent.pictures_full_toast', { n: MAX })]);

    // The same with a file that gives no picture: one message, which says that it cannot be read.
    act(() => hook.result.current.clear());
    toasts.length = 0;
    act(() => hook.result.current.attach.onFiles([file('slow.png')]));
    act(() => useAgentSession.getState().returnPictures(four()));
    await act(async () => { land({ fault: 'unreadable' }); await Promise.resolve(); });
    await waitFor(() => expect(hook.result.current.attach.reading).toBe(false));
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([1, 2, 3, 4].map(pictureOf));
    expect(toasts).toEqual([en('agent.picture_unreadable')]);
    quiet();
  });

  it('[ASST-128] takes one picture off and keeps the others in their order', async () => {
    const { hook, quiet } = stand(makerOf(true));
    act(() => hook.result.current.attach.onFiles([file('ok-1.png'), file('ok-2.png'), file('ok-3.png')]));
    await waitFor(() => expect(hook.result.current.held).toHaveLength(3));
    act(() => hook.result.current.attach.onRemove(1));
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([pictureOf(1), pictureOf(3)]);
    quiet();
  });

  it('[ASST-128] takes no more pictures than an order carries, and says the limit of the ones left out', async () => {
    const { hook, toasts, quiet } = stand(makerOf(true));
    act(() => hook.result.current.attach.onFiles([1, 2, 3, 4, 5, 6].map((n) => file(`ok-${n}.png`))));
    await waitFor(() => expect(hook.result.current.held).toHaveLength(MAX));
    expect(hook.result.current.held?.map((picture) => picture.image)).toEqual([1, 2, 3, 4].map(pictureOf));
    expect(toasts).toEqual([en('agent.pictures_full_toast', { n: MAX })]);
    act(() => hook.result.current.attach.onView());
    act(() => hook.result.current.attach.onFiles([file('ok.png')]));
    expect(toasts).toHaveLength(3);
    expect(new Set(toasts)).toEqual(new Set([en('agent.pictures_full_toast', { n: MAX })]));
    expect(hook.result.current.held).toHaveLength(MAX);
    // Taking one off makes room for one more.
    act(() => hook.result.current.attach.onRemove(0));
    act(() => hook.result.current.attach.onView());
    await waitFor(() => expect(hook.result.current.held?.at(-1)).toEqual({ from: 'view', image: PICTURE }));
    expect(toasts).toHaveLength(3);
    quiet();
  });

  it('[ASST-128] says in its own words why a file or the view gave no picture, and chooses nothing', async () => {
    const { hook, toasts, quiet } = stand(makerOf(false));
    const said = [
      ['type.png', en('agent.picture_unsupported')], ['size.png', en('agent.picture_too_large', { size: 32 })], ['unreadable.png', en('agent.picture_unreadable')],
    ] as const;
    for (const [name, words] of said) {
      act(() => hook.result.current.attach.onFiles([file(name)]));
      await waitFor(() => expect(toasts.at(-1)).toBe(words));
    }
    act(() => hook.result.current.attach.onView());
    await waitFor(() => expect(toasts.at(-1)).toBe(en('agent.add_view_failed')));
    expect(hook.result.current.held).toBeUndefined();
    quiet();
  });

  it('[ASST-129] keeps the pictures while the connected model takes none, gives an order none, and gives them again to a model that takes them', async () => {
    const { hook, quiet } = stand(makerOf(true));
    act(() => hook.result.current.attach.onFiles([file('ok.png')]));
    await waitFor(() => expect(hook.result.current.held).toBeDefined());
    hook.rerender({ on: false });
    expect([hook.result.current.held, hook.result.current.attach.reads, hook.result.current.attach.chosen]).toEqual([undefined, false, [{ from: 'file', src: PICTURE }]]);
    hook.rerender({ on: true });
    expect(hook.result.current.held).toEqual([{ from: 'file', image: PICTURE }]);
    quiet();
  });
});
