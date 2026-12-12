/**
 * The boot ground a Lite package's entry page may draw before its script has arrived, as the names its
 * parts are found by, the list of script files its loader fetches and the setup that loader reads. The build writes them
 * (`scripts/lite-build-plugin.mts`), the packager checks them (`scripts/lite-validation.mts`) and
 * `src/lite/boot.js`, a classic script that imports nothing, spells the same names.
 */
export const BOOT_GROUND = {
  id: 'petit-boot', files: 'data-boot-files', setup: 'data-boot-setup', column: 'data-boot-column', tile: 'data-boot-tile', landed: 'on',
  pill: 'data-boot-pill', fill: 'data-boot-fill', label: 'data-boot-label', count: 'data-boot-count', still: 'data-boot-still',
  failure: 'data-boot-failure', reason: 'data-boot-reason', retry: 'data-boot-retry', release: 'bootRelease',
} as const;

/** The ground's words in one language the package carries, with the tag they are set under: the bar's
 *  label, and for a file that never arrived the reason and the name of the action that asks for it again. */
export interface BootLabel { locale: string; tag: string; text: string; failed: string; retry: string }

/** The ground as its loader leaves it: `BOOT_GROUND.release` drops the loader's window listener, which
 *  the hand-off calls as the ground leaves the page. */
export type BootGroundElement = HTMLElement & { [BOOT_GROUND.release]?: () => void };

/** What the loader reads beside the file list: the storage keys the editor keeps its language and its
 *  motion preference under, the window height in css px below which the column zooms down to fit, and
 *  the labels in the order the editor guesses a language by. */
export interface BootSetup { localeKey: string; motionKey: string; room: number; labels: readonly BootLabel[] }

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** The setup a `BOOT_GROUND.setup` value holds; null where it is none. */
export function readBootSetup(value: string): BootSetup | null {
  let setup: Partial<BootSetup> | null;
  try { setup = JSON.parse(value) as Partial<BootSetup> | null; } catch { return null; }
  if (!setup || !isText(setup.localeKey) || !isText(setup.motionKey) || !(Number(setup.room) > 0) || !Array.isArray(setup.labels)) return null;
  const labels = setup.labels as readonly Partial<BootLabel>[];
  const worded = ({ locale, tag, text, failed, retry }: Partial<BootLabel>): boolean => [locale, tag, text, failed, retry].every(isText);
  if (!labels.every((label) => label && worded(label))) return null;
  return setup as BootSetup;
}

/** A script file the loader fetches, with the bytes it counts for. */
export interface BootFile { name: string; bytes: number }

/** `BOOT_GROUND.files`' value: each file as `name:bytes`, the app's own script last. */
export function bootFileList(files: readonly BootFile[]): string {
  return files.map(({ name, bytes }) => `${name}:${bytes}`).join(' ');
}

/** The files a `BOOT_GROUND.files` value names, each beside the entry page; null where it is no such list. */
export function readBootFileList(value: string): BootFile[] | null {
  const files = value.split(' ').map((item) => /^([\w-]+(?:\.[\w-]+)*\.js):(\d+)$/.exec(item));
  if (!files.length || files.some((file) => file === null)) return null;
  return files.map((file) => ({ name: file![1]!, bytes: Number(file![2]) }));
}
