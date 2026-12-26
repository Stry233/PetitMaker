/**
 * The Xiaohongshu (RedNote) mini-tool build's container bridge (`host-bridge.ts`) and the one caller of
 * the SDK the container injects as `window.xhs.miniTool`: its storage, its album and its note composer. Media never
 * goes through an external endpoint, and a temporary path is consumed once and never saved. The
 * container's upload check refuses a package that reaches the album API outside a click listener's own
 * body, so the album write lives in the package's classic script `src/lite/album-tap.js`, where the minifier
 * cannot reshape that listener, and this bridge never names the API; whether the album is offered is read
 * from the client's version instead. The container's window information keeps the page clear of its
 * top buttons, which it draws over the page.
 */
import type * as Host from './host-bridge';
import { parseRasterDataUrl } from '../remote/data-url';
import { carryOver } from '../storage/carry-over';
import { answeredWithin } from '../async/answered-within';
import { openContainerStore, unavailableStore, type ContainerApi } from '../storage/container-store';
import { PREFS } from '../storage/prefs';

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

/** The launch options as the container gives them, on `window.xhs` or through `getLaunchOptions`. */
interface XhsLaunchOptions { miniToolEnv?: { buildVersion?: number | string; windowInfo?: XhsWindowInfo } }

interface MiniTool {
  getLaunchOptions(): Promise<XhsLaunchOptions>;
  /** The container's storage (9.46.0): `data` is JSON text, one key holds 1 MB at most and the tool 10 MB. */
  setStorage(options: { key: string; data: string }): Promise<{ errMsg: string }>;
  /** `data` is '' on iOS for a key that holds nothing. */
  getStorage(options: { key: string }): Promise<{ data?: string | null; errMsg?: string }>;
  getStorageInfo(): Promise<{ keys?: string[]; usedBytes?: number; limitBytes?: number; errMsg?: string }>;
  removeStorage(options: { key: string }): Promise<{ errMsg?: string }>;
  getWindowInfo(): Promise<XhsWindowInfo>;
  writeTempFile(options: { data: string }): Promise<{ filePath: string; errMsg: string }>;
  saveImageToPhotosAlbum(options: { filePath: string }): Promise<{ errMsg: string }>;
  postNote(options: { mediaInfo: { image_resources: { url: string }[] } }): Promise<{ errMsg: string }>;
}

declare global {
  interface Window {
    xhs?: { miniTool?: Partial<MiniTool>; launchOptions?: XhsLaunchOptions };
    /** The album write the package's classic script `src/lite/album-tap.js` defines: saves `filePath` from the
     *  player's next tap on `button`; the returned function calls the save off. */
    petitAlbumTap?: (button: HTMLElement, filePath: string, done: () => void, fail: (reason: unknown) => void) => () => void;
  }
}

const miniTool = (): Partial<MiniTool> | undefined => window.xhs?.miniTool;

/** The first client version whose SDK saves to the album (9.42), as the SDK documents it. */
const ALBUM_CLIENT = 9420;

/** The client's version in `options`, read as the platform's document reads it (3.6, `readBuildVersion`
 *  and `getClientVersion`): the build number is a number or a string of seven digits or more that does
 *  not begin with 0 ("if (!/^[1-9]\\d{6,}$/.test(String(value))) return null;"), and its last three
 *  digits, a packaging sequence, are dropped ("Math.floor(buildVersion / 1000)"). Anything else is no
 *  version: "两种方式都无法取得有效版本号时，状态为版本未知：不得按低版本进入浏览器存储兼容路径". */
function versionOf(options: XhsLaunchOptions | null | undefined): number | null {
  const value = options?.miniToolEnv?.buildVersion;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^[1-9]\d{6,}$/.test(String(value))) return null;
  const build = Number(value);
  return Number.isSafeInteger(build) && build > 0 ? Math.floor(build / 1000) : null;
}

/** The client's version as the container reports it on the page; null where it does not. */
const clientVersion = (): number | null => versionOf(window.xhs?.launchOptions);

/** The first client version with the container's storage (9.46.0), as the platform documents it. */
const STORAGE_CLIENT = 9460;
/** One key of the container's storage holds 1 MB at most and the whole tool 10 MB, as the platform documents
 *  them without saying which megabyte: the smaller for a key, which a value is cut to fit, and the larger for
 *  the tool, which only a write certain to be past it is refused by before the container is asked. */
