/**
 * Asks the browser to keep this site's storage under storage pressure (`navigator.storage.persist`),
 * once per page and never where it would prompt the visitor. Chromium and WebKit grant it by their own
 * heuristics without a word; WebKit's seven-day removal of an unvisited site's script-written storage
 * applies whatever the answer, except in a Home Screen app. An edition whose host turns the request off
 * never makes it (`ASKS_TO_KEEP_STORAGE`), and its build loads `keep-off-lite.ts` in this module's place,
 * so the package does not carry the call either.
 */
import { ASKS_TO_KEEP_STORAGE } from '../build/edition';
import { asksBeforeKeepingStorage } from '../device/browser-env';

/** The page-wide request, made at most once. */
let asked = false;

export function keepStorage(): void {
  if (asked || !ASKS_TO_KEEP_STORAGE) return;
  asked = true;
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage?.persist || !storage.persisted || asksBeforeKeepingStorage()) return;
  void storage.persisted().then((kept) => (kept ? undefined : storage.persist())).catch(() => undefined);
}

export function __resetKeptStorage(): void {
  asked = false;
}
