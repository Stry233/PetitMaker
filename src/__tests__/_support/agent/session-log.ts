/** The assistant session's log as the session spec tests write and read it. */
import { act } from '@testing-library/react';
import { append } from '../../../agent/core/log';
import { useAgentSession } from '../../../agent/boot';
import { MAP_ATTACHMENTS, type MapBackend } from '../../../io/storage/maps/map-backend';

/** Records an order and its finished job in the open session's log. */
export function logOrder(text: string): void {
  act(() => {
    append(useAgentSession.getState().log, { kind: 'order', text, mapContext: '' });
    append(useAgentSession.getState().log, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
  });
}

/** The orders the assistant log stored with map `id` holds, oldest first. */
export async function storedOrders(backend: MapBackend, id: string): Promise<string[]> {
  const raw = await backend.attachment(id, MAP_ATTACHMENTS.assistantLog);
  return raw === null ? [] : (JSON.parse(raw) as { events: { kind: string; text?: string }[] }).events.flatMap((e) => (e.kind === 'order' ? [e.text!] : []));
}
