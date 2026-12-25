/** A picture dropped on the page that holds no map: it goes to the assistant's field while that can take one. */
import { describe, expect, it } from 'vitest';
import { routeImport, type ImportRouting } from '../../../editor/opening/import-flow';
import { translateFor } from '../../../i18n/context';
import { PngStream } from '../../../io/export/large/png-stream';
import { setPictureTaker } from '../../../platform/channels/picture-offer';
import { setToastPresenter } from '../../../platform/channels/toast-bus';

const PAGE_DROP: ImportRouting = { map: 'read', planet: 'hand', video: 'hand', unknown: 'read', plain: 'offer' };
const WINDOW: ImportRouting = { map: 'read', planet: 'card', video: 'card', unknown: 'read' };

/** A plain white PNG: a picture with no share code in it. */
function plainPicture(): File {
  const width = 400, height = 300;
  const png = new PngStream(width, height);
  png.addRows(new Uint8Array(width * height * 4).fill(255), height);
  return new File([png.finish()], 'reference.png', { type: 'image/png' });
}

/** What routing `file` showed as toasts, and the files the field was handed. */
async function dropped(file: File, routing: ImportRouting, taking: boolean): Promise<{ toasts: string[]; taken: File[] }> {
  const toasts: string[] = [];
  const taken: File[] = [];
  const quiet = setToastPresenter((text) => { toasts.push(text); });
  const leave = taking ? setPictureTaker((given) => { taken.push(given); }) : () => {};
  try { await routeImport(file, file.name, routing); } finally { quiet(); leave(); }
  return { toasts, taken };
}

describe('a picture with no map in it, dropped on the page', () => {
  it('[ASST-128] goes to the assistant\'s field while it can take a picture', async () => {
    const file = plainPicture();
    expect(await dropped(file, PAGE_DROP, true)).toEqual({ toasts: [], taken: [file] });
  });

  it('[FILE-23] is said to hold no map where no field takes it, and in the Import window whatever stands', async () => {
    const none = [translateFor('en', 'import.fail_none')];
    expect(await dropped(plainPicture(), PAGE_DROP, false)).toEqual({ toasts: none, taken: [] });
    expect(await dropped(plainPicture(), WINDOW, true)).toEqual({ toasts: none, taken: [] });
  });
});
