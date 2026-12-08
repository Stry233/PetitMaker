/** A Vite glob's `?url` results keyed by each file's basename less `suffix` (its extension, or a
 *  fixed tail such as `-icon.png`), the key every asset resolver here looks a file up by. */
export function byBasename(modules: Record<string, string>, suffix: string): ReadonlyMap<string, string> {
  const urls = new Map<string, string>();
  for (const path in modules) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    urls.set(name.endsWith(suffix) ? name.slice(0, -suffix.length) : name, modules[path]!);
  }
  return urls;
}
