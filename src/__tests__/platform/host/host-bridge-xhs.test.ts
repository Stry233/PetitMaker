// @vitest-environment jsdom
/** A share inside Xiaohongshu's container saves the picture to its album, from the player's tap on the
 *  button the picture was readied under, or opens its note composer, through the SDK the container
 *  injects and nothing else. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOST_DELIVERIES } from '../../../editor/export/host-deliveries';
import { readyHostAlbum, postHostNote } from '../../../platform/host/host-bridge-xhs';
import type { HostAlbumTap } from '../../../platform/host/host-bridge';

vi.mock('../../../platform/host/host-bridge', () => import('../../../platform/host/host-bridge-xhs'));

const image = 'data:image/png;base64,aGVsbG8=';
const picture = new Blob(['hello'], { type: 'image/png' });
const delivery = (id: string) => HOST_DELIVERIES.find((d) => d.id === id)!;
const ready = async (): Promise<HostAlbumTap> => (await delivery('save').send(picture)) as HostAlbumTap;
afterEach(() => { delete window.xhs; });

describe('Xiaohongshu image delivery', () => {
  it('offers only APIs present in the injected SDK', () => {
    expect(delivery('save').available()).toBe(false);
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn() } };
    expect(delivery('save').available()).toBe(true);
    expect(delivery('note').available()).toBe(false);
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
