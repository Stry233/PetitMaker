/** The example blueprints a new library starts with: one blueprint file (`io/blueprint/format.ts`),
 *  built through the editor under the game's rules. Their names in every locale: `names.ts`. */
import EXAMPLE_BLUEPRINTS_FILE from './examples.json?raw';

export { EXAMPLE_BLUEPRINTS_FILE };

/** When the first examples joined (each example's record `savedAt` is when it joined): a library
 *  marked as given the examples before the mark kept a time was given every example that joined by then. */
export const EXAMPLES_FIRST_JOINED = Date.UTC(2026, 10, 6, 12, 0, 0);
