import { describe, expect, it } from 'vitest';
import { createLog, eventsOf } from '../../../../agent/core/log';
import { submitComposer } from '../../../../agent/core/loop/composer-routing';
import { projectRequest } from '../../../../agent/core/loop/project-messages';
import { deserializeLog, serializeLog } from '../../../../agent/session/log-codec';
import { deriveView } from '../../../../agent/core/view/project-view';

const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
const THUMB = 'data:image/jpeg;base64,/9j/thumb=';
const BUDGET = { budgetTokens: 1_000_000 };

describe('pictures attached to an order', () => {
  it('reach the model with the order\'s words', () => {
    const log = createLog(() => 1);
    submitComposer(log, 'idle', 'build what this sketch shows', { mapContext: 'map', images: [PICTURE] });
    const [first] = projectRequest(log, BUDGET).messages;
    expect(first).toMatchObject({ role: 'user', images: [PICTURE] });
  });

  it('count toward the request\'s size', () => {
    const plain = createLog(() => 1);
    submitComposer(plain, 'idle', 'build', { mapContext: 'map' });
    const pictured = createLog(() => 1);
    submitComposer(pictured, 'idle', 'build', { mapContext: 'map', images: [PICTURE, PICTURE] });
    expect(projectRequest(pictured, BUDGET).total - projectRequest(plain, BUDGET).total).toBeGreaterThanOrEqual(3000);
  });

  it('go only with a new order, never with a note to a running job', () => {
    const log = createLog(() => 1);
    submitComposer(log, 'thinking', 'and add a bench', { images: [PICTURE] });
    expect(JSON.stringify(eventsOf(log))).not.toContain(PICTURE);
  });

  it('are left out of the stored record, which keeps their thumbnails for the history', () => {
    const log = createLog(() => 1);
    submitComposer(log, 'idle', 'build', { mapContext: 'map', images: [PICTURE], thumbs: [THUMB] });
    const stored = serializeLog(log);
    expect(stored).not.toContain(PICTURE);
    const restored = deserializeLog(stored)!;
    expect(eventsOf(restored)[0]).toMatchObject({ kind: 'order', text: 'build', thumbs: [THUMB] });
    expect(deriveView(restored).current?.pictures ?? deriveView(restored).jobs[0]?.pictures).toEqual([THUMB]);
  });
});
