// End-to-end PetitGlyph image tests cover composition, PNG encoding, raster import, image
// degradation, annotations, and generation metadata across the codec corpus.
import { describe, it, expect } from 'vitest';
import { buildShareCode, importFromRaster } from '../../../io/share';
import { encodePng, decodePng } from '../../_support/png-raster';
import { canonicalize, canonicalBytes } from '../../../io/save/canonical';
import { corpusCases } from './corpus';
import { chromaSubsample420, jpegLike, downUp } from './glyph/degrade';
import { exportable } from '../../_support/exportable';
import { META, inComposition } from './composed-png';

describe('PetitGlyph end-to-end (buildShareCode → PNG → importFromRaster)', () => {
  it('restores annotations from the visible code band', async () => {
    const { state } = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!;
    state.annotations = {
      items: [
        { kind: 'zone', id: 'z1', cells: [{ x: 2, y: 3 }, { x: 3, y: 3 }], color: '#FF8A7A', tag: 'homes', num: 1, size: 'm' },
        { kind: 'chip', id: 't1', x: 5.5, y: 6, tag: 'plaza', size: 'l', color: '#FFB347' },
        { kind: 'route', id: 'r1', points: [{ x: 1, y: 1 }, { x: 4.5, y: 2 }], color: '#2FBF9B', dashed: true },
      ],
      visible: false,
      locked: true,
    };
    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();
    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result.ok, result.ok ? '' : `${result.error.code}: ${result.error.message}`).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.annotations).toEqual(state.annotations);
  });

  it('restores the title and description from the visible code band', async () => {
    const { state } = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!;
    state.notes = { title: 'River garden 河畔花园', description: 'Three homes by the bend, a mill downstream.' };
    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();
    expect(code!.notesOmitted).toBe(false);
    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result.ok, result.ok ? '' : `${result.error.code}: ${result.error.message}`).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.notes).toEqual(state.notes);
  });

  describe('degraded composition loop for coarse profiles', () => {
    for (const name of ['hand-edit-small', 'generated-64']) {
      it(`${name} survives chromaSubsample420 + jpegLike(q60) + downUp(0.75) on the whole composition`, async () => {
        const { state } = (await corpusCases()).find((c) => c.name === name)!;
        const code = await buildShareCode(exportable(state), null, META, 1600);
        expect(code).not.toBeNull();
        const comp = inComposition(code!);

        let rgba = chromaSubsample420(comp.rgba, comp.width, comp.height);
        rgba = jpegLike(rgba, comp.width, comp.height, 60);
        rgba = downUp(rgba, comp.width, comp.height, 0.75);

        const result = await importFromRaster(rgba, comp.width, comp.height);
        expect(result.ok).toBe(true);
        if (!result.ok || result.kind !== 'map') return;
        expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
      });
    }
  });

  it('the largest map holds well past the rated envelope', async () => {
    // Stress the Reed-Solomon margin beyond the documented q60, 0.75-scale envelope.
    const { state } = (await corpusCases()).find((c) => c.name === 'generated-hexia')!;
    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();
    const comp = inComposition(code!);
    let rgba = chromaSubsample420(comp.rgba, comp.width, comp.height);
    rgba = jpegLike(rgba, comp.width, comp.height, 30);
    rgba = downUp(rgba, comp.width, comp.height, 0.5);
    const result = await importFromRaster(rgba, comp.width, comp.height);
    expect(result.ok, result.ok ? '' : `${result.error.code}: ${result.error.message}`).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('re-exporting an imported map retains its compact generation note', async () => {
    const { state } = (await corpusCases()).find((c) => c.name === 'generated-64')!;
    expect(state.generation).toBeDefined();

    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();
    const comp = inComposition(code!);
    const png = await encodePng({ width: comp.width, height: comp.height, data: comp.rgba });
    const decoded = await decodePng(png);
    const result = await importFromRaster(decoded.data, decoded.width, decoded.height);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.generation).toBeDefined();

    const reCode = await buildShareCode(exportable(result.state), null, META, 1600);
    expect(reCode).not.toBeNull();
    const delta = Math.abs(reCode!.payloadLen - code!.payloadLen) / code!.payloadLen;
    expect(delta).toBeLessThanOrEqual(0.1);
  });
});
