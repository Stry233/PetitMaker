/**
 * What kind of browser the page runs in: an app's built-in browser rather than a real one, and an
 * engine older than the CSS zoom the interface is measured against.
 *
 * These WebViews (the in-app browsers of messaging and social apps) ship cut-down engines: some
 * lack WebGL2 or the File System Access API, some block downloads, some never fire
 * `screen.orientation`. The editor leans on all of that, so a visitor arriving through one should
 * be told to open the page properly before they hit a feature that silently does nothing.
 *
 * Detection is by user agent, which is a guess and nothing more — agents are freely spoofed, and
 * new WebViews appear constantly. So what is built on this takes nothing away: a dismissible notice,
 * and, where an app or a browser names itself, what the app says of a download it started
 * (`host/web-host-place.ts`). Nothing is blocked, nothing is disabled, and a false positive costs the
 * user one dismissal and a weaker claim.
 */

/** Tokens that identify a known in-app WebView. Lowercase; matched as substrings. */
const IN_APP_TOKENS: readonly string[] = [
  'micromessenger',   // WeChat
  'qq/',              // QQ
  'weibo',
  'douyin', 'aweme',  // Douyin / TikTok
  'bytedancewebview',
  'xiaohongshu',
  'alipayclient',
  'dingtalk',
  'baiduboxapp',
  'kakaotalk',
  'line/',
  'fban', 'fbav', 'fb_iab', // Facebook
  'instagram',
  'twitter',
  'snapchat',
  'linkedinapp',
  'pinterest',
];

/** Tokens of standalone browsers on cut-down engines, told to open the page elsewhere as an app's
 *  built-in browser is, though their own menu adds a page to the home screen. Lowercase substrings. */
const LIMITED_BROWSER_TOKENS: readonly string[] = ['ucbrowser', 'quark'];

/** What the page reads of its browser: the agent and how many touches its screen takes. */
export interface BrowserEnv { userAgent: string; maxTouchPoints: number }

const IOS_UA = /iphone|ipad|ipod/;

/** Whether the page runs on iOS or iPadOS; an iPad asking for desktop sites names itself a Mac, and
 *  only its touch screen gives it away. */
export function isAppleTouchOs(env: BrowserEnv): boolean {
  const ua = env.userAgent.toLowerCase();
  return IOS_UA.test(ua) || (ua.includes('macintosh') && env.maxTouchPoints > 1);
}

/** The live device's `BrowserEnv`, or null where there is no navigator (SSR / tests). */
export function browserEnv(): BrowserEnv | null {
  if (typeof navigator === 'undefined' || !navigator.userAgent) return null;
  return { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0 };
}

/**
 * iOS makes this harder: every browser there is WebKit, so the engine tells you nothing. A real
 * iOS browser identifies itself (Safari, CriOS, FxiOS, EdgiOS…); a WKWebView embedded in an app
 * carries the OS string, or on an iPad asking for desktop sites a Mac's, and no browser token at all,
 * which is the signature used here.
 */
function isBareIosWebView(env: BrowserEnv): boolean {
  if (!isAppleTouchOs(env)) return false;
  return !/(safari|crios|fxios|edgios|opios|chrome)/.test(env.userAgent.toLowerCase());
}

/** Tokens of browsers of their own built on Android's system WebView, which keep its `; wv` token. */
const WEBVIEW_BROWSER_TOKENS: readonly string[] = ['vivobrowser'];

/** Android's WebView says so directly, via the `; wv` build token, unless a browser of its own wraps it. */
function isAndroidWebView(ua: string): boolean {
  return /android/.test(ua) && /;\s*wv\)/.test(ua) && !WEBVIEW_BROWSER_TOKENS.some((token) => ua.includes(token));
}

/** Whether the page runs inside another app rather than in a browser of its own. */
function isAppBuiltInEnv(env: BrowserEnv): boolean {
  const ua = env.userAgent.toLowerCase();
  if (IN_APP_TOKENS.some((token) => ua.includes(token))) return true;
  return isAndroidWebView(ua) || isBareIosWebView(env);
}

/** The decision over what the page reads of its browser: another app's, or a cut-down one. */
function isInAppBrowserEnv(env: BrowserEnv): boolean {
  const ua = env.userAgent.toLowerCase();
  return LIMITED_BROWSER_TOKENS.some((token) => ua.includes(token)) || isAppBuiltInEnv(env);
}

/** The live answer for this page, false where there is no navigator (SSR / tests). */
export function isInAppBrowser(): boolean {
  const env = browserEnv();
  return env !== null && isInAppBrowserEnv(env);
}

/** Whether the page runs as an installed app (a home-screen or desktop install) rather than in a tab. */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  const shown = (mode: string) => typeof window.matchMedia === 'function' && window.matchMedia(`(display-mode: ${mode})`).matches;
  // iOS reports a home-screen app through `navigator.standalone` alone before 16.4.
  return shown('standalone') || shown('fullscreen') || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** The token QQ Browser on a phone names itself by, which its desktop form, `QQBrowser/`, does not
 *  carry. An app that embeds Tencent's kernel sends the same token with the kernel's own, `TBS/`. */
