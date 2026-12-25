/**
 * How large a map file the writer hands out and the import reads: one size for both, whatever the
 * file carries, so every file the writer hands out opens.
 */
import { describe, expect, it } from 'vitest';
import { carrying, writeSaveFile } from '../../../io/save/sections';
import { inspectImportFile } from '../../../io/import/file';
import { MAX_IMPORT_BYTES } from '../../../io/save/admission/limits';
import { exportable } from '../../_support/exportable';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';

const bytes = (text: string): number => new Blob([text]).size;

describe('the size of a map file', () => {
  const state = exportable(createGridState(getMapTemplate('hexia')));
  const write = (description: string) => writeSaveFile(state, { carry: carrying('notes'), notes: { title: 't', description }, pretty: false });

  it('[FILE-13] writes a file of exactly the import limit, which the import opens, and none a byte larger', async () => {
    const base = write('');
    if (!('text' in base)) throw new Error('a small map was refused');
    const atLimit = write('x'.repeat(MAX_IMPORT_BYTES - bytes(base.text)));
    if (!('text' in atLimit)) throw new Error('a file at the limit was refused');
    expect(bytes(atLimit.text)).toBe(MAX_IMPORT_BYTES);
    expect((await inspectImportFile(new File([atLimit.text], 'map.json', { type: 'application/json' }), 'map.json')).status).toBe('ready');
    expect(write('x'.repeat(MAX_IMPORT_BYTES - bytes(base.text) + 1))).toEqual({ refused: 'too-large' });
  });
});
