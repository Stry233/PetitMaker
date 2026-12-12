/**
 * Whether this page may still write to the browser's storage. A local data reset closes it for the
 * rest of the page's life, so nothing a module owes or starts while the reset runs or the page
 * unloads outlives it: a pref write is refused (`prefs.ts`), no database is opened (`idb-store.ts`)
 * and an owed write is dropped (`async/debounced-write.ts`). Removals are never refused.
 */
let open = true;

export const storageOpen = (): boolean => open;

/** Ends this page's writes to storage; only a reload opens it again. */
export function closeStorage(): void {
  open = false;
}

/** Opens storage again, as the reload that follows a reset does. */
export function __resetStorageGate(): void {
  open = true;
}
