// @vitest-environment jsdom
/** A share inside Xiaohongshu's container saves the picture to its album or opens its note composer,
 *  through the SDK the container injects and nothing else. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOST_DELIVERIES } from '../../../editor/export/host-deliveries';
import { saveHostAlbum, postHostNote } from '../../../platform/host/host-bridge-xhs';

vi.mock('../../../platform/host/host-bridge', () => import('../../../platform/host/host-bridge-xhs'));

const image = 'data:image/png;base64,aGVsbG8=';
const picture = new Blob(['hello'], { type: 'image/png' });
const delivery = (id: string) => HOST_DELIVERIES.find((d) => d.id === id)!;
afterEach(() => { delete window.xhs; });

describe('Xiaohongshu image delivery', () => {
  it('offers only APIs present in the injected SDK', () => {
    expect(delivery('save').available()).toBe(false);
    window.xhs = { miniTool: { saveImageToPhotosAlbum: vi.fn() } };
    expect(delivery('save').available()).toBe(true);
    expect(delivery('note').available()).toBe(false);
  });
  it('writes a fresh temporary image before saving it', async () => {
    const writeTempFile = vi.fn().mockResolvedValue({ filePath: '/tmp/map.png' });
    const saveImageToPhotosAlbum = vi.fn().mockResolvedValue({ errMsg: 'saveImageToPhotosAlbum:ok' });
    window.xhs = { miniTool: { writeTempFile, saveImageToPhotosAlbum } };
    await delivery('save').send(picture);
    expect(writeTempFile).toHaveBeenCalledWith({ data: image });
    expect(saveImageToPhotosAlbum).toHaveBeenCalledWith({ filePath: '/tmp/map.png' });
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
    await expect(delivery('save').send(picture)).rejects.toEqual(refusal);
  });
  it('rejects network resources and missing SDKs', async () => {
    await expect(saveHostAlbum!('https://example.com/map.png')).rejects.toThrow('Invalid image');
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
