// @vitest-environment jsdom
/**
 * The panel's surface for an agent outside the app: the two ways in, the pairing step against a
 * scripted connection, the connection standing, and a job that agent works.
 */
import { describe, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { askGate } from '../../../agent/core/loop/input/gates';
import { append, createLog } from '../../../agent/core/log';
import { deriveView } from '../../../agent/core/view/project-view';
import {
  callerQuiet, emptyView, initialZone, keyGone, reduceZone, timeWorked, type LinkState, type PanelView, type ZoneFacts,
} from '../../../agent/panel';
import { HOST_SETUP, PROGRAM_PACKAGE, groupPairingCode, pairingCode, readPairingCode } from '../../../agent/exec/live-wire';
import { translateFor } from '../../../i18n/context';
import type { TextKey } from '../../../i18n/keys';
import { PanelShell } from '../../../ui/agent/PanelShell';
import { CALLER_WAIT_OFFER_MS } from '../../../ui/agent/derive/request';
import type { PanelOutsideProps } from '../../../ui/agent/panel-shell-props';
import { panelProps, renderWithI18n, type FlatPanelProps } from '../../_support/agent-panel';
import { spec } from '../../_support/spec';

const label = (key: TextKey, params?: Record<string, string | number>): string => translateFor('en', key, params);
const buttons = (key: TextKey): HTMLElement[] => screen.queryAllByRole('button', { name: label(key) });
const button = (key: TextKey): HTMLElement => screen.getByRole('button', { name: label(key) });

const CODE = pairingCode(47_001, 'ABCDEFGHJKMN');
const AGENT = 'Test Host';
const OFF: LinkState = { phase: 'off' };
const CONNECTED: LinkState = { phase: 'connected', agent: AGENT };

/** The connection as the panel is handed it, standing in `link`, with its verbs recorded. */
function scripted(link: LinkState) {
  const verbs = { onPair: vi.fn(), onBegin: vi.fn(), onEnd: vi.fn() };
  const outside: PanelOutsideProps = {
    link, setup: HOST_SETUP, grouped: groupPairingCode, whole: (typed) => readPairingCode(typed) !== undefined, ...verbs,
  };
  return { outside, ...verbs };
}

/** The panel over `view`; with `outside` the edition has the live connection. */
function panel(view: PanelView, over: Partial<FlatPanelProps> = {}, outside?: PanelOutsideProps) {
  const props = panelProps({ view, connected: false, now: 0, onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, ...over });
  return <PanelShell {...props} {...(outside ? { outside } : {})} />;
}

/** A job an outside agent works: one step returned, `agoMs` before `now`. */
function outsideJob(now = 100_000, agoMs = 0) {
  let at = now - agoMs;
  const log = createLog(() => at);
  append(log, { kind: 'order', text: 'An agent outside the app worked on this map.', mapContext: '', outside: AGENT });
  append(log, { kind: 'checkpoint', undoIndex: 0, label: 'job' });
  append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: 'outside-1', name: 'view_map', input: {}, argsDone: true }] });
  append(log, { kind: 'toolResult', callId: 'outside-1', name: 'view_map', content: 'read', isError: false, write: false });
  return { log, later: (ms: number) => { at += ms; } };
}

