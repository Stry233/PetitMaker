/**
 * Stands in for `keep.ts` in the package of a Lite host whose container turns the browser's storage
 * persistence off (`LiteHost.storageKeeping`): packaging refuses such a package that carries the call.
 */
export function keepStorage(): void {}
