/** What a sparse band's writer and reader both derive and never send, as `fixtures/glyph/sparse-wire.json`
 *  pins it: the one derivation the pin's writer and its test share. */
import { sparseMask } from '../../io/share/glyph/encode';
import { ldpcCode } from '../../io/share/glyph/ldpc';
import { isPilot, pilotTone, planFor, sparseOrder, SPARSE_PROFILES } from '../../io/share/glyph/profiles';
import { bytesToHex, sha256 } from '../../platform/device/sha256';

const digest = async (values: ArrayLike<number>): Promise<string> => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  for (let i = 0; i < values.length; i++) view.setInt32(i * 4, values[i]!, true);
  return bytesToHex(await sha256(new Uint8Array(view.buffer)));
};

/** The band's rows and counts and the digests of everything derived for `length` bytes at the
 *  sparse profile `id`: the code's graph, the order its symbols take the modules in, the mask and
 *  the pilots' places and tones. */
export async function sparseWireOf(id: number, length: number): Promise<Record<string, string | number>> {
  const profile = SPARSE_PROFILES.find((item) => item.id === id);
  const plan = profile && planFor(length, profile);
  if (!profile || !plan) throw new Error(`no sparse band of ${length} bytes at profile ${id}`);
  const code = ldpcCode(length * 8, plan.checks!);
  const pilots: number[] = [];
  for (let row = 0; row < plan.dataRows; row++) {
    for (let col = 0; col < profile.dataCols; col++) if (isPilot(col, row)) pilots.push(row * profile.dataCols + col, pilotTone(col, row));
  }
  return {
    gridRows: plan.gridRows, checks: plan.checks!, symbols: plan.symbolCount,
    graph: await digest([...code.rowStart, ...code.cols]), order: await digest(sparseOrder(plan)),
    mask: await digest(sparseMask(plan.symbolCount * 2)), pilots: await digest(pilots),
  };
}