describe('the ways in to an outside agent', () => {
  spec('ASST-116', 'offers the pairing step as the third action of the cell that asks for a provider', () => {
    const link = scripted(OFF);
    renderWithI18n(panel(emptyView(), {}, link.outside));
    expect(buttons('agent.connect_use_key')).toHaveLength(1);
    fireEvent.click(button('agent.connect_outside'));
    expect(link.onPair).toHaveBeenCalledTimes(1);
  });

  spec('ASST-116', 'ends the provider list on the item, in key entry and in the settings', () => {
    const entry = scripted(OFF);
    const first = renderWithI18n(panel(emptyView(), { initialZone: { kind: 'setup', entry: 'key', focusKey: false } }, entry.outside));
    fireEvent.click(screen.getByTestId('setup-prov-row'));
    const items = screen.getAllByRole('menuitemradio');
    expect(items[items.length - 1]!.textContent).toContain(label('agent.outside_name'));
    fireEvent.click(items[items.length - 1]!);
    expect(entry.onPair).toHaveBeenCalledTimes(1);
    first.unmount();

    const settings = scripted(OFF);
    renderWithI18n(panel(emptyView(), { connected: true, initialZone: { kind: 'manage' } }, settings.outside));
    fireEvent.click(screen.getByTestId('manage-prov-row'));
    const rows = screen.getAllByRole('menuitemradio');
    fireEvent.click(rows[rows.length - 1]!);
    expect(settings.onPair).toHaveBeenCalledTimes(1);
  });

  spec('ASST-116', 'shows none of it in an edition without the live connection', () => {
    const cell = renderWithI18n(panel(emptyView()));
    expect(buttons('agent.connect_outside')).toHaveLength(0);
    cell.unmount();
    renderWithI18n(panel(emptyView(), { initialZone: { kind: 'setup', entry: 'key', focusKey: false } }));
    fireEvent.click(screen.getByTestId('setup-prov-row'));
    expect(screen.getAllByRole('menuitemradio').some((item) => item.textContent?.includes(label('agent.outside_name')))).toBe(false);
  });
});

