/** Random editing sessions mixing every gesture with undo and redo, drawn by fast-check from a fixed
 *  seed (`_sequences.ts`): a failure prints the shrunk step list. */
import { describe } from 'vitest';
import { MAP_LIST } from '../../../config/maps';
import { sessionProperties } from './_sequences';

describe('random editing sessions', () => {
  sessionProperties({ count: 20, length: 25, templates: MAP_LIST.map((m) => m.id) });
});
