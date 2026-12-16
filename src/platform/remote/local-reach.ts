/**
 * What the browser says of this page's reach to addresses on the user's side of the network: a
 * program on the same machine, or a server on the local network. Browsers have filed that
 * permission under several names; this is the one place that knows them.
 */

/** The permission's names by what is reached, newest first. */
const NAMES = {
  loopback: ['loopback-network', 'local-network-access'],
  'local-network': ['local-network', 'local-network-access'],
} as const;

/** The permission's state under each of its names this browser knows, in the order above; none where the browser
 *  files no such permission, or has no permissions to ask. */
export async function localReachStates(kind: keyof typeof NAMES): Promise<PermissionState[]> {
  const states: PermissionState[] = [];
  for (const name of NAMES[kind]) {
    try {
      states.push((await navigator.permissions.query({ name } as unknown as PermissionDescriptor)).state);
    } catch {
      // This browser files no permission under that name.
    }
  }
  return states;
}
