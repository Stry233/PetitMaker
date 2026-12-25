// @vitest-environment jsdom
/**
 * The app's own site reads where it stands from what the user agent names, and from nothing else: a
 * browser, another app's built-in browser, or a browser measured to save nothing. A row's agent is a
 * string its maker published (the source beside it), one this project measured, or one written from
 * memory of the product's own agent, which the row says.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __setPlaceTraits, placeTraits } from '../../../platform/host/web-host-place';

type Reads = 'browser' | 'app' | 'unsaving browser';
type Row = readonly [name: string, reads: Reads, agent: string, touches?: number];

const A14 = 'Linux; Android 14; V2307A Build/UP1A.231005.007';
const IPH = 'iPhone; CPU iPhone OS 17_4 like Mac OS X';
const IPAD = 'iPad; CPU OS 17_4 like Mac OS X';
const MAC = 'Macintosh; Intel Mac OS X 10_15_7';
const WIN = 'Windows NT 10.0; Win64; x64';
const WK = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const CR = (v: string) => `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}`;
const WV = (v: string) => `AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${v} Mobile Safari/537.36`;

/** Agents as their makers publish them. */
const PUBLISHED: readonly Row[] = [
  // developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/User-Agent/Firefox
  ['Firefox Android', 'browser', 'Mozilla/5.0 (Android 4.4; Mobile; rv:41.0) Gecko/41.0 Firefox/41.0'],
  ['Firefox iPhone', 'browser', 'Mozilla/5.0 (iPhone; CPU iPhone OS 8_3 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) FxiOS/1.0 Mobile/12F69 Safari/600.1.4'],
  ['Firefox iPad, which names itself as Safari', 'browser', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1 Safari/605.1.15', 5],
  // learn.microsoft.com/en-us/microsoft-edge/web-platform/user-agent-guidance
  ['Edge desktop', 'browser', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0'],
  ['Edge Android', 'browser', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.0.0'],
];

/** Agents this project read in the page itself, in a run of its own. */
const MEASURED: readonly Row[] = [
  // QQ Browser 20.9 in an Android 14 emulator, the run in which a map file was not saved.
  ['QQ Browser Android', 'unsaving browser', 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; sdk_gphone64_arm64 Build/UE1A.230829.050) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/20.9 Mobile Safari/537.36 COVC/049003'],
  // An app that embeds Tencent's kernel, as a host's Android app sent it.
  ['An app on Tencent\'s kernel', 'app', 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/6.2 TBS/048919 Mobile Safari/537.36'],
  // The same app before that kernel has loaded: the system's WebView, which names no app.
  ['The system WebView of an app that names itself nowhere', 'browser', 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/113.0.5672.136 Mobile Safari/537.36'],
  // Playwright's own builds.
  ['WebKit 27.2', 'browser', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15', 0],
  ['Chromium 159, headless', 'browser', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.8154.6 Safari/537.36', 0],
  ['Firefox 159', 'browser', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:159.0) Gecko/20100101 Firefox/159.0', 0],
];

/** Agents written from memory of the products' own; none was captured for this table. */
const RECALLED: readonly Row[] = [
  // Browsers of the player's own.
  ['Chrome desktop', 'browser', `Mozilla/5.0 (${WIN}) ${CR('131.0.0.0')} Safari/537.36`],
  ['Chrome Android', 'browser', `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${CR('131.0.0.0')} Mobile Safari/537.36`],
  ['Chrome iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`],
  ['Chrome iPad, desktop site', 'browser', `Mozilla/5.0 (${MAC}) ${WK} CriOS/131.0.6778.73 Version/17.4 Safari/604.1`, 5],
  ['Safari iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Version/17.4 Mobile/15E148 Safari/604.1`],
  ['Safari iPad', 'browser', `Mozilla/5.0 (${IPAD}) ${WK} Version/17.4 Mobile/15E148 Safari/604.1`, 5],
  ['Safari Mac', 'browser', `Mozilla/5.0 (${MAC}) ${WK} Version/17.4 Safari/605.1.15`, 0],
  ['Firefox desktop', 'browser', `Mozilla/5.0 (${WIN}; rv:133.0) Gecko/20100101 Firefox/133.0`],
  ['Edge iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Version/17.0 EdgiOS/131.0.2903.68 Mobile/15E148 Safari/605.1.15`],
  ['Samsung Internet', 'browser', 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36'],
  ['Opera Android', 'browser', `Mozilla/5.0 (Linux; Android 10; K) ${CR('130.0.0.0')} Mobile Safari/537.36 OPR/86.0.0.0`],
  ['Opera iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Version/17.4 Mobile/15E148 Safari/604.1 OPT/5.2.0`],
  ['DuckDuckGo Android', 'browser', 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile DuckDuckGo/5 Safari/537.36'],
  ['DuckDuckGo iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Version/17.4 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`],
  ['Quark Android', 'browser', 'Mozilla/5.0 (Linux; U; Android 14; zh-CN; V2307A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Quark/7.4.5.680 Mobile Safari/537.36'],
  ['Quark iPhone', 'browser', `Mozilla/5.0 (${IPH}; zh-cn) AppleWebKit/601.1.46 (KHTML, like Gecko) Mobile/21E236 Quark/7.1.5.2252 Mobile`],
  ['UC Android', 'browser', 'Mozilla/5.0 (Linux; U; Android 14; zh-CN; V2307A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/16.4.5.1305 Mobile Safari/537.36'],
  ['UC iPhone', 'browser', `Mozilla/5.0 (${IPH}; zh-CN) AppleWebKit/537.51.1 (KHTML, like Gecko) Mobile/21E236 UCBrowser/16.3.9.2179 Mobile AliApp(TUnionSDK/0.1.20.4)`],
  ['Mi Browser', 'browser', 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23049RAD8C Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.118 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.6.60818'],
  ['Huawei Browser', 'browser', `Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00; HMSCore 6.13.0.321) ${CR('114.0.5735.196')} HuaweiBrowser/15.0.4.312 Mobile Safari/537.36`],
  ['HarmonyOS 5 browser', 'browser', `Mozilla/5.0 (Phone; OpenHarmony 5.0) ${CR('114.0.0.0')} Safari/537.36 ArkWeb/4.1.6.1 Mobile`],
  ['OPPO HeyTap browser', 'browser', 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; PJD110 Build/UKQ1.230924.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/115.0.5790.168 Mobile Safari/537.36 HeyTapBrowser/40.8.36.1'],
  ['vivo browser, on the system WebView', 'browser', `Mozilla/5.0 (Linux; Android 14; V2307A; wv) ${WV('87.0.4280.141')} VivoBrowser/27.1.11.0`],
  ['Sogou phone browser, on the system WebView', 'browser', `Mozilla/5.0 (${A14}; wv) ${WV('97.0.4692.98')} SogouMSE,SogouMobileBrowser/5.31.10`],
  ['Via browser, on the system WebView', 'browser', `Mozilla/5.0 (${A14}; wv) ${WV('131.0.6778.135')} Via/5.9.0`],
  ['QQ Browser desktop', 'browser', `Mozilla/5.0 (Windows NT 10.0; WOW64) ${CR('116.0.5845.97')} Safari/537.36 Core/1.116.520.400 QQBrowser/19.5.6571.400`],
  ['360 desktop', 'browser', `Mozilla/5.0 (${WIN}) ${CR('114.0.0.0')} Safari/537.36 QIHU 360SE`],
  ['Telegram Android, a Chrome custom tab', 'browser', `Mozilla/5.0 (Linux; Android 10; K) ${CR('131.0.0.0')} Mobile Safari/537.36`],
  ['The Google app on an iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} GSA/345.0.697231437 Mobile/15E148 Safari/604.1`],
  // QQ Browser on a phone.
  ['QQ Browser iPhone', 'unsaving browser', `Mozilla/5.0 (${IPH}) ${WK} Version/17.4 MQQBrowser/15.1.0 Mobile/15E148 Safari/604.1 QBWebViewUA/2 QBWebViewType/1 WKType/1`],
  ['QQ Browser iPad', 'unsaving browser', `Mozilla/5.0 (${IPAD}) ${WK} Version/17.4 MQQBrowser/15.1.0 Mobile/15E148 Safari/604.1 QBWebViewUA/2 QBWebViewType/1 WKType/1`, 5],
  // Another app's built-in browser, named by the app's own token.
  ['WeChat Android', 'app', `Mozilla/5.0 (${A14}; wv) ${WV('122.0.6261.120')} XWEB/1220133 MMWEBSDK/20240301 MMWEBID/1234 MicroMessenger/8.0.47.2560(0x28002F35) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64`],
  ['WeChat iPhone', 'app', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN`],
  ['WeChat Windows', 'app', `Mozilla/5.0 (${WIN}) ${CR('116.0.0.0')} Safari/537.36 NetType/WIFI MicroMessenger/7.0.20.1781(0x6700143B) WindowsWechat(0x63090a13) XWEB/8555 Flue`],
  ['WeChat Mac', 'app', `Mozilla/5.0 (${MAC}) ${WK} MicroMessenger/6.8.0(0x16080000) MacWechat/3.8.7(0x13080712) XWEB/1191 Flue`, 0],
  ['WeCom Android', 'app', `Mozilla/5.0 (${A14}; wv) ${WV('116.0.0.0')} wxwork/4.1.20 MicroMessenger/7.0.1 NetType/WIFI Language/zh ColorScheme/Light`],
  ['QQ Android', 'app', `Mozilla/5.0 (${A14}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.86 MQQBrowser/6.2 TBS/046805 Mobile Safari/537.36 V1_AND_SQ_9.0.20_5844_YYB_D QQ/9.0.20.14920 NetType/WIFI WebP/0.3.0 AppId/537200218`],
  ['QQ iPhone', 'app', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 QQ/9.0.20.632 V1_IPH_SQ_9.0.20_1_APP_A Pixel/1170 Core/WKWebView Device/Apple(iPhone 13) NetType/WIFI QBWebViewType/1 WKType/1`],
  ['QQ desktop', 'app', `Mozilla/5.0 (${WIN}) AppleWebKit/537.36 (KHTML, like Gecko) QQ/9.9.9-23361 Chrome/116.0.5845.228 Electron/26.2.4 Safari/537.36`],
  ['Weibo Android', 'app', `Mozilla/5.0 (${A14}; wv) ${WV('116.0.0.0')} Weibo (vivo-V2307A__weibo__14.3.1__android__android14)`],
  ['Weibo iPhone', 'app', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 Weibo (iPhone14,5__weibo__14.3.1__iphone__os17.4)`],
  ['Douyin Android', 'app', `Mozilla/5.0 (${A14}; wv) ${WV('117.0.0.0')} aweme_290500 JsSdk/1.0 NetType/WIFI Channel/vivo AppName/aweme app_version/29.5.0 ByteLocale/zh-CN Region/CN BytedanceWebview/d8a21c6`],
  ['Douyin iPhone', 'app', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 aweme_29.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/zh Region/CN BytedanceWebview/d8a21c6`],
  ['The Baidu app', 'app', `Mozilla/5.0 (${A14}; wv) ${WV('97.0.4692.98')} T7/13.59 SP-engine/2.98.0 baiduboxapp/13.59.0.10 (Baidu; P1 14) NABar/1.0`],
  ['Alipay Android', 'app', 'Mozilla/5.0 (Linux; U; Android 14; zh-CN; V2307A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/69.0.3497.100 UWS/3.22.2.59 Mobile Safari/537.36 UCBS/3.22.2.59_220920154211 NebulaSDK/1.8.100112 Nebula AlipayDefined(nt:WIFI,ws:393|0|2.75) AliApp(AP/10.5.16.6000) AlipayClient/10.5.16.6000 Language/zh-Hans Region/CN'],
  ['Alipay iPhone', 'app', `Mozilla/5.0 (${IPH}) ${WK} Mobile/21E219 Ariver/1.1.0 AliApp(AP/10.5.80.6000) Nebula WK RVKType(0) AlipayDefined(nt:WIFI,ws:390|780|3.0) AlipayClient/10.5.80.6000 Language/zh-Hans Region/CN NebulaX/1.0.0`],
  ['DingTalk Android', 'app', 'Mozilla/5.0 (Linux; U; Android 14; zh-CN; V2307A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/69.0.3497.100 UWS/3.22.1.233 Mobile Safari/537.36 AliApp(DingTalk/7.0.50) com.alibaba.android.rimet/31480085 Channel/227200 language/zh-CN abi/64 UT4Aplus/0.2.25 colorScheme/light'],
  ['DingTalk Windows', 'app', `Mozilla/5.0 (${WIN}) ${CR('91.0.4472.124')} Safari/537.36 dingtalk-win/1.0.0 nw(0.14.7) DingTalk(7.0.50-Release.6269101) Mojo/1.0.0 Native AppType(release) Channel/201200`],
  // Another app's built-in browser whose agent names no app the page knows: it cannot be told from a
  // browser the player installed, and reads as one.
  ['Xiaohongshu Android', 'browser', `Mozilla/5.0 (${A14}; wv) ${WV('117.0.0.0')} Resolution/1080*2400 Version/8.26.0 Build/8260123 Device/(vivo;V2307A) discover/8.26.0 NetType/WiFi`],
  ['Xiaohongshu iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 discover/8.26 (iPhone; iOS 17.4; Scale/3.00) Resolution/1170*2532 Version/8.26 Build/8260126 Device/(Apple Inc.;iPhone14,5) NetType/WiFi`],
  ['Bilibili Android', 'browser', `Mozilla/5.0 (${A14}; wv) ${WV('117.0.0.0')} os/android model/V2307A build/7700300 osVer/14 sdkInt/34 network/2 BiliApp/7700300 mobi_app/android channel/vivo innerVer/7700310`],
  ['Feishu Android', 'browser', `Mozilla/5.0 (${A14}; wv) ${WV('110.0.5481.154')} Lark/7.11.5 LarkLocale/zh_CN ChannelName/Feishu TTWebView/1101130056271`],
  ['Feishu iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 Lark/7.11.5 LarkLocale/zh_CN ChannelName/Feishu`],
  ['Feishu desktop', 'browser', `Mozilla/5.0 (${MAC}) ${CR('108.0.5359.215')} Safari/537.36 Lark/7.11.5 LarkLocale/zh_CN ChannelName/Feishu LarkChannel/Feishu`, 0],
  ['An app that names itself by a token the page does not know, Android', 'browser', `Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.004; wv) ${WV('124.0.6367.82')} SomeApp/3.2.1`],
  ['An app that names itself by a token the page does not know, iPhone', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148 SomeApp/3.2.1`],
  ['An iPhone page that names nothing, as the home-screen app and a bare web view both may', 'browser', `Mozilla/5.0 (${IPH}) ${WK} Mobile/15E148`],
  ['A Mac app\'s web view', 'browser', `Mozilla/5.0 (${MAC}) ${WK}`, 0],
];

const TRAITS = {
  browser: { downloads: 'arrives', pictureCopy: true, textCopy: true },
  app: { downloads: 'untold', pictureCopy: false, textCopy: true },
  'unsaving browser': { downloads: 'untold', pictureCopy: false, textCopy: true, ownBrowser: true },
} as const;

/** The app's own site in a page with `agent` whose screen takes `touches`, shown in a tab or installed. */
function stage(agent: string, touches: number, installed = false): void {
  vi.stubGlobal('__PETIT_WEB_HOST__', '');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: touches });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: installed && query === '(display-mode: standalone)' }));
  __setPlaceTraits(null);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __setPlaceTraits(null);
});

describe('the app\'s own site, by what the user agent names', () => {
  for (const [title, rows] of [['published by their makers', PUBLISHED], ['measured by this project', MEASURED], ['written from memory', RECALLED]] as const) {
    it(`[UI-126] reads each agent ${title} as the place it names`, () => {
      const wrong: string[] = [];
      for (const [name, reads, agent, touches] of rows) {
        stage(agent, touches ?? (/iphone|ipad|android/i.test(agent) ? 5 : 0));
        if (JSON.stringify(placeTraits()) !== JSON.stringify(TRAITS[reads])) wrong.push(`${name}: expected ${reads}, read ${JSON.stringify(placeTraits())}`);
      }
      expect(wrong).toEqual([]);
    });
  }

  it('[UI-126] reads the installed app as the app itself, whatever engine shows it', () => {
    for (const [, , agent, touches] of [...MEASURED, ...RECALLED]) {
      stage(agent, touches ?? 5, true);
      expect(placeTraits(), agent).toEqual(TRAITS.browser);
    }
  });
});
