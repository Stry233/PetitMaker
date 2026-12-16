/** Share images: the PetitGlyph code a Share Image carries, and the map Import rebuilds from it. */
import { readFileSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { decodePng, importFromBytes } from '../../_support/png-raster';
import { readGlyph } from '../../../io/share/glyph/decode';
import { importFromPayload } from '../../../io/share';
import { bytesToHex, sha256 } from '../../../platform/device/sha256';
import PAYLOADS from '../../fixtures/glyph/payloads.json';
import { computeComposition } from '../../../io/export/layout/compose';
import { createGridState } from '../../../core/model/planet/template';
import { placeObjectCommand } from '../../../core/model/command-build';
import { candidateObject } from '../../../tools/objects';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { createExecutor } from '../../../state/executor';
import { createDefaultRegistry } from '../../../rules';
import { translateFor } from '../../../i18n/context';
import type { ExportOptions } from '../../../io/export/types';
import { planetFixture } from '../../_support/planet';
import { TerrainType, rect, world } from '../_world';
import { builtMap, importCode, importToasts, seen, shareCode } from './_files';

/** A Standard-size export of the README island resized to 1080 pixels tall and saved twice as a lossy
 *  JPEG (`fixtures/glyph/README.md`), frozen with the object set and planet template of its day; its
 *  code's length and SHA-256 are pinned in `fixtures/glyph/payloads.json`. */
const RECOMPRESSED = 'src/__tests__/fixtures/glyph/social-1080-double-jpeg.png';

const reads = new Map<string, ReturnType<typeof importFromBytes>>();

/** Import reading the image at `path`, read once per file. */
async function imported(path: string) {
  if (!reads.has(path)) reads.set(path, importFromBytes(readFileSync(path)));
  const result = await reads.get(path)!;
  if (!result.ok) throw new Error(`refused: ${result.error.code}`);
  if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
  return result;
}

describe('share images', () => {
  spec('FILE-08', 'carry the map as it stands and none of the steps that led to it', async () => {
    const stepped = world();
    const at = stepped.openGround(8, 4);
    stepped.stroke(rect(at, 3, 3), TerrainType.Mountain, 1);
    stepped.stroke(rect({ x: at.x + 4, y: at.y }, 3, 3), TerrainType.Mountain, 1);
    stepped.undo();
    stepped.stroke(rect(at, 2, 2), TerrainType.Mountain, 2);

    const direct = world();
    direct.stroke(rect(at, 3, 3), TerrainType.Mountain, 1);
    direct.stroke(rect(at, 2, 2), TerrainType.Mountain, 2);
    expect(seen(direct.state)).toBe(seen(stepped.state));

    const code = await shareCode(stepped.state);
    expect(Buffer.from(code.rgba).equals(Buffer.from((await shareCode(direct.state)).rgba))).toBe(true);
    const result = await importCode(code);
    if (!result.ok) throw new Error(result.error.code);
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(seen(result.state)).toBe(seen(stepped.state));
  });

  spec('FILE-21', 'rebuild the exact map with hidden notes, title, description and custom planet, and a Plain Image carries no code', async () => {
    const w = builtMap();
    w.state.annotations!.visible = false;
    w.state.notes = { title: 'Orchard', description: 'Two apple trees by the hill' };
    const result = await importCode(await shareCode(w.state));
    if (!result.ok) throw new Error(result.error.code);
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(seen(result.state)).toBe(seen(w.state));
    expect(result.state.annotations).toEqual(w.state.annotations);
    expect(result.state.notes).toEqual(w.state.notes);

    const planet = planetFixture();
    const custom = createGridState(planet);
    const tree = candidateObject(getCatalogItem('tree-apple')!, { x: 38, y: 26 }, 0, custom, { id: 'tree' });
    expect(createExecutor(custom, createDefaultRegistry()).execute(placeObjectCommand(tree)).success).toBe(true);
    const onPlanet = await importCode(await shareCode(custom));
    if (!onPlanet.ok) throw new Error(onPlanet.error.code);
    if (onPlanet.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(onPlanet.state.template.id).toBe(planet.id);
    expect(onPlanet.state.template.zones).toEqual(planet.zones);
    expect(seen(onPlanet.state)).toBe(seen(custom));

    const options: ExportOptions = {
      title: '', description: '', preset: 'plain', showBadge: false, layerPreview: false, card3d: false, grid: false,
      annotations: true, footer: false, footerTemplate: '', resolution: 'standard',
    };
    expect(computeComposition(options, 1.2, [], { layerCount: 1 }).codeBand).toBeUndefined();
    expect(computeComposition({ ...options, preset: 'share' }, 1.2, [], { layerCount: 1 }).codeBand).toBeDefined();
  });

  spec('FILE-22', 'import exactly after resizing and two rounds of lossy recompression', async () => {
    const recompressed = await imported(RECOMPRESSED);
    const image = await decodePng(new Uint8Array(readFileSync(RECOMPRESSED)));
    const code = readGlyph(image.data, image.width, image.height).payload!;
    expect(bytesToHex(await sha256(code))).toBe(PAYLOADS['social-1080-double-jpeg'].sha256);
    // The code as made, read with no picture in between.
    const made = await importFromPayload(code);
    if (!made.ok) throw new Error(made.error.code);
    if (made.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(seen(recompressed.state)).toBe(seen(made.state));
    expect(recompressed.state.annotations).toEqual(made.state.annotations);
    expect(recompressed.state.notes?.title).toBe(made.state.notes?.title);
    expect(recompressed.state.objects.size).toBeGreaterThan(1000);
  });

  spec('FILE-38', 'import exactly with a solid block about 6% of the code wide and 40% of its height painted over it', async () => {
    const w = builtMap();
    const code = await shareCode(w.state);
    const covered = new Uint8Array(code.rgba);
    const bw = Math.round(code.width * 0.06);
    const bh = Math.round(code.height * 0.4);
    const x0 = Math.round((code.width - bw) / 2);
    const y0 = Math.round((code.height - bh) / 2);
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) covered.set([40, 40, 40, 255], (y * code.width + x) * 4);
    const result = await importCode({ rgba: covered, width: code.width, height: code.height });
    if (!result.ok) throw new Error(result.error.code);
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(seen(result.state)).toBe(seen(w.state));
  });

  spec('FILE-25', 'import a code made against another object set and planet template, warning that the result may differ', async () => {
    const result = await imported(RECOMPRESSED);
    expect(result.warnings).toEqual([{ kind: 'template-drift' }, { kind: 'catalog-drift' }]);
    const shown = importToasts({ status: 'imported', source: 'raster', warnings: result.warnings }).map((t) => t.text);
    expect(shown).toEqual([
      translateFor('en', 'import.success'), translateFor('en', 'import.warn_template'), translateFor('en', 'import.warn_catalog'),
    ]);
  });
});
