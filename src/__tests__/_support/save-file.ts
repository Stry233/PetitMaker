/** A save's JSON decoded as written, without the landmark clearance a load path adds through
 *  `io/save/open-save.ts:loadParsedSave`; tests pin the codec through it. */
import { decodeSave } from '../../io/save/json-codec';
import { parseSave } from '../../io/save/parse';
import type { GridState, MapTemplate } from '../../core/model/types';
import type { CanonicalSave } from '../../io/save/canonical';
import { recordFootprints } from '../../io/save/admission/footprints';

export function deserialize(json: string, template: MapTemplate): GridState {
  return decodeSave(parseSave(JSON.parse(json), { template }));
}

/** The footprints a file of `c`, a map made in this session, records (`io/save/admission/footprints.ts`). */
export function madeHere(c: CanonicalSave) {
  return recordFootprints(c.objects.map((o) => o.catalogId));
}