const STORAGE_KEY_BYTES = 1_000_000;
const STORAGE_TOTAL_BYTES = 10 * 1024 * 1024;
const STORAGE_CALLS = ['setStorage', 'getStorage', 'getStorageInfo', 'removeStorage'] as const;
/** How long the page waits for the container's SDK before taking it to be missing, in ms, and how often
 *  it looks: when the container injects the SDK is not documented. */
const SDK_WAIT_MS = 3000;
const SDK_LOOK_MS = 50;
/** How long a call to the container may go unanswered before it counts as failed, in ms: the document
 *  gives no limit, and a call that never answers must not keep the tool from starting or from saving. */
const STORAGE_CALL_MS = 5000;

const sdkArrived = (): Promise<boolean> => new Promise((resolve) => {
  const until = Date.now() + SDK_WAIT_MS;
  const look = (): void => {
    if (miniTool()) resolve(true);
    else if (Date.now() >= until) resolve(false);
    else setTimeout(look, SDK_LOOK_MS);
  };
  look();
});

/** The client's version, asked of the container where the page does not carry it; null where neither says. */
async function knownClientVersion(): Promise<number | null> {
  const carried = clientVersion();
  if (carried !== null) return carried;
  const sdk = miniTool();
  if (typeof sdk?.getLaunchOptions !== 'function') return null;
  try { return versionOf(await answeredWithin(sdk.getLaunchOptions(), STORAGE_CALL_MS)); } catch { return null; }
}

/** The container's storage calls; a write counts only once the container says `setStorage:ok`. */
function containerApi(sdk: Pick<MiniTool, typeof STORAGE_CALLS[number]>): ContainerApi {
  return {
    keyBytes: STORAGE_KEY_BYTES,
    totalBytes: STORAGE_TOTAL_BYTES,
    callMs: STORAGE_CALL_MS,
    async info() {
      const info = await sdk.getStorageInfo();
      if (!info || typeof info !== 'object') throw new Error('XHS storage gave no information');
      const keys = Array.isArray(info.keys) && info.keys.every((key) => typeof key === 'string') ? info.keys : null;
      return { keys, usedBytes: info.usedBytes, limitBytes: info.limitBytes };
    },
    async get(key) {
      const result = await sdk.getStorage({ key });
      // A read answered as failed says nothing of what the key holds.
      if (typeof result?.errMsg === 'string' && result.errMsg !== 'getStorage:ok') throw new Error('XHS storage did not read the key');
      const data = result?.data;
      if (data !== null && data !== undefined && typeof data !== 'string') throw new Error('XHS storage gave no text');
      return data ?? null;
    },
    async set(key, data) {
      const result = await sdk.setStorage({ key, data });
      if (result?.errMsg !== 'setStorage:ok') throw new Error('XHS storage did not confirm the write');
    },
    async remove(key) { await sdk.removeStorage({ key }); },
  };
}

// The browser's storage keeps the data only on a client known to be older than the container's storage.
// An unknown version, a missing SDK, a missing call on a newer client and a container that cannot be
// read all give a store that keeps nothing and refuses every write.
// Whatever goes wrong on the way, the answer is a store, so the tool always starts.
export const openHostStorage: typeof Host.openHostStorage = async () => {
  try {
    if (!(await sdkArrived())) return unavailableStore();
    const version = await knownClientVersion();
    if (version === null) return unavailableStore();
    if (version < STORAGE_CLIENT) return null;
    const sdk = miniTool();
    if (!sdk || STORAGE_CALLS.some((name) => typeof sdk[name] !== 'function')) return unavailableStore();
    // The saved map is read by name whatever the container's list of keys says, and a save of it with no
    // stamp, which a release made, is never removed.
    const api = containerApi(sdk as Pick<MiniTool, typeof STORAGE_CALLS[number]>);
    const store = await openContainerStore(api, [PREFS.autosave.key], [PREFS.autosave.key, PREFS.autosaveHistory.key]);
    // A carry-over that fails leaves the browser's copy for the next opening; the store read stands.
    await carryOver(store).catch(() => undefined);
    return store;
  } catch {
    return unavailableStore();
  }
};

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
    if (typeof window.petitAlbumTap !== 'function') { reject(new Error('XHS image API unavailable')); return; }
    // The button is let go with its window, so its listener needs no removal.
    const callOff = window.petitAlbumTap(button, filePath, resolve, reject);
    signal.addEventListener('abort', () => { callOff(); reject(signal.reason); }, { once: true });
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
