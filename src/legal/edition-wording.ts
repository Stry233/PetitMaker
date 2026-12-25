/**
 * A document's words for one edition: `<!-- web -->…<!-- /web -->` encloses what only the web edition says,
 * `<!-- lite: … -->` what the offline edition says in its place, and `<!-- host <id>: … -->` what only the
 * package the platform `<id>` serves says (`platform/build/web-hosts.ts`). The last two are comments, which
 * every edition they are not for and Markdown viewers hide. The Lite build applies this as it loads a
 * document (`scripts/lite-build-plugin.mts`), so the web edition's words and a platform's, which may name a
 * platform, never reach a Lite package.
 */
export function editionWording(source: string, lite: boolean, host: string | null = null): string {
  const hosted = source.replace(/<!-- host ([a-z0-9-]+): ([\s\S]*?) -->/g, (_marker, id: string, words: string) => (!lite && id === host ? words : ''));
  return lite
    ? hosted.replace(/<!-- web -->[\s\S]*?<!-- \/web -->/g, '').replace(/<!-- lite: ([\s\S]*?) -->/g, '$1')
    : hosted.replace(/<!-- lite: [\s\S]*? -->/g, '').replace(/<!-- \/?web -->/g, '');
}
