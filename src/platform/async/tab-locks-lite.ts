/**
 * The offline edition's stand-in for `tab-locks.ts`. It keeps one map, which no tab locks and of
 * which no tab tells another, and its hosts refuse a package that names the Web Locks API.
 */
import type { TabChannel, TabLocks } from './tab-locks';

export function tabLocksAvailable(): boolean {
  return false;
}

export async function proveTabLocks(): Promise<boolean> {
  return false;
}

export async function tabLockFreed(_name: string, _dropped?: AbortSignal): Promise<void> {}

export const browserTabLocks: TabLocks = {
  take: async () => null,
  steal: () => new Promise(() => {}),
  names: async () => [],
  heldByOther: async () => false,
  alone: (_name, work) => work(),
};

export function browserTabChannel<M>(_name: string): TabChannel<M> {
  return { post: () => {}, listen: () => () => {} };
}
