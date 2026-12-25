// @vitest-environment jsdom
/**
 * Help's picture of the blueprint share window shares a fixed handful of the app's own examples,
 * read from the app's example file, so it shows one image of them whatever the reader's library holds:
 * with the Examples folder renamed, emptied or never given. jsdom paints no canvas, so the images'
 * painter is stood in for by one that only splits the set; the split is the export's own.
 */
import { expect, test, vi } from 'vitest';

vi.mock('../../../io/export/run/blueprint-image', async (original) => {
  const real = await original<typeof import('../../../io/export/run/blueprint-image')>();
  return {
    ...real,
    renderBlueprintImages: vi.fn(async (request: Parameters<typeof real.renderBlueprintImages>[0]) => {
      const parts = request.split?.parts ?? (await real.blueprintImageSplit(request.records, request.options, request.meta, request.template)).parts;
      return {
        images: parts.map((part, index) => ({
          blob: new Blob([new Uint8Array([0])], { type: 'image/png' }), width: 1, height: 1, index,
          records: part.records, carriesCode: true, omitted: part.omitted,
        })),
        missing: [],
      };
    }),
  };
});

import { EXAMPLES_FOLDER } from '../../../io/blueprint';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS } from '../../../io/export/types';
import { translate } from '../../../i18n/context';
import { composeBlueprintShare } from '../../../editor/export/blueprint-image-export';
import { HELP_SHARE_EXAMPLES, shippedExamples } from '../../../editor/editing/blueprint';
import { blueprintEditor, open, scene } from '../../spec/blueprints/_blueprints';

const editor = blueprintEditor();

async function figureShare() {
  const given = await shippedExamples(HELP_SHARE_EXAMPLES);
  return composeBlueprintShare({ which: { given }, options: DEFAULT_BLUEPRINT_IMAGE_OPTIONS, site: 'https://example.test' });
}

test.each([
  ['never given the examples', async () => {}],
  ['with the Examples folder emptied', async () => {
    for (const r of await shippedExamples(HELP_SHARE_EXAMPLES)) await editor.lib().save({ ...r, folder: EXAMPLES_FOLDER });
    await editor.lib().remove(HELP_SHARE_EXAMPLES);
  }],
  ['with the Examples folder renamed', async () => {
    for (const r of await shippedExamples(HELP_SHARE_EXAMPLES)) await editor.lib().save({ ...r, folder: EXAMPLES_FOLDER });
    await editor.lib().renameFolder(EXAMPLES_FOLDER, 'Old ideas');
  }],
])('the figure shares one image of the examples it names, headed as the Examples folder, %s', async (_, library) => {
  open(scene().w);
  await library();
  const set = await figureShare();
  expect(set?.images).toHaveLength(1);
  expect(set!.records.map((r) => r.id)).toEqual([...HELP_SHARE_EXAMPLES]);
  expect(set!.title).toBe(translate('blueprint.examples_folder'));
});
