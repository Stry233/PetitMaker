/** A 1×1 transparent AVIF with an alpha plane, as the atlases have, 455 bytes. */
const AVIF_PROBE = 'data:image/avif;base64,AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAXBtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAABlAABAAAAAAAAAB8AAgAAAAABswABAAAAAAAAABQAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABhdjAxAAAAABVpbmZlAgAAAAACAABhdjAxAAAAAA5waXRtAAAAAAABAAAAr2lwcnAAAACKaXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQAcAAAAAA5waXhpAAAAAAEIAAAAOGF1eEMAAAAAdXJuOm1wZWc6bXBlZ0I6Y2ljcDpzeXN0ZW1zOmF1eGlsaWFyeTphbHBoYQAAAAAdaXBtYQAAAAAAAAACAAEDgQIDAAIEhAIFhgAAABppcmVmAAAAAAAAAA5hdXhsAAIAAQABAAAAO21kYXQSAAoHOAAGkBDQaTISGUJjBMPPPPNBIACQQMkcYUK+EgAKBBgABhUyChgAKKEAAiEdy2A=';

/** How long the probe may take before the page settles on the fallback, in ms; a decoding engine answers in a few. */
const PROBE_LIMIT_MS = 1000;

let decodes = false;
let probe: Promise<boolean> | null = null;

/** Decodes a tiny AVIF once per page and remembers whether this engine could; resolves false where there
 *  is no document, on a failed decode and past the limit. Never rejects. */
export function probeAvif(): Promise<boolean> {
  return probe ??= new Promise<boolean>((resolve) => {
    if (typeof Image === 'undefined') { resolve(false); return; }
    const image = new Image();
    const settle = (ok: boolean) => { clearTimeout(limit); decodes ||= ok; resolve(decodes); };
    const limit = setTimeout(() => settle(false), PROBE_LIMIT_MS);
    image.onload = () => settle(image.naturalWidth === 1);
    image.onerror = () => settle(false);
    image.src = AVIF_PROBE;
  });
}

/** Whether the probe found this engine decodes AVIF; false until it has answered. */
export function decodesAvif(): boolean {
  return decodes;
}
