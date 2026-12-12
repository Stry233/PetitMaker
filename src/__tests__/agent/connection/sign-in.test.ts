// @vitest-environment jsdom
/**
 * The page's one sign-in: a round's key is filed as a pasted and checked key is, and what the panel
 * shows next follows from the connection alone, however the key came and went before.
 */
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draws, reader, runs } from '../../_support/property';
import { __setSignInRound, signIn, type SignInOutcome } from '../../../agent/connection/sign-in-round';
import { initialZone, reduceZone, repairSteps, sendZoneEvent, type ZoneEvent, type ZoneFacts, type ZoneState } from '../../../agent/panel/zone';
import { createKeyReading } from '../../../agent/connection/key-reading';
import { connectionReady, connectionStamp, isConnected, runnerSettings, useAgentConnection } from '../../../agent/connection/connection-store';
import { PROVIDER_IDS, type ProviderId } from '../../../agent/providers/defaults';
import { repairStanding } from '../../../agent/core/view/repair-policy';

const noModels = () => Object.fromEntries(PROVIDER_IDS.map((id) => [id, ''])) as Record<ProviderId, string>;

beforeEach(async () => {
  localStorage.clear();
  for (const id of PROVIDER_IDS) useAgentConnection.getState().forgetKey(id);
  useAgentConnection.setState({ provider: 'claude', providerPinned: false, customBaseUrl: '', model: noModels() });
  await useAgentConnection.getState().hydrate();
});
afterEach(() => { __setSignInRound(null); });

