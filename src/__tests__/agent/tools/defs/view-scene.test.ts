import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../../core/commands/event-bus';
import { createDefaultRegistry } from '../../../../rules';
import { type EditorEvents } from '../../../../state/editing/events';
import { createExecutor } from '../../../../state/executor';
import { makeState } from '../../../_support/map-state';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { append, createLog } from '../../../../agent/core/log';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';
import { deriveView } from '../../../../agent/core/view/project-view';
import { serializeLog } from '../../../../agent/session/log-codec';

const PICTURE = 'data:image/png;base64,SCENE';

/** A seat whose model reads no pictures: the scene is wired, the model's snapshots are not. */
function textSeat(): { deps: AgentToolDeps; asked: unknown[] } {
  const state = makeState(24, 24);
  const exec = createExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
  const asked: unknown[] = [];
  const deps: AgentToolDeps = {
    getState: () => state, getExecutor: () => exec, getRegion: () => [],
    scene: (look) => { asked.push(look); return Promise.resolve(PICTURE); },
  };
  return { deps, asked };
}

function lookedLog(): ReturnType<typeof createLog> {
  const log = createLog(() => 1);
  append(log, { kind: 'order', text: 'look around', mapContext: 'map' });
  append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: 'look-1', name: 'view_map', input: {}, argsDone: true }] });
  append(log, { kind: 'toolResult', callId: 'look-1', name: 'view_map', content: 'token overview', isError: false, scene: PICTURE });
  return log;
}

describe('a look at the map on a connection that reads no pictures', () => {
  it('reads the map as text and keeps a picture of the place looked at for the record', async () => {
    const { deps, asked } = textSeat();
    const whole = await executeToolCall({ id: 't1', name: 'view_map', input: {} }, deps);
    expect(whole.isError).toBe(false);
    expect(whole.image).toBeUndefined();
    expect(whole.content).toContain('token overview');
    expect(whole.scene).toEqual({ dataUrl: PICTURE });

    const part = await executeToolCall({ id: 't2', name: 'view_map', input: { x1: 8, y1: 2, x2: 2, y2: 6, layer: 'plan' } }, deps);
    expect(part.image).toBeUndefined();
    expect(part.scene).toEqual({ dataUrl: PICTURE });
    expect(asked).toEqual([{ layer: 'map' }, { rect: { x1: 2, y1: 2, x2: 8, y2: 6 }, layer: 'plan' }]);
  });

  it('keeps no picture of a look whose arguments were refused', async () => {
    const { deps, asked } = textSeat();
    const refused = await executeToolCall({ id: 't1', name: 'view_map', input: { x1: 2 } }, deps);
    expect(refused.isError).toBe(true);
    expect(refused.scene).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('shows the picture on the look in the job record and never sends it to the provider', () => {
    const log = lookedLog();
    expect(deriveView(log).current?.ops[0]).toMatchObject({ name: 'view_map', image: PICTURE });
    const sent = JSON.stringify(deriveMessages(log, { budgetTokens: 1_000_000 }));
    expect(sent).toContain('token overview');
    expect(sent).not.toContain(PICTURE);
  });

  it('leaves the picture out of the stored log', () => {
    expect(serializeLog(lookedLog())).not.toContain(PICTURE);
  });
});
