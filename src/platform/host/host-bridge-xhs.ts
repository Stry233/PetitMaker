/**
 * The Xiaohongshu (RedNote) mini-tool build's container bridge (`host-bridge.ts`) and the one caller of
 * the SDK the container injects as `window.xhs.miniTool`: its album and its note composer. Media never
 * goes through an external endpoint, and a temporary path is consumed once and never saved. The
 * container's upload check refuses a package that reaches the album API outside a click listener's own
 * body, so only a listener on the button the player taps names it; whether the album is offered is
 * read from the client's version instead. The container's window information keeps the page clear of its
 * top buttons, which it draws over the page.
 */
import type * as Host from './host-bridge';
import { parseRasterDataUrl } from '../remote/data-url';

/** A box in the container's coordinates, in pt on iOS and dp on Android, origin at the container's top left. */
interface XhsRect { left?: number; top?: number; right?: number; bottom?: number; width?: number; height?: number }
/** The container's window as `getWindowInfo` answers it: `windowWidth` and `windowHeight` are the page's viewport,
 *  and a top button the container does not show is null. `capsule` comes only from a capsule container (9.55),
 *  which then reports `back`, `me` and `share` as null. */
interface XhsWindowInfo {
  windowWidth?: number;
  windowHeight?: number;
  safeArea?: XhsRect | null;
  menuButtons?: { back?: XhsRect | null; me?: XhsRect | null; share?: XhsRect | null; capsule?: XhsRect | null } | null;
}

interface MiniTool {
  getWindowInfo(): Promise<XhsWindowInfo>;
  writeTempFile(options: { data: string }): Promise<{ filePath: string; errMsg: string }>;
  saveImageToPhotosAlbum(options: { filePath: string }): Promise<{ errMsg: string }>;
  postNote(options: { mediaInfo: { image_resources: { url: string }[] } }): Promise<{ errMsg: string }>;
}

declare global {
  interface Window { xhs?: { miniTool?: Partial<MiniTool>; launchOptions?: { miniToolEnv?: { buildVersion?: number | string; windowInfo?: XhsWindowInfo } } } }
}

const miniTool = (): Partial<MiniTool> | undefined => window.xhs?.miniTool;

/** The first client version whose SDK saves to the album (9.42), as the SDK documents it. */
const ALBUM_CLIENT = 9420;

/** The client's version as the SDK documents it, its build number's last three digits (a packaging
 *  sequence) dropped; null where the container does not report it. */
function clientVersion(): number | null {
  const value = window.xhs?.launchOptions?.miniToolEnv?.buildVersion;
  const build = typeof value === 'string' && /^[1-9]\d{6,}$/.test(value) ? Number(value) : value;
  return typeof build === 'number' && Number.isSafeInteger(build) && build > 0 ? Math.floor(build / 1000) : null;
}

export const checkHostText: typeof Host.checkHostText = null;

export const readHostProfileName: typeof Host.readHostProfileName = null;

const size = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const shown = (box: XhsRect | null | undefined): box is XhsRect => !!box && size(box.width) > 0 && size(box.height) > 0;

/** The room `info` gives the page, or null when it names no viewport. Content keeps below the capsule where one is
 *  shown, else below the top buttons shown, and inside the safe area; the status bar is inside the safe area already.
 *  The app's own margins space its controls from that edge. */
function spaceOf(info: XhsWindowInfo | null | undefined): Host.HostScreenSpace | null {
  const width = size(info?.windowWidth), height = size(info?.windowHeight);
  if (!info || !width || !height) return null;
  const buttons = info.menuButtons;
  const bar = shown(buttons?.capsule) ? [buttons.capsule] : [buttons?.back, buttons?.me, buttons?.share].filter(shown);
  const safe = shown(info.safeArea) ? info.safeArea : null;
  const edge = (value: number): number => Math.max(0, value);
  return {
    width, height,
    insets: {
      top: Math.max(size(safe?.top), ...bar.map((box) => size(box.bottom) || size(box.top) + size(box.height))),
      right: safe ? edge(width - (size(safe.right) || size(safe.left) + size(safe.width))) : 0,
      bottom: safe ? edge(height - (size(safe.bottom) || size(safe.top) + size(safe.height))) : 0,
      left: size(safe?.left),
    },
  };
}

/** The window's events after which its shape, size or top buttons may have changed. */
const WINDOW_EVENTS = ['resize', 'orientationchange', 'pageshow'] as const;
/** How long after start the window is asked once more, for a container whose buttons were not laid out yet. */
const SETTLE_MS = 1000;

// A window answer is a snapshot: it is asked again whenever the window's shape or the page's visibility changes,
// and only the newest question's answer is heard, null where it gives no room. A client without `getWindowInfo` (before 9.49) is never followed.
export const watchHostScreen: typeof Host.watchHostScreen = (listener) => {
  const sdk = miniTool();
  if (typeof sdk?.getWindowInfo !== 'function') return () => {};
  let live = true;
  let asked = 0;
  const ask = (): void => {
    const question = ++asked;
    const answer = (info: XhsWindowInfo | null | undefined): void => { if (live && question === asked) listener(spaceOf(info)); };
    // A question that fails gives no room, so a stale one never outlives the window it measured.
    try {
      void Promise.resolve(window.xhs?.miniTool?.getWindowInfo?.()).then(answer, () => answer(null));
    } catch {
      answer(null);
    }
  };
  const onVisible = (): void => { if (document.visibilityState === 'visible') ask(); };
  const launch = window.xhs?.launchOptions?.miniToolEnv?.windowInfo;
  if (launch) listener(spaceOf(launch));
  ask();
  const settle = setTimeout(ask, SETTLE_MS);
  for (const type of WINDOW_EVENTS) window.addEventListener(type, ask);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    live = false;
    clearTimeout(settle);
    for (const type of WINDOW_EVENTS) window.removeEventListener(type, ask);
    document.removeEventListener('visibilitychange', onVisible);
  };
};

export const hostOffers: typeof Host.hostOffers = null;

// A client that does not report its version is taken to save to the album; the tap's save fails there
// if it cannot.
export const hostPictureReady: typeof Host.hostPictureReady = (action) => {
  const sdk = miniTool();
  if (!sdk) return false;
  return action === 'album' ? (clientVersion() ?? ALBUM_CLIENT) >= ALBUM_CLIENT : typeof sdk.postNote === 'function';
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
      const sdk = window.xhs?.miniTool;
      if (typeof sdk?.saveImageToPhotosAlbum !== 'function') { reject(new Error('XHS image API unavailable')); return; }
      try {
        sdk.saveImageToPhotosAlbum({ filePath }).then(() => resolve(), reject);
      } catch (error) {
        reject(error);
      }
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
