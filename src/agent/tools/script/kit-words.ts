/** The kit's own wording of errors: the mark an error the kit raised carries, and the rewording of one the page's engine raised inside it. */

const KIT_SAID = Symbol('worded by the kit');
/** Marks a typed error the kit raises in its own words, so it is told from one the page's engine raised. */
export function said<E extends Error>(err: E): E {
  Object.defineProperty(err, KIT_SAID, { value: true });
  return err;
}
const TYPED = [TypeError, RangeError, ReferenceError, SyntaxError];
/**
 * Puts an error the page's engine raised inside the kit into the kit's words, in place, so the error a script catches and
 * the one its run reports are the same: the engine's sentence is about the kit's own code, which a script never sees.
 * `name` is the kit call it rose in, where one is known.
 */
export function inKitWords(err: unknown, name?: string): unknown {
  if (!TYPED.some((kind) => err instanceof kind) || (err as { [KIT_SAID]?: true })[KIT_SAID]) return err;
  const typed = err as Error;
  typed.name = 'Error';
  typed.message = `${name ? `${name}()` : 'a kit call'}: this call could not work with what it was given; check its arguments against help()`;
  return said(typed);
}