/** Rounds the test ends by hand, in the order they were started. */
function rounds() {
  const ends: ((outcome: SignInOutcome) => void)[] = [];
  const signals: AbortSignal[] = [];
  const run = vi.fn((_id: ProviderId, signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<SignInOutcome>((resolve) => { ends.push(resolve); });
  });
  __setSignInRound(run);
  return { run, signals, end: (outcome: SignInOutcome, at = ends.length - 1) => ends[at]!(outcome) };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const connection = () => useAgentConnection.getState();
const key = () => runnerSettings(connection()).apiKey;
/** The zone's facts as the panel reads them off the connection. */
const facts = (): ZoneFacts => ({ connected: isConnected(connection()), ready: connectionReady(connection()), open: true, jobInFlight: false, visit: 1 });
/** Signs in with `id` and has the provider return `returned`. */
async function signInWith(id: ProviderId, returned: string, hand: ReturnType<typeof rounds>): Promise<void> {
  signIn.start(id);
  hand.end({ key: returned });
  await settled();
}

describe('a sign-in round', () => {
  it('starts inside the press, then files the returned key under its provider with no pin left behind', async () => {
    const hand = rounds();
    signIn.start('openrouter');
    expect(hand.run).toHaveBeenCalledTimes(1);
    expect(signIn.get()).toEqual({ provider: 'openrouter', standing: 'waiting' });
    hand.end({ key: 'sk-or-v1-returned-key' });
    await settled();
    expect(signIn.get()).toBeNull();
    expect(connection()).toMatchObject({ provider: 'openrouter', providerPinned: false });
    expect(key()).toBe('sk-or-v1-returned-key');
  });

  it('says how it ended without a key, and nothing of one cancelled or left to lapse', async () => {
    for (const [failed, standing] of [['blocked', 'blocked'], ['denied', 'denied'], ['failed', 'failed'], ['timeout', null], ['cancelled', null]] as const) {
      const hand = rounds();
      signIn.start('modelscope');
      hand.end({ failed });
      await settled();
      expect(signIn.get()).toEqual(standing === null ? null : { provider: 'modelscope', standing });
      expect(isConnected(connection())).toBe(false);
    }
  });

  it('keeps an ending standing until a surface acknowledges it, and a round under way through one', async () => {
    const hand = rounds();
    signIn.start('openrouter');
    hand.end({ failed: 'denied' });
    await settled();
    expect(signIn.get()).toEqual({ provider: 'openrouter', standing: 'denied' });
    signIn.acknowledge();
    expect(signIn.get()).toBeNull();

    signIn.start('openrouter');
    signIn.acknowledge();
    expect(signIn.get()).toEqual({ provider: 'openrouter', standing: 'waiting' });
    expect(hand.signals[1]!.aborted).toBe(false);
  });

  it('counts opening setup by hand as the answer to an ending, and lets a round under way finish', async () => {
    const hand = rounds();
    const sent: ZoneEvent[] = [];
    signIn.start('modelscope');
    hand.end({ failed: 'blocked' });
    await settled();
    sendZoneEvent((event) => { sent.push(event); }, { type: 'setup', entry: 'key' });
    expect(signIn.get()).toBeNull();
    expect(sent).toEqual([{ type: 'setup', entry: 'key' }]);

    signIn.start('modelscope');
    sendZoneEvent(() => {}, { type: 'setup', entry: 'chooser' });
    expect(signIn.get()?.standing).toBe('waiting');
    sendZoneEvent(() => {}, { type: 'manage' });
    expect(signIn.get()?.standing).toBe('waiting');
  });

  it('is aborted by a cancel, and its late answer connects nothing', async () => {
    const hand = rounds();
    signIn.start('openrouter');
    signIn.cancel();
    expect(hand.signals[0]!.aborted).toBe(true);
    expect(signIn.get()).toBeNull();
    hand.end({ key: 'sk-or-v1-late' });
    await settled();
    expect(key()).toBe('');
  });

  it('gives way to a newer round, whose key alone lands', async () => {
    const hand = rounds();
    signIn.start('openrouter');
    signIn.start('openrouter');
    expect(hand.signals[0]!.aborted).toBe(true);
    hand.end({ key: 'sk-or-v1-first' }, 0);
    await settled();
    expect(key()).toBe('');
    expect(signIn.get()).toEqual({ provider: 'openrouter', standing: 'waiting' });
    hand.end({ key: 'sk-or-v1-second' }, 1);
    await settled();
    expect(key()).toBe('sk-or-v1-second');
  });
});

describe('what the panel shows after a sign-in', () => {
  it('opens setup for a model the first time, where the provider has none chosen', async () => {
    const hand = rounds();
    let zone = initialZone(facts());
    expect(zone.zone).toEqual({ kind: 'session' });
    await signInWith('openrouter', 'sk-or-v1-first', hand);
    zone = reduceZone(zone, { type: 'facts', facts: facts() });
    expect(facts()).toMatchObject({ connected: true, ready: false });
    expect(zone.zone.kind).toBe('setup');
  });

  it('stays on the session when the key was forgotten and the user signs in again, since the model is still chosen', async () => {
    const hand = rounds();
    await signInWith('openrouter', 'sk-or-v1-first', hand);
    connection().setModel('some/model');
    let zone = initialZone(facts());
    expect(zone.zone).toEqual({ kind: 'session' });

    for (const again of ['sk-or-v1-second', 'sk-or-v1-third']) {
      connection().forgetKey('openrouter');
      zone = reduceZone(zone, { type: 'facts', facts: facts() });
      expect(facts().connected).toBe(false);
      expect(zone.zone).toEqual({ kind: 'session' });

      await signInWith('openrouter', again, hand);
      zone = reduceZone(zone, { type: 'facts', facts: facts() });
      expect(facts()).toMatchObject({ connected: true, ready: true });
      expect(zone.zone).toEqual({ kind: 'session' });
      expect(key()).toBe(again);
      expect(connection().providerPinned).toBe(false);
    }
  });

  it('replaces a held key of the same provider, and leaves another provider key as it was', async () => {
    const hand = rounds();
    connection().connectKey('claude', 'sk-ant-api03-heldheldheld');
    connection().setModel('claude-model');
    await signInWith('openrouter', 'sk-or-v1-first', hand);
    await signInWith('openrouter', 'sk-or-v1-second', hand);
    expect(connection().provider).toBe('openrouter');
    expect(key()).toBe('sk-or-v1-second');
    expect(runnerSettings({ ...connection(), provider: 'claude' }).apiKey).toBe('sk-ant-api03-heldheldheld');
  });

  it('releases a provider pin a left key screen had set', async () => {
    const hand = rounds();
    connection().pinProvider('deepseek');
    await signInWith('modelscope', 'ms_oauth_returned_token', hand);
    expect(connection()).toMatchObject({ provider: 'modelscope', providerPinned: false });
  });
});

describe('where a held key came from', () => {
  it('remembers a signed-in key as one, across a reload, until it is pasted over or forgotten', async () => {
    const hand = rounds();
    await signInWith('openrouter', 'sk-or-v1-first', hand);
    const at = connection().signedIn.openrouter;
    expect(typeof at).toBe('number');

    useAgentConnection.setState({ signedIn: {} });
    await connection().hydrate();
    expect(connection().signedIn.openrouter).toBe(at);

    connection().connectKey('openrouter', 'sk-or-v1-pasted-by-hand');
    expect(connection().signedIn.openrouter).toBeUndefined();

    await signInWith('openrouter', 'sk-or-v1-second', hand);
    expect(connection().signedIn.openrouter).toBeDefined();
    connection().forgetKey('openrouter');
    expect(connection().signedIn.openrouter).toBeUndefined();
  });

  it('[ASST-86] asks for a key where the refused one was pasted, a new sign-in where it was signed in, and reads as fixed once another key is filed', async () => {
    const hand = rounds();
    await signInWith('openrouter', 'sk-or-v1-first', hand);
    const refusedOn = connectionStamp(runnerSettings(connection()));
    const refused = { cls: 'auth' as const, on: refusedOn };
    const standing = () => repairStanding(refused, {
      connected: true, signedInAt: connection().signedIn.openrouter, armed: connectionStamp(runnerSettings(connection())),
    });
    expect(JSON.stringify(refusedOn), 'the record holds no key').not.toContain('sk-or-v1');
    expect(standing()).toBe('sign-in');
    expect(repairStanding(refused, { connected: true, armed: refusedOn })).toBe('owed');

    await signInWith('openrouter', 'sk-or-v1-second', hand);
    expect(standing()).toBe('fixed');

    useAgentConnection.setState({ keyStamp: {} });
    await connection().hydrate();
    expect(standing(), 'the reading survives a reload').toBe('fixed');
  });
});

const PROVIDERS: readonly ProviderId[] = ['openrouter', 'modelscope', 'claude'];
describe('the panel under any order of sign-in, paste, forget and repair', () => {
  it('holds its invariants over random sequences', async () => {
    // 120 runs of 40 steps; a step reads at most three draws.
    await fc.assert(fc.asyncProperty(draws(40 * 3), async (tape) => {
      const random = reader(tape);
      const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
      for (const id of PROVIDER_IDS) connection().forgetKey(id);
      useAgentConnection.setState({ provider: 'claude', providerPinned: false, model: noModels() });

      const pending: ((outcome: SignInOutcome) => void)[] = [];
      __setSignInRound(() => new Promise<SignInOutcome>((resolve) => { pending.push(resolve); }));
      let visit = 1;
      let open = true;
      const facts = (): ZoneFacts => ({ connected: isConnected(connection()), ready: connectionReady(connection()), open, jobInFlight: false, visit });
      let zone: ZoneState = initialZone(facts());
      /** Whether the standing key screen was asked for by the user, as opposed to opened by the facts. */
      let asked = false;
      const send = (event: ZoneEvent): void => sendZoneEvent((sent) => { zone = reduceZone(zone, sent); }, event);
      const trail: string[] = [];

      for (let step = 0; step < 40; step++) {
        const op = pick(['sign-in', 'answer-key', 'answer-fail', 'cancel', 'use-key', 'paste', 'check-settles', 'choose-model', 'leave-setup', 'gear', 'forget', 'repair-key', 'close', 'reopen'] as const);
        trail.push(op);
        if (op === 'sign-in' && !facts().connected && zone.zone.kind === 'session') signIn.start(pick(PROVIDERS));
        if (op === 'answer-key' && pending.length > 0) pending.pop()!({ key: `returned-key-${step}` });
        if (op === 'answer-fail' && pending.length > 0) pending.pop()!({ failed: pick(['blocked', 'denied', 'failed', 'timeout'] as const) });
        if (op === 'cancel') signIn.cancel();
        if (op === 'use-key' && !facts().connected && zone.zone.kind === 'session') { send({ type: 'setup', entry: 'key' }); asked = true; }
        // The key screen files a pasted key, checks it and hands the model choice to management.
        if (op === 'paste' && zone.zone.kind === 'setup') {
          connection().connectKey(pick(PROVIDERS), `pasted-key-${step}`);
          send({ type: 'setup-to-manage' });
        }
        // A key screen the facts opened checks the held key and hands on the same way.
        if (op === 'check-settles' && zone.zone.kind === 'setup' && facts().connected) send({ type: 'setup-to-manage' });
        if (op === 'choose-model' && facts().connected && (zone.zone.kind === 'setup' || zone.zone.kind === 'manage')) {
          connection().setModel('a-model');
          if (zone.zone.kind === 'setup') send({ type: 'setup-to-manage' });
          send({ type: 'manage-done' });
        }
        if (op === 'leave-setup' && zone.zone.kind === 'setup') send({ type: 'setup-done' });
        if (op === 'gear' && facts().connected) send({ type: 'manage' });
        if (op === 'forget' && zone.zone.kind === 'manage') connection().forgetKey();
        if (op === 'repair-key') {
          const drop = repairSteps('fix-key', zone).some((step) => step.step === 'harness');
          send({ type: 'ask-key' });
          asked = true;
          if (drop) connection().forgetKey();
        }
        if (op === 'close') open = false;
        if (op === 'reopen' && !open) { open = true; visit += 1; }
        await settled();
        send({ type: 'facts', facts: facts() });
        if (zone.zone.kind !== 'setup') asked = false;
        const settledOnce = zone;
        send({ type: 'facts', facts: facts() });

        const now = facts();
        const where = `after ${trail.join(' > ')}`;
        expect({ zone: zone.zone, keyOwed: zone.keyOwed }, `the same facts moved the zone twice: ${where}`).toEqual({ zone: settledOnce.zone, keyOwed: settledOnce.keyOwed });
        expect(!now.connected && zone.zone.kind === 'manage', `management without a key: ${where}`).toBe(false);
        expect(now.connected && !now.ready && zone.zone.kind === 'session', `resting on an unusable connection: ${where}`).toBe(false);
        expect(zone.zone.kind === 'setup' && now.connected && now.ready && !asked, `key screen over a whole connection, unasked: ${where}`).toBe(false);
        expect(signIn.get()?.standing === 'waiting' && pending.length === 0, `waiting on no round: ${where}`).toBe(false);
        // A key screen the facts opened over a held key starts by checking that key, never by asking for one.
        if (zone.zone.kind === 'setup' && now.connected && !now.ready && !asked) {
          const reading = createKeyReading({ entry: zone.zone.entry, listModels: () => new Promise(() => {}), pictured: true });
          expect(reading.get().phase, `asks for a key that is held: ${where}`).toBe('checking');
        }
      }
    }), runs(120));
  });
});
