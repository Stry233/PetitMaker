/**
 * The address of the site's root folder, where `index.html` and the files of `public/` stand. A build
 * with an absolute base names it; a package's relative base (`./`) is the page's own folder, and in a
 * worker, whose address is its script's in the build's `assets/` folder, the folder above that.
 */
export function siteRoot(base: string = import.meta.env.BASE_URL): string {
  const page = typeof document !== 'undefined';
  const here = page ? document.baseURI : typeof location !== 'undefined' ? location.href : 'http://localhost/';
  if (/^(?:[a-z][\w+.-]*:|\/)/i.test(base) || page) return new URL(base, here).href;
  return new URL(`../${base}`, here).href;
}

/** The absolute address of `file`, a path under the site's root. */
export function siteUrl(file: string): string {
  return new URL(file, siteRoot()).href;
}
