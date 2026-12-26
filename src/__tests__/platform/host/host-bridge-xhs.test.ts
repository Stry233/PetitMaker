// @vitest-environment jsdom
/** A share inside Xiaohongshu's container saves the picture to its album, from the player's tap on the
 *  button the picture was readied under, or opens its note composer, through the SDK the container
 *  injects and nothing else. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOST_DELIVERIES } from '../../../editor/export/delivery/host-deliveries';
import { readyHostAlbum, postHostNote } from '../../../platform/host/host-bridge-xhs';
import type { HostAlbumTap } from '../../../platform/host/host-bridge';
// The package's classic script that holds the album write, as the entry page loads it ahead of the app.
import '../../../lite/album-tap.js';

vi.mock('../../../platform/host/host-bridge', () => import('../../../platform/host/host-bridge-xhs'));

const image = 'data:image/png;base64,aGVsbG8=';
const picture = new Blob(['hello'], { type: 'image/png' });
const delivery = (id: string) => HOST_DELIVERIES.find((d) => d.id === id)!;
const ready = async (): Promise<HostAlbumTap> => (await delivery('save').send(picture)) as HostAlbumTap;
afterEach(() => { delete window.xhs; });

describe('Xiaohongshu image delivery', () => {
  it('offers the album on a client new enough for it and the note only where the SDK has it', () => {
    expect(delivery('save').available()).toBe(false);
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn() } };
    expect(delivery('save').available()).toBe(true);
    expect(delivery('note').available()).toBe(false);
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn() }, launchOptions: { miniToolEnv: { buildVersion: 9420000 } } };
    expect(delivery('save').available()).toBe(true);
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn() }, launchOptions: { miniToolEnv: { buildVersion: '9419999' } } };
    expect(delivery('save').available()).toBe(false);
  });
  // Xiaohongshu's upload check refuses a package that reaches its album API outside a tap.
  it('reaches the album API only from the tap', async () => {
    const reached: string[] = [];
    const sdk = {
      writeTempFile: vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' }),
      saveImageToPhotosAlbum: vi.fn().mockResolvedValue({ errMsg: 'saveImageToPhotosAlbum:ok' }),
    };
    window.xhs = { miniTool: new Proxy(sdk, { get: (target, key, receiver) => { reached.push(String(key)); return Reflect.get(target, key, receiver); } }) };
    delivery('save').available();
    const button = document.createElement('button');
    const saved = (await ready())(button, new AbortController().signal);
    expect(reached).not.toContain('saveImageToPhotosAlbum');
    button.click();
    await saved;
    expect(reached).toContain('saveImageToPhotosAlbum');
  });
  it('fails the save, rather than waiting, where the package lacks its album script', async () => {
    const script = window.petitAlbumTap;
    window.xhs = { miniTool: { writeTempFile: vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' }), saveImageToPhotosAlbum: vi.fn() } };
    try {
      delete window.petitAlbumTap;
      await expect((await ready())(document.createElement('button'), new AbortController().signal)).rejects.toThrow('unavailable');
    } finally {
      window.petitAlbumTap = script;
    }
  });
  it('fails the save, rather than waiting, where the client has no album API', async () => {
    window.xhs = { miniTool: { writeTempFile: vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' }) } };
    const button = document.createElement('button');
    const saved = (await ready())(button, new AbortController().signal);
    button.click();
    await expect(saved).rejects.toThrow('unavailable');
  });
  it('writes a fresh temporary image, then saves it only from a tap on the button', async () => {
    const writeTempFile = vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' });
    const saveImageToPhotosAlbum = vi.fn().mockResolvedValue({ errMsg: 'saveImageToPhotosAlbum:ok' });
    window.xhs = { miniTool: { writeTempFile, saveImageToPhotosAlbum } };
    const tap = await ready();
    expect(writeTempFile).toHaveBeenCalledWith({ data: image });
    const button = document.createElement('button');
    const saved = tap(button, new AbortController().signal);
    expect(saveImageToPhotosAlbum).not.toHaveBeenCalled();
    button.click();
    await saved;
    expect(saveImageToPhotosAlbum).toHaveBeenCalledWith({ filePath: '/tmp/map.png' });
    button.click();
    expect(saveImageToPhotosAlbum).toHaveBeenCalledTimes(1);
  });
  it('saves nothing once the wait for the tap is called off', async () => {
    const saveImageToPhotosAlbum = vi.fn();
    window.xhs = { miniTool: { writeTempFile: vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' }), saveImageToPhotosAlbum } };
    const tap = await ready();
    const button = document.createElement('button');
    const off = new AbortController();
    const saved = tap(button, off.signal);
    off.abort();
    await expect(saved).rejects.toBeDefined();
    button.click();
    expect(saveImageToPhotosAlbum).not.toHaveBeenCalled();
  });
  it('opens the note composer with media and no prefilled promotional content', async () => {
    const postNote = vi.fn().mockResolvedValue({ errMsg: 'postNote:ok' });
    const writeTempFile = vi.fn();
    window.xhs = { miniTool: { postNote, writeTempFile } };
    await delivery('note').send(picture);
    expect(writeTempFile).not.toHaveBeenCalled();
    expect(postNote).toHaveBeenCalledWith({ mediaInfo: { image_resources: [{ url: image }] } });
  });
  it('propagates album permission refusals without downloading a file', async () => {
    const refusal = { errMsg: 'saveImageToPhotosAlbum:fail denied' };
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn().mockRejectedValue(refusal) } };
    const button = document.createElement('button');
    const saved = (await ready())(button, new AbortController().signal);
    button.click();
    await expect(saved).rejects.toEqual(refusal);
  });
  it('rejects network resources and missing SDKs', async () => {
    await expect(readyHostAlbum!('https://example.com/map.png')).rejects.toThrow('Invalid image');
    await expect(postHostNote!('https://example.com/map.png')).rejects.toThrow('Invalid image');
    await expect(delivery('save').send(picture)).rejects.toThrow('unavailable');
    await expect(delivery('note').send(picture)).rejects.toThrow('unavailable');
  });
  it('does not send media after a temporary-file failure', async () => {
    const save = vi.fn();
    window.xhs = { miniTool: { writeTempFile: vi.fn().mockRejectedValue(new Error('full')), saveImageToPhotosAlbum: save } };
    await expect(delivery('save').send(picture)).rejects.toThrow('full');
    expect(save).not.toHaveBeenCalled();
  });
});

/** A window answer as an upright iPhone's capsule container gives it, in pt: the status bar 54 tall, the capsule
 *  under it at the right edge, the safe area ending above the home indicator. */
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height });
const iphone = (buttons: Record<string, unknown>) => ({
  pixelRatio: 3, screenWidth: 393, screenHeight: 852, windowWidth: 393, windowHeight: 852, statusBarHeight: 54, screenTop: 0,
  safeArea: rect(0, 54, 393, 764), gestureArea: rect(0, 0, 0, 0), menuButtons: { back: null, me: null, share: null, ...buttons },
});
const capsule = rect(298, 56, 87, 32);

