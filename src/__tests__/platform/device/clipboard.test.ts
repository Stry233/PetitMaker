// @vitest-environment jsdom
/** Text reaches the clipboard by the clipboard interface, or by the copy command where a browser
 *  refuses the interface, as the system WebView inside a host's Android app does. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyPicture, copyText, copyTextOnceReady } from '../../../platform/device/clipboard';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function stageClipboard(writeText: (text: string) => Promise<void>, command: boolean): { copied: string[] } {
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  document.execCommand = vi.fn(() => {
    if (command) copied.push(document.querySelector('textarea')?.value ?? '');
    return command;
  });
  return { copied };
}

describe('copying text', () => {
  it('[UI-123] takes the copy command where the clipboard interface is refused, and gives the focus back', async () => {
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();
    const { copied } = stageClipboard(() => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')), true);
    expect(await copyText('https://petitmaker.example/#map=AAAA')).toBe(true);
    expect(copied).toEqual(['https://petitmaker.example/#map=AAAA']);
    expect(document.activeElement).toBe(button);
    expect(document.querySelectorAll('textarea')).toHaveLength(0);
    button.remove();
  });

  it('[UI-123] says the text did not land where both ways are refused', async () => {
    stageClipboard(() => Promise.reject(new Error('refused')), false);
    expect(await copyText('text')).toBe(false);
  });

  it('[UI-123] says a picture did not land where the browser has no picture clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} });
    expect(await copyPicture(new Blob(['png'], { type: 'image/png' }))).toBe(false);
  });
});

/** A blob's text, read the way jsdom offers. */
const textOf = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
});

type Kinds = Record<string, Blob | Promise<Blob>>;

/** A clipboard as an engine with promised items has it: `write` waits for each item's value and takes
 *  it, or is refused with what the value's promise threw; `writeText` and the copy command stand as
 *  staged. `promised` false is an engine whose item takes only a finished value. */
function stagePromisedClipboard({ promised = true, write = true, writeText = true, command = false } = {}) {
  const copied: string[] = [];
  const calls = { write: 0, writeText: 0 };
  vi.stubGlobal('ClipboardItem', class {
    kinds: Kinds;
    constructor(kinds: Kinds) {
      if (!promised && Object.values(kinds).some((value) => !(value instanceof Blob))) throw new TypeError('Failed to convert value to \'Blob\'.');
      this.kinds = kinds;
    }
  });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    write: async (items: { kinds: Kinds }[]) => {
      calls.write += 1;
      if (!write) throw new DOMException('Write permission denied.', 'NotAllowedError');
      for (const item of items) copied.push(await textOf(await item.kinds['text/plain']!));
    },
    writeText: async (text: string) => {
      calls.writeText += 1;
      if (!writeText) throw new DOMException('Write permission denied.', 'NotAllowedError');
      copied.push(text);
    },
  } });
  document.execCommand = vi.fn(() => {
    if (command) copied.push(document.querySelector('textarea')?.value ?? '');
    return command;
  });
  return { copied, calls };
}

const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const WECHAT_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
/** Apps on a Mac that show a page in WebKit and name no Safari: WeChat, and a view that names nothing. */
const WECHAT_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) MicroMessenger/6.8.0(0x16080000) MacWechat/3.8.7(0x13080712) XWEB/1191 Flue';
const MAC_WEB_VIEW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const EDGE_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
const CHROME_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
/** The kernel of a host's Android app, where only the plain write of a text was measured to arrive. */
const HOST_APP_ANDROID = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/6.2 TBS/048919 Mobile Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const engine = (agent: string): void => { vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent); };

/** A text that is made later: `ready` hands it over, `fail` throws in its making. */
function later(): { pending: Promise<string | null>; ready: (text: string | null) => void; fail: (error: Error) => void } {
  let ready = (_text: string | null): void => {};
  let fail = (_error: Error): void => {};
  const pending = new Promise<string | null>((resolve, reject) => { ready = resolve; fail = reject; });
  return { pending, ready, fail };
}