const QQ_BROWSER_PHONE_TOKEN = 'mqqbrowser/';
const EMBEDDED_KERNEL_TOKEN = ' tbs/';

/**
 * Where what becomes of a download the page starts is unknown, as far as the agent names it: `app`,
 * another app's built-in browser, told by that app's own token or by Tencent's kernel as an app embeds
 * it; `browser`, a browser of the player's own in which a file the page handed out was measured not to
 * be saved, which is QQ Browser on a phone; null everywhere else. Only a name tells: an Android
 * WebView or an iPhone page that names no app may be a browser the player installed or the app's own
 * home-screen form, so both read null, as does the installed app in any engine.
 */
export function unknownDownloadPlace(env: BrowserEnv): 'app' | 'browser' | null {
  if (isInstalledApp()) return null;
  const ua = env.userAgent.toLowerCase();
  if (IN_APP_TOKENS.some((token) => ua.includes(token))) return 'app';
  if (!ua.includes(QQ_BROWSER_PHONE_TOKEN)) return null;
  return ua.includes(EMBEDDED_KERNEL_TOKEN) ? 'app' : 'browser';
}

/** Whether the engine takes a clipboard write only when it starts inside a press, as WebKit documents
 *  (webkit.org/blog/10855/async-clipboard-api): every browser on iOS and iPadOS, and on a Mac whatever
 *  names AppleWebKit and no Chromium, which is Safari and an app's WebKit view, whether or not the
 *  view names Safari. False where there is no navigator. */
export function clipboardWriteNeedsPress(): boolean {
  const env = browserEnv();
  if (env === null) return false;
  const ua = env.userAgent.toLowerCase();
  return isAppleTouchOs(env) || (ua.includes('applewebkit') && !/chrome|chromium|android/.test(ua));
}

/** HarmonyOS 5 and later name OpenHarmony and not Android; its browsers are ArkWeb, a Chromium that
 *  fires `beforeinstallprompt` though the browser may open no dialog for it. */
const OPEN_HARMONY_UA = /\bopenharmony\b/i;

/** Huawei's browser on Android names itself so; its menu has Add to desktop, as on HarmonyOS. */
const HUAWEI_BROWSER_UA = /\bhuaweibrowser\//i;

/**
 * Where the browser's own menu adds the page to the home screen, the way left when the page can open
 * no dialog for it: `share`, an iPhone or iPad browser whose Share menu has Add to Home Screen, which
 * WebKit allows only to Safari and browsers holding Apple's web-browser entitlement
 * (webkit.org/blog/13878; the Google app, `GSA/`, holds none though its agent carries Safari's token);
 * `menu`, a HarmonyOS browser or Huawei's on Android, whose menu has Add to desktop; `android`, any
 * other Android browser, whose menu names it Add to home screen or Add to desktop; null elsewhere,
 * in an app's built-in browser, and where there is no navigator (SSR / tests).
 */
export function homeScreenSteps(): 'share' | 'menu' | 'android' | null {
  const env = browserEnv();
  if (env === null || isAppBuiltInEnv(env)) return null;
  if (OPEN_HARMONY_UA.test(env.userAgent) || HUAWEI_BROWSER_UA.test(env.userAgent)) return 'menu';
  if (/\bandroid\b/i.test(env.userAgent)) return 'android';
  return isAppleTouchOs(env) && !/\bgsa\//i.test(env.userAgent) ? 'share' : null;
}


/** Whether the browser asks the visitor before keeping a site's storage: Gecko (Firefox, not Firefox on
 *  iOS, which is WebKit) shows a permission prompt for `navigator.storage.persist()`, where Chromium
 *  and WebKit decide silently. False where there is no navigator. */
export function asksBeforeKeepingStorage(): boolean {
  const env = browserEnv();
  return env !== null && /\bgecko\/\d/i.test(env.userAgent) && /\bfirefox\//i.test(env.userAgent);
}

const PROBE_WIDTH = 200;
const PROBE_ZOOM = 0.5;

let rectsInScreenPx: boolean | null = null;

/** A 200px box under zoom 0.5 measures 100 on a standardized engine and 200 on a legacy one; a
 *  reading with no layout (jsdom) counts as screen pixels. */
function probeZoomedRects(): boolean {
  if (typeof document === 'undefined' || !document.body) return true;
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:0;top:0;width:${PROBE_WIDTH}px;height:10px;zoom:${PROBE_ZOOM};visibility:hidden;pointer-events:none`;
  document.documentElement.appendChild(box);
  const width = box.getBoundingClientRect().width;
  box.remove();
  return Math.abs(width - PROBE_WIDTH) > 1;
}

/** Whether this engine reports a zoomed subtree's rects in screen pixels, as the standard has it;
 *  Chromium before 128 reports them in the subtree's own CSS pixels. Probed once, at first use. */
export function zoomedRectsAreVisual(): boolean {
  if (rectsInScreenPx === null) rectsInScreenPx = probeZoomedRects();
  return rectsInScreenPx;
}

/** Clears the cached probe so a test can pose another engine. */
export function __resetZoomedRectsProbe(): void {
  rectsInScreenPx = null;
}