describe('Xiaohongshu container room', () => {
  const watchHostScreen = async () => (await import('../../../platform/host/host-bridge-xhs')).watchHostScreen;
  const tops = (listener: ReturnType<typeof vi.fn>) => listener.mock.calls.map(([space]) => space?.insets.top ?? null);

  it('keeps the page below the capsule the container reports, inside its safe area', async () => {
    window.xhs = { miniTool: { getWindowInfo: vi.fn().mockResolvedValue(iphone({ capsule })) } };
    const listener = vi.fn();
    const stop = (await watchHostScreen())!(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    expect(listener).toHaveBeenLastCalledWith({ width: 393, height: 852, insets: { top: 88, right: 0, bottom: 34, left: 0 } });
    stop();
  });
  it('keeps clear of the visible top buttons where the container has no capsule', async () => {
    const info = { ...iphone({ back: rect(8, 50, 32, 32), share: rect(353, 52, 32, 36) }), safeArea: rect(0, 47, 393, 771) };
    window.xhs = { miniTool: { getWindowInfo: vi.fn().mockResolvedValue(info) } };
    const listener = vi.fn();
    const stop = (await watchHostScreen())!(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    expect(tops(listener).at(-1)).toBe(88);
    stop();
  });
  it('lays out the first frame from the launch snapshot and asks again once the window changes', async () => {
    const getWindowInfo = vi.fn().mockResolvedValue(iphone({ capsule }));
    window.xhs = { miniTool: { getWindowInfo }, launchOptions: { miniToolEnv: { windowInfo: iphone({ capsule: null }) } } };
    const listener = vi.fn();
    const stop = (await watchHostScreen())!(listener);
    expect(tops(listener)).toEqual([54]);
    await vi.waitFor(() => expect(tops(listener).at(-1)).toBe(88));
    getWindowInfo.mockResolvedValue(iphone({ capsule: rect(298, 60, 87, 32) }));
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(tops(listener).at(-1)).toBe(92));
    // A container that stops answering gives the window's own layout back.
    delete window.xhs;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(tops(listener).at(-1)).toBe(null));
    stop();
    const heard = listener.mock.calls.length;
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listener).toHaveBeenCalledTimes(heard);
  });
  it('keeps the layout of any other container on a client without window information', async () => {
    window.xhs = { miniTool: {}, launchOptions: { miniToolEnv: { windowInfo: iphone({ capsule }) } } };
    const listener = vi.fn();
    (await watchHostScreen())!(listener)();
    expect(listener).not.toHaveBeenCalled();
    window.xhs = { miniTool: { getWindowInfo: vi.fn().mockRejectedValue(new Error('getWindowInfo:fail')) } };
    (await watchHostScreen())!(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    expect(tops(listener)).toEqual([null]);
  });
});