describe('copying a text that is still being made when the press comes', () => {
  it('[UI-123] in WebKit starts the write in the turn of the press, before the text is ready, and lands it once it is', async () => {
    for (const agent of [SAFARI_IPHONE, WECHAT_IPHONE, SAFARI_MAC, WECHAT_MAC, MAC_WEB_VIEW]) {
      engine(agent);
      const { copied, calls } = stagePromisedClipboard();
      const { pending, ready } = later();
      const done = copyTextOnceReady(pending);
      expect(calls.write, agent).toBe(1);
      expect(copied).toEqual([]);
      ready('https://petitmaker.example/#map=AAAA');
      expect(await done).toBe(true);
      expect(copied).toEqual(['https://petitmaker.example/#map=AAAA']);
      expect(calls.writeText).toBe(0);
    }
  });

  it('[UI-123] in every other engine writes the text once it is ready, the plain way, and starts nothing before', async () => {
    for (const agent of [CHROME_DESKTOP, EDGE_MAC, HOST_APP_ANDROID, FIREFOX]) {
      engine(agent);
      const { copied, calls } = stagePromisedClipboard();
      const { pending, ready } = later();
      const done = copyTextOnceReady(pending);
      await Promise.resolve();
      expect(calls, agent).toEqual({ write: 0, writeText: 0 });
      ready('https://petitmaker.example/#map=EEEE');
      expect(await done).toBe(true);
      expect(copied).toEqual(['https://petitmaker.example/#map=EEEE']);
      expect(calls).toEqual({ write: 0, writeText: 1 });
    }
  });

  it('[UI-123] takes the plain write once the text is ready where the engine\'s item takes no promise', async () => {
    engine(SAFARI_IPHONE);
    const { copied, calls } = stagePromisedClipboard({ promised: false });
    const { pending, ready } = later();
    const done = copyTextOnceReady(pending);
    ready('https://petitmaker.example/#map=BBBB');
    expect(await done).toBe(true);
    expect(copied).toEqual(['https://petitmaker.example/#map=BBBB']);
    expect(calls).toEqual({ write: 0, writeText: 1 });
  });

  it('[UI-123] takes the plain write, then the copy command, where the promised write is refused', async () => {
    engine(SAFARI_IPHONE);
    const { copied, calls } = stagePromisedClipboard({ write: false, writeText: false, command: true });
    const { pending, ready } = later();
    const done = copyTextOnceReady(pending);
    ready('https://petitmaker.example/#map=CCCC');
    expect(await done).toBe(true);
    expect(copied).toEqual(['https://petitmaker.example/#map=CCCC']);
    expect(calls).toEqual({ write: 1, writeText: 1 });
  });

  it('[UI-123] takes the plain write where the page has no picture clipboard at all', async () => {
    engine(SAFARI_IPHONE);
    const { copied } = stageClipboard((text) => { copied.push(text); return Promise.resolve(); }, false);
    expect(await copyTextOnceReady(Promise.resolve('https://petitmaker.example/#map=DDDD'))).toBe(true);
    expect(copied).toEqual(['https://petitmaker.example/#map=DDDD']);
  });

  it('[UI-123] says the text did not land where every way is refused', async () => {
    engine(SAFARI_IPHONE);
    const { copied } = stagePromisedClipboard({ write: false, writeText: false, command: false });
    expect(await copyTextOnceReady(Promise.resolve('text'))).toBe(false);
    expect(copied).toEqual([]);
  });

  it('[UI-123] writes nothing where there turns out to be nothing to copy', async () => {
    engine(SAFARI_IPHONE);
    const { copied, calls } = stagePromisedClipboard();
    const { pending, ready } = later();
    const done = copyTextOnceReady(pending);
    ready(null);
    expect(await done).toBeNull();
    expect(copied).toEqual([]);
    expect(calls.writeText).toBe(0);
  });

  it('[UI-123] hands on what the text\'s making threw, with nothing written', async () => {
    engine(SAFARI_IPHONE);
    const { copied, calls } = stagePromisedClipboard();
    const { pending, fail } = later();
    const done = copyTextOnceReady(pending);
    fail(new Error('the link could not be written'));
    await expect(done).rejects.toThrow('the link could not be written');
    expect(copied).toEqual([]);
    expect(calls.writeText).toBe(0);
  });
});
