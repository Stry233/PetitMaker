/**
 * A share picture past the pixel limit is first read no larger than its code needs. One whose code was
 * found and could not be read is read once more at the limit; one that carries no code is not.
 */
import { describe, expect, it, vi } from 'vitest';

interface Reading { pixels: Uint8Array; width: number; height: number; scaled?: true; larger?: () => Promise<Reading> }
const read = vi.hoisted(() => ({ first: null as Reading | null }));
// jsdom has no createImageBitmap; the raster reader hands over the readings a test sets.
vi.mock('../../../io/import/raster', () => ({ readRasterImage: async () => read.first! }));
import { inspectImportFile } from '../../../io/import/file';
import { buildShareCode } from '../../../io/share/export';
import type { ShareCodeMeta } from '../../../io/share/codec/payload';
import { createGridState } from '../../../core/model/planet/template';
import { planetFixture } from '../../_support/planet';
import { exportable } from '../../_support/exportable';

const META: ShareCodeMeta = { appVersion: '1.0-test', saveVersion: 3 };
const FILE = (): File => new File(['x'], 'map.png', { type: 'image/png' });

/** A map's code as a picture's pixels. */
async function codePicture(): Promise<Reading & { templateId: string }> {
  const state = createGridState(planetFixture());
  const code = await buildShareCode(exportable(state), null, META, 1600);
  return { pixels: code!.rgba, width: code!.width, height: code!.height, templateId: state.template.id };
}

describe('a share picture first read smaller than the pixel limit allows', () => {
  it('opens from the reading at the limit when its code was found and could not be read', async () => {
    const whole = await codePicture();
    // The code's finders and header stand; a band across its data does not.
    const hurt = new Uint8Array(whole.pixels);
    for (let y = Math.floor(whole.height * 0.5); y < Math.floor(whole.height * 0.9); y++) hurt.fill(128, y * whole.width * 4, (y + 1) * whole.width * 4);
    const larger = vi.fn(async (): Promise<Reading> => ({ pixels: new Uint8Array(whole.pixels), width: whole.width, height: whole.height, scaled: true }));
    read.first = { pixels: hurt, width: whole.width, height: whole.height, scaled: true, larger };
    const inspection = await inspectImportFile(FILE(), 'map.png');
    expect(inspection.status).toBe('ready');
    expect(inspection.status === 'ready' && inspection.preview.state.template.id).toBe(whole.templateId);
  });

  it('is refused on its first reading when it carries no code', async () => {
    const larger = vi.fn(async (): Promise<Reading> => codePicture());
    read.first = { pixels: new Uint8Array(400 * 300 * 4).fill(255), width: 400, height: 300, scaled: true, larger };
    const inspection = await inspectImportFile(FILE(), 'map.png');
    expect(inspection.status).toBe('failed');
    expect(larger).not.toHaveBeenCalled();
  });
});