describe('the pairing step', () => {
  const field = (): HTMLInputElement => screen.getByRole('textbox', { name: label('agent.setup_pair_code') });

  spec('ASST-117', 'writes the code in groups, and lets Connect begin only with a whole code', () => {
    const link = scripted({ phase: 'waiting' });
    renderWithI18n(panel(emptyView(), {}, link.outside));
    const connect = button('agent.setup_pair_connect');
    fireEvent.change(field(), { target: { value: CODE.replace(/-/g, '').toLowerCase().slice(0, 9) } });
    fireEvent.click(connect);
    expect(link.onBegin).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: CODE.replace(/-/g, '').toLowerCase() } });
    expect(field().value).toBe(CODE);
    fireEvent.click(connect);
    expect(link.onBegin).toHaveBeenCalledWith(CODE);
  });

  spec('ASST-117', 'keeps the typed code through a failure and says which failure it was', () => {
    const waiting = scripted({ phase: 'waiting' });
    const ui = renderWithI18n(panel(emptyView(), {}, waiting.outside));
    fireEvent.change(field(), { target: { value: CODE } });
    const notes: Record<Extract<LinkState, { phase: 'failed' }>['why'], TextKey> = {
      absent: 'agent.setup_pair_absent', 'wrong-code': 'agent.setup_pair_wrong', blocked: 'agent.setup_pair_blocked', mismatch: 'agent.setup_pair_mismatch',
    };
    for (const [why, note] of Object.entries(notes) as [keyof typeof notes, TextKey][]) {
      ui.rerender(panel(emptyView(), {}, scripted({ phase: 'failed', why }).outside));
      expect(screen.getByTestId('pair-note').textContent).toContain(label(note));
      expect(field().value).toBe(CODE);
    }
  });

  spec('ASST-121', 'stands with the code a link handed over in its field, and begins only at the press', () => {
    const link = scripted({ phase: 'waiting', offered: CODE });
    const ui = renderWithI18n(panel(emptyView(), {}, link.outside));
    expect(field().value).toBe(CODE);
    expect(link.onBegin).not.toHaveBeenCalled();

    const other = pairingCode(47_002, 'NMKJHGFEDCBA');
    ui.rerender(panel(emptyView(), {}, scripted({ phase: 'waiting', offered: other }).outside));
    expect(field().value, 'a later link takes the field').toBe(other);
    fireEvent.change(field(), { target: { value: CODE } });
    fireEvent.click(button('agent.setup_pair_connect'));
    expect(link.onBegin).not.toHaveBeenCalledWith(other);
  });

  spec('ASST-122', 'copies a prompt for the user\'s agent that holds the configuration, the command and the tool to call, and draws no field for it', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    try {
      renderWithI18n(panel(emptyView(), {}, scripted({ phase: 'waiting' }).outside));
      expect(screen.getAllByRole('textbox'), 'the code field is the step\'s one field').toEqual([field()]);
      const row = screen.getByRole('group', { name: label('agent.setup_pair_prompt_name') });
      fireEvent.click(within(row).getByRole('button', { name: label('agent.setup_pair_copy') }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const prompt = writeText.mock.calls[0]![0];
      expect(prompt).toBe(label('agent.setup_pair_prompt', HOST_SETUP));
      for (const fact of [HOST_SETUP.server, HOST_SETUP.config, HOST_SETUP.command, HOST_SETUP.tool]) expect(prompt).toContain(fact);
      expect(prompt, 'one paragraph, with every token filled').not.toMatch(/\n|\{[a-z]+\}/);
      expect(JSON.parse(HOST_SETUP.config)).toEqual({ mcpServers: { [HOST_SETUP.server]: { command: 'npx', args: ['-y', `${PROGRAM_PACKAGE}@latest`] } } });
      expect(HOST_SETUP.command).toBe(`npx -y ${PROGRAM_PACKAGE}@latest`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  spec('ASST-117', 'leaves by Back with no connection begun', () => {
    const link = scripted({ phase: 'waiting' });
    renderWithI18n(panel(emptyView(), {}, link.outside));
    fireEvent.click(button('agent.setup_back'));
    expect(link.onEnd).toHaveBeenCalledTimes(1);
    expect(link.onBegin).not.toHaveBeenCalled();
  });
});

describe('an outside agent connected', () => {
  spec('ASST-118', 'names the agent in a row in the field\'s place and ends the connection from it', async () => {
    const waiting = scripted({ phase: 'waiting' });
    const ui = renderWithI18n(panel(emptyView(), {}, waiting.outside));
    const link = scripted(CONNECTED);
    ui.rerender(panel(emptyView(), {}, link.outside));
    // The pairing step leaves as the session's view arrives.
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(screen.getByTestId('outside-agent').textContent).toBe(label('agent.dc_quoted', { text: AGENT }));
    expect(buttons('agent.connect_outside')).toHaveLength(0);
    fireEvent.click(button('agent.setup_manage_disconnect'));
    expect(link.onEnd).toHaveBeenCalledTimes(1);
  });

  spec('ASST-118', 'asks before ending the connection under a running job', async () => {
    const link = scripted(CONNECTED);
    const { log } = outsideJob();
    renderWithI18n(panel(deriveView(log), { running: true, now: 100_000 }, link.outside));
    fireEvent.click(button('agent.setup_manage_disconnect'));
    expect(link.onEnd).not.toHaveBeenCalled();
    const card = await screen.findByTestId('outside-end-ask');
    expect(card.textContent).toContain(label('agent.setup_manage_disconnect_pause_q'));
    fireEvent.click(screen.getByTestId('outside-end-confirm'));
    expect(link.onEnd).toHaveBeenCalledTimes(1);
  });

  spec('ASST-118', 'leaves the screen a connection was made from, and is back on what stood before once it ends', () => {
    const none: ZoneFacts = { connected: false, ready: false, open: true, jobInFlight: false, visit: 0 };
    const paired = (from: ZoneFacts) => ({ type: 'facts', facts: { ...from, outside: true } } as const);
    // Made from key entry with no provider: the session, and the settings open there though no provider is connected.
    const fromEntry = reduceZone(initialZone(none, { kind: 'setup', entry: 'key', focusKey: false }), paired(none));
    expect(fromEntry.zone.kind).toBe('session');
    const settings = reduceZone(fromEntry, { type: 'manage' });
    expect(settings.zone.kind).toBe('manage');
    // Ended: with no provider the settings have nothing to show.
    expect(reduceZone(settings, { type: 'facts', facts: none }).zone.kind).toBe('session');
    // Made from the settings of a connected provider: the session, and that provider's settings open as before once it ends.
    const keyed: ZoneFacts = { ...none, connected: true, ready: true };
    const fromSettings = reduceZone(initialZone(keyed, { kind: 'manage' }), paired(keyed));
    expect(fromSettings.zone.kind).toBe('session');
    expect(reduceZone(reduceZone(fromSettings, { type: 'facts', facts: keyed }), { type: 'manage' }).zone.kind).toBe('manage');
  });

  spec('ASST-118', 'shows the settings with oversight and without a model', () => {
    const link = scripted(CONNECTED);
    renderWithI18n(panel(emptyView(), { initialZone: { kind: 'manage' } }, link.outside));
    expect(screen.getByTestId('manage-screen')).toBeTruthy();
    expect(screen.getByText(label('agent.setup_oversight'))).toBeTruthy();
    expect(screen.queryByTestId('manage-model-label')).toBeNull();
    expect((button('agent.setup_done') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('a job by an outside agent', () => {
  spec('ASST-119', 'is shown as that agent\'s job, with no key asked for, where no provider is connected', () => {
    const { log } = outsideJob();
    const view = deriveView(log);
    renderWithI18n(panel(view, { running: true, now: 100_000 }, scripted(CONNECTED).outside));
    expect(screen.getByTestId('stage-order').textContent).toBe(label('agent.outside_order', { name: label('agent.dc_quoted', { text: AGENT }) }));
    expect(screen.queryByTestId('connect-cell')).toBeNull();
    expect(keyGone(view, false, undefined), 'such a job runs on no key').toBe(false);
    expect(view.turn, 'its steps are counted without turns').toBeUndefined();
  });

  spec('ASST-119', 'offers approval and refusal only at a question about its edit', () => {
    const { log } = outsideJob();
    append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: 'outside-2', name: 'clear_area', input: {}, argsDone: true }] });
    const gate = askGate(log, { scope: 'tool', summary: 'Clear the east shore', callId: 'outside-2', offersRest: true });
    const onGateAnswer = vi.fn();
    renderWithI18n(panel(deriveView(log), { running: true, now: 100_000, onGateAnswer }, scripted(CONNECTED).outside));
    const cell = within(screen.getByTestId('request-question'));
    expect(cell.getAllByRole('button').map((one) => one.textContent)).toEqual([label('agent.gate_approve'), label('agent.gate_skip')]);
    expect(cell.getByText(label('agent.gate_refuse_note_outside'))).toBeTruthy();
    fireEvent.click(cell.getByRole('button', { name: label('agent.gate_skip') }));
    expect(onGateAnswer).toHaveBeenCalledWith(gate, 'skip');
  });

  spec('ASST-119', 'says it waits for the agent\'s next call, and then offers to end the job', async () => {
    const { log } = outsideJob(100_000, 0);
    const onStop = vi.fn();
    const at = (now: number) => panel(deriveView(log), { running: true, now, onStop }, scripted(CONNECTED).outside);
    const ui = renderWithI18n(at(100_000));
    expect(callerQuiet(deriveView(log), 100_000)).toBe(0);
    expect(screen.getByTestId('status-word').textContent).toBe(label('agent.status_outside_wait'));
    expect(screen.queryByTestId('request-caller-wait')).toBeNull();

    ui.rerender(at(100_000 + CALLER_WAIT_OFFER_MS));
    const cell = within(await screen.findByTestId('request-caller-wait'));
    fireEvent.click(cell.getByRole('button', { name: label('agent.request_end_job') }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  spec('ASST-119', 'counts the time it worked to its last step, without the quiet it ended on', () => {
    const { log, later } = outsideJob(100_000, 0);
    const before = timeWorked(deriveView(log).current!, 100_000);
    later(120_000);
    append(log, { kind: 'assistant', stop: 'stop', parts: [] });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    const job = deriveView(log).jobs.at(-1)!;
    expect(job.outcome).toBe('done');
    expect(timeWorked(job, 400_000)).toBe(before);
  });

  spec('ASST-119', 'offers the take-back of an ended job', async () => {
    const { log } = outsideJob();
    append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: 'outside-2', name: 'place_object', input: {}, argsDone: true }] });
    append(log, { kind: 'toolResult', callId: 'outside-2', name: 'place_object', content: 'placed', isError: false, write: true, detail: { objects: 1 } });
    append(log, { kind: 'jobEnd', outcome: 'done', undoIndex: 1 });
    const onRewindAll = vi.fn();
    renderWithI18n(panel(deriveView(log), { now: 100_000, undoDepth: 1, onRewindAll }, scripted(CONNECTED).outside));
    await waitFor(() => expect(screen.getByTestId('request-job')).toBeTruthy());
    expect(within(screen.getByTestId('request-job')).getAllByRole('button')).toHaveLength(1);
  });
});
