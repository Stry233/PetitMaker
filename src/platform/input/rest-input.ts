/** Ends what the page's input holds now, as losing the window's focus ends it: every held press, key
 *  and drag of the page already answers the window's `blur` (a press on the map ends as a release,
 *  a held key comes up), so that event is what is sent. */
export function restPageInput(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('blur'));
}
