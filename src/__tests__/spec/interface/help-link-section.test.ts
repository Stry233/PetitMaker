// @vitest-environment jsdom
/** Help explains Copy map link wherever Save and share shows it: on the app's own site, in a page
 *  that stands where a download's arrival is unknown, and not in a browser, where it does not show. */
import { afterEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';

const WECHAT_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN';
/** QQ Browser 20.9 on Android 14, the agent of the run in which a map file was not saved. */
const QQ_BROWSER_PHONE = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; sdk_gphone64_arm64 Build/UE1A.230829.050) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/20.9 Mobile Safari/537.36 COVC/049003';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

/** The sections of Help's Save and share page as a page with `agent` loads them, each by its anchor
 *  with the keys of its paragraphs. */
async function shareHelp(agent: string): Promise<Record<string, readonly string[]>> {
  vi.resetModules();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  const { HELP_PAGES } = await import('../../../editor/help/catalog');
  return Object.fromEntries(HELP_PAGES.share.sections.map((section) => {
    const { anchor = '', bodyKeys = [] } = section as { anchor?: string; bodyKeys?: readonly string[] };
    return [anchor, bodyKeys];
  }));
}

const shareSections = async (agent: string): Promise<string[]> => Object.keys(await shareHelp(agent));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('Help on Copy map link, on the app\'s own site', () => {
  spec('UI-123', 'has its section where the link shows: another app\'s built-in browser, and a browser measured to save nothing', async () => {
    expect(await shareSections(WECHAT_IPHONE)).toContain('share-place');
    expect(await shareSections(QQ_BROWSER_PHONE)).toContain('share-place');
  });

  spec('UI-123', 'sends a reader who is in a browser already to another browser, and every other reader to a browser', async () => {
    expect((await shareHelp(QQ_BROWSER_PHONE))['share-place']).toEqual(['help.share.place_b1', 'help.share.place_b2_elsewhere']);
    expect((await shareHelp(WECHAT_IPHONE))['share-place']).toEqual(['help.share.place_b1', 'help.share.place_b2']);
  });

  spec('UI-123', 'has no such section in a browser, where the link does not show', async () => {
    expect(await shareSections(CHROME_ANDROID)).not.toContain('share-place');
  });
});
