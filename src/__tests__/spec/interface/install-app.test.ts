// @vitest-environment jsdom
/** Install as app, pressed in a phone browser that has made the page an install offer. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { runCommand } from '../../../editor/commands/run';
import { watchInstallOffer } from '../../../platform/device/install/app-install';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { translate } from '../../../i18n/context';

const HUAWEI_BROWSER_HARMONYOS = 'Mozilla/5.0 (Phone; OpenHarmony 5.0; HarmonyOS 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.8.300';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const XIAOMI_BROWSER = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23127PN0CC Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.5993.80 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.6.30814';
const QUARK = 'Mozilla/5.0 (Linux; U; Android 14; zh-CN; V2307A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Quark/7.4.5.680 Mobile Safari/537.36';
/** vivo's own browser runs on the system WebView and keeps its `; wv` token. */
const VIVO_BROWSER = 'Mozilla/5.0 (Linux; Android 17; SM-S931U1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/87.0.4280.141 Mobile Safari/537.36 VivoBrowser/27.1.11.0';
const WECHAT_ANDROID = 'Mozilla/5.0 (Linux; Android 14; V2307A Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220133 MMWEBSDK/20240301 MMWEBID/1234 MicroMessenger/8.0.47.2560(0x28002F35) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64';
/** Longer than any wait the page gives a browser's dialog to appear. */
const LONG_WAIT_MS = 30_000;

let toasts: string[] = [];
let stops: (() => void)[] = [];

/** The page in a phone browser with `userAgent`, which has made no install offer. */
function phone(userAgent: string): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  stops.push(watchInstallOffer());
}

/** The page in a phone browser with `userAgent` that has made its install offer; returns the offer's
 *  `prompt`. A browser that opens its dialog takes the page's focus and answers; one that opens none
 *  answers never. */
function phoneWithOffer(userAgent: string, dialog: 'opens' | 'never' = 'opens'): ReturnType<typeof vi.fn> {
  phone(userAgent);
  const prompt = vi.fn(() => {
    if (dialog === 'opens') window.dispatchEvent(new Event('blur'));
    return Promise.resolve();
  });
  const userChoice = dialog === 'opens' ? Promise.resolve({ outcome: 'accepted' as const }) : new Promise<never>(() => {});
  window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice }));
  return prompt;
}

/** Presses Install as app and lets every wait the page sets run out. */
async function pressInstall() {
  const outcome = runCommand('app.install');
  await vi.advanceTimersByTimeAsync(LONG_WAIT_MS);
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
  toasts = [];
  stops = [setToastPresenter((text) => { toasts.push(text); })];
});

afterEach(() => {
  for (const stop of stops) stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Install as app', () => {
  spec('UI-79', 'opens the browser\'s own install dialog where the browser offers one', async () => {
    const prompt = phoneWithOffer(CHROME_ANDROID);
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([]);
  });

  spec('UI-79', 'on HarmonyOS asks for the browser\'s dialog first and, when none opens, says where the browser menu adds the page', async () => {
    const prompt = phoneWithOffer(HUAWEI_BROWSER_HARMONYOS, 'never');
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([translate('install.steps_menu')]);
  });

  spec('UI-79', 'in an Android browser whose offer opens no dialog says where the browser menu adds the page, and says so again on the next press', async () => {
    const prompt = phoneWithOffer(XIAOMI_BROWSER, 'never');
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([translate('install.steps_android'), translate('install.steps_android')]);
  });

  spec('UI-79', 'in an Android browser that makes no offer says where the browser menu adds the page', async () => {
    phone(QUARK);
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(toasts).toEqual([translate('install.steps_android')]);
  });

  spec('UI-79', 'in a browser of its own built on the system WebView says where the browser menu adds the page', async () => {
    phone(VIVO_BROWSER);
    expect(await pressInstall()).toMatchObject({ ok: true });
    expect(toasts).toEqual([translate('install.steps_android')]);
  });

  spec('UI-80', 'is not offered in an app\'s built-in browser', async () => {
    phone(WECHAT_ANDROID);
    expect(await pressInstall()).toMatchObject({ ok: false });
    expect(toasts).toEqual([]);
  });
});
