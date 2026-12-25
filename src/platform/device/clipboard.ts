/** The system clipboard's writes, text and a picture, and the edition's gate over them. */
import { SUPPORTS_CLIPBOARD } from '../build/edition';
import { clipboardWriteNeedsPress } from './browser-env';

/** Copies `text` by the browser's copy command, from a field of its own that is selected and removed
 *  again; whether the command took it, which is never outside a page. The page's focus goes back where it was. */
function commandCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus();
  }
}

/** Writes `text` to the system clipboard and answers whether it landed: false in an edition without
 *  clipboard support and when the browser refuses both ways. The clipboard interface comes first; where
 *  the page has none (an insecure context) or it is refused, as an Android system WebView refuses it,
 *  the copy command is tried. The write starts in the turn of the call, so a press's activation covers it only
 *  where the caller awaited nothing between the press and the call. */
export async function copyText(text: string): Promise<boolean> {
  if (!SUPPORTS_CLIPBOARD) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return commandCopy(text);
  }
}

/** Writes the text `pending` gives to the system clipboard and answers whether it landed, or null where
 *  `pending` gave none; what `pending` threw is handed on with nothing written. In an engine that takes
 *  a write only from inside a press (`browser-env.ts:clipboardWriteNeedsPress`) the write starts in the
 *  turn of the call, as a `ClipboardItem` whose value is the promise of the text, so the press covers
 *  it while the text is still being made. Everywhere else, and where that engine's item takes no
 *  promise or the write is refused, the text is written once it is ready, as `copyText` writes it: a
 *  place may report such an item written and lose it, and only the plain write was measured there. */
export async function copyTextOnceReady(pending: Promise<string | null>): Promise<boolean | null> {
  if (SUPPORTS_CLIPBOARD && clipboardWriteNeedsPress() && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const value = pending.then((text) => {
      if (text === null) throw new Error('Nothing to copy');
      return new Blob([text], { type: 'text/plain' });
    });
    // What `value` throws is read from `pending` below, so it is not lost here.
    value.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': value })]);
      return (await pending) === null ? null : true;
    } catch {
      // The plain write follows.
    }
  }
  const text = await pending;
  return text === null ? null : copyText(text);
}

/** Writes `image`, a PNG, to the system clipboard and answers whether the browser took it: false in an
 *  edition without clipboard support, where the browser has no picture clipboard and when it refuses.
 *  A browser takes a picture only inside a press, so the caller runs this in a press's own listener;
 *  whether what it took then reaches the clipboard is the place's to say (`host/web-host-place.ts`). */
export async function copyPicture(image: Blob): Promise<boolean> {
  if (!SUPPORTS_CLIPBOARD || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    return true;
  } catch {
    return false;
  }
}
