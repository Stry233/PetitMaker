/**
 * Asks the browser to keep this site's storage under storage pressure (`navigator.storage.persist`),
 * once per page and never where it would prompt the visitor. Chromium and WebKit grant it by their own
 * heuristics without a word; WebKit's seven-day removal of an unvisited site's script-written storage
 * applies whatever the answer, except in a Home Screen app.
 */
import { asksBeforeKeepingStorage } from '../device/browser-env';

/** The page-wide request, made at most once. */
let asked = false;

export function keepStorage(): void {
  if (asked) return;
  asked = true;
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage?.persist || !storage.persisted || asksBeforeKeepingStorage()) return;
  void storage.persisted().then((kept) => (kept ? undefined : storage.persist())).catch(() => undefined);
}

export function __resetKeptStorage(): void {
  asked = false;
}
