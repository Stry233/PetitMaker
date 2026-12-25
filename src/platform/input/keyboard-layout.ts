/*
 * The system keyboard layout as the browser reports it (Keyboard Map API, `navigator.keyboard`):
 * each writing-system key's physical code (`KeyQ`, `Semicolon`) to the character it types with no
 * modifier, a dead key given as its standalone character. Only Chromium offers it, only in a secure
 * context, and a frame of another origin is refused (`SecurityError`) unless its embedder allows
 * `keyboard-map`; everywhere else the answer is null. The layout reported is the system's
 * highest-priority ASCII-capable one, which is the one shortcuts type in.
 */

/** Physical key code → the character the key types unshifted. */
export type KeyboardLayout = ReadonlyMap<string, string>;

interface KeyboardMapApi {
  getLayoutMap(): Promise<ReadonlyMap<string, string>>;
  addEventListener?(type: 'layoutchange', listener: () => void): void;
  removeEventListener?(type: 'layoutchange', listener: () => void): void;
}

function keyboardApi(): KeyboardMapApi | null {
  if (typeof navigator === 'undefined') return null;
  const api = (navigator as Navigator & { keyboard?: Partial<KeyboardMapApi> }).keyboard;
  return api && typeof api.getLayoutMap === 'function' ? (api as KeyboardMapApi) : null;
}

/** The layout now, or null where the browser does not report one or refuses to. */
async function readKeyboardLayout(): Promise<KeyboardLayout | null> {
  const api = keyboardApi();
  if (!api) return null;
  try {
    return new Map(await api.getLayoutMap());
  } catch {
    return null;
  }
}

/**
 * Tells `onLayout` the layout at once and again whenever it may have changed: on the API's
 * `layoutchange` where the browser fires it, and as the window regains focus, since a layout switched
 * in another app is only seen then. A late answer to an earlier reading is dropped. Returns the stop.
 */
export function watchKeyboardLayout(onLayout: (layout: KeyboardLayout | null) => void): () => void {
  const api = keyboardApi();
  if (!api) {
    onLayout(null);
    return () => {};
  }
  let reading = 0;
  let stopped = false;
  const read = (): void => {
    const mine = ++reading;
    void readKeyboardLayout().then((layout) => { if (!stopped && mine === reading) onLayout(layout); });
  };
  read();
  api.addEventListener?.('layoutchange', read);
  window.addEventListener('focus', read);
  return () => {
    stopped = true;
    api.removeEventListener?.('layoutchange', read);
    window.removeEventListener('focus', read);
  };
}
