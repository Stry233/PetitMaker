/**
 * The Xiaohongshu (RedNote) mini-tool build's container bridge (`host-bridge.ts`) and the one caller of
 * the SDK the container injects as `window.xhs.miniTool`: its album and its note composer. Media never
 * goes through an external endpoint, and a temporary path is consumed once and never saved. The
 * container's upload check refuses an album call outside a click listener's own body, so the album
 * saves from a listener on the button the player taps.
 */
import type * as Host from './host-bridge';
import { parseRasterDataUrl } from '../remote/data-url';

interface MiniTool {
  writeTempFile(options: { data: string }): Promise<{ filePath: string; errMsg: string }>;
  saveImageToPhotosAlbum(options: { filePath: string }): Promise<{ errMsg: string }>;
  postNote(options: { mediaInfo: { image_resources: { url: string }[] } }): Promise<{ errMsg: string }>;
}

declare global {
  interface Window { xhs?: { miniTool?: Partial<MiniTool> } }
}

const miniTool = (): Partial<MiniTool> | undefined => window.xhs?.miniTool;

export const checkHostText: typeof Host.checkHostText = null;

export const readHostProfileName: typeof Host.readHostProfileName = null;

export const watchHostScreen: typeof Host.watchHostScreen = null;

export const hostOffers: typeof Host.hostOffers = null;

export const hostPictureReady: typeof Host.hostPictureReady = (action) => {
  const sdk = miniTool();
  return typeof (action === 'album' ? sdk?.saveImageToPhotosAlbum : sdk?.postNote) === 'function';
};

export const saveHostAlbum: typeof Host.saveHostAlbum = null;

export const readyHostAlbum: typeof Host.readyHostAlbum = async (dataUrl) => {
  if (!parseRasterDataUrl(dataUrl)) throw new Error('Invalid image');
  const sdk = miniTool();
  if (!sdk || !hostPictureReady('album')) throw new Error('XHS image API unavailable');
  const filePath = sdk.writeTempFile ? (await sdk.writeTempFile({ data: dataUrl })).filePath : dataUrl;
  if (!filePath || /^https?:/i.test(filePath)) throw new Error('Invalid temporary image');
  return (button, signal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    let live = true;
    signal.addEventListener('abort', () => { live = false; reject(signal.reason); }, { once: true });
    // The button is let go with its window, so its listener needs no removal.
    button.addEventListener('click', () => {
      if (!live) return;
      live = false;
      window.xhs!.miniTool!.saveImageToPhotosAlbum!({ filePath }).then(() => resolve(), reject);
    });
  });
};

export const postHostNote: typeof Host.postHostNote = async (dataUrl) => {
  if (!parseRasterDataUrl(dataUrl)) throw new Error('Invalid image');
  const sdk = miniTool();
  if (!sdk || !hostPictureReady('note')) throw new Error('XHS image API unavailable');
  await sdk.postNote!({ mediaInfo: { image_resources: [{ url: dataUrl }] } });
};

export const shareHostPage: typeof Host.shareHostPage = null;

export const hostQrCode: typeof Host.hostQrCode = null;
