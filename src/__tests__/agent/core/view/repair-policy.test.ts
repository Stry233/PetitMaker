/** The assistant's repair policy as the panel reads it: one answer per failure class, when its fault reads as fixed, and whether typed words are taken under it. */
import { describe, it, expect } from 'vitest';
import {
  firstRepair, incidentNotice, noticeOffer, REPAIR_POLICY, repairPolicy, standingActions, troubleStanding,
  type ErrorClass, type FailedOn, type JobView, type PanelView,
} from '../../../../agent/panel';
import { isRetryable } from '../../../../agent/core/errors';
import { ordersRefused, repairStanding } from '../../../../agent/core/view/repair-policy';

const CLASSES = Object.keys(REPAIR_POLICY) as ErrorClass[];
/** The connection every incident here failed on. */
const ON: FailedOn = { provider: 'custom', model: 'm-1', endpoint: 'https://a.example/v1', region: 0, keyStamp: 7 };

describe('the repair policy', () => {
  it('offers every failure class its own answer first and a second beside it', () => {
    for (const cls of CLASSES) {
      const { act, actions } = REPAIR_POLICY[cls];
      expect(actions[0], cls).toBe(act);
      expect(actions.length, cls).toBeGreaterThan(1);
    }
    expect(REPAIR_POLICY.auth.act).toBe('fix-key');
    expect(REPAIR_POLICY.quota.act).toBe('continue');
    expect(REPAIR_POLICY.model.act).toBe('edit-model');
    expect(REPAIR_POLICY.overflow.act).toBe('new-order');
  });

  it('[ASST-86] offers Stop beside every answer of a job that can be continued, and neither verb where it cannot', () => {
    for (const cls of CLASSES) {
      if (cls === 'overflow') expect(REPAIR_POLICY[cls].actions).toEqual(['new-order', 'export-log']);
      else expect(REPAIR_POLICY[cls].actions, cls).toContain('stop');
    }
  });

  it('[ASST-86] refuses words only under an error the connection has to change for', () => {
    const refusing = CLASSES.filter((cls) => REPAIR_POLICY[cls].refusesOrders).sort();
    expect(refusing).toEqual(['auth', 'config', 'cors', 'local-network', 'model']);
  });

  it('[ASST-86] reads a transient failure as retries run out, and offers Continue', () => {
    for (const cls of CLASSES) {
      expect(REPAIR_POLICY[cls].exhausted, cls).toBe(isRetryable(cls));
      if (REPAIR_POLICY[cls].exhausted) expect(REPAIR_POLICY[cls].act, cls).toBe('continue');
    }
  });

  it('answers an incident by how its repair stands', () => {
    expect(repairPolicy('auth')).toBe(REPAIR_POLICY.auth);
    expect(repairPolicy('auth', 'sign-in')).toMatchObject({ act: 'sign-in', refusesOrders: true });
    expect(repairPolicy('auth', 'fixed')).toMatchObject({ act: 'continue', actions: ['continue', 'stop'], refusesOrders: false });
  });

  it('restores a key before any other answer while none is held', () => {
    for (const cls of CLASSES) expect(firstRepair(cls, { connected: false, repair: 'owed' }), cls).toBe('fix-key');
    expect(firstRepair('network', { connected: true, repair: 'owed' })).toBe('continue');
    expect(firstRepair('auth', { connected: true, repair: 'sign-in' })).toBe('sign-in');
    expect(firstRepair('auth', { connected: true, repair: 'fixed' })).toBe('continue');
  });
});

describe('[ASST-86] when an error reads as fixed', () => {
  const standing = (cls: ErrorClass, change: Partial<FailedOn>) =>
    repairStanding({ cls, on: ON }, { connected: true, armed: { ...ON, ...change } });

  it('stays owed while the armed connection is the one it failed on', () => {
    for (const cls of CLASSES) expect(standing(cls, {}), cls).toBe('owed');
  });

  it('reads a refused key as fixed by another key or another provider, and by nothing else', () => {
    expect(standing('auth', { keyStamp: 8 })).toBe('fixed');
    expect(standing('auth', { provider: 'claude' })).toBe('fixed');
    expect(standing('auth', { model: 'm-2' })).toBe('owed');
    expect(standing('auth', { endpoint: 'https://b.example/v1' })).toBe('owed');
  });

  it('reads a refused model as fixed by another model, endpoint or provider', () => {
    expect(standing('model', { model: 'm-2' })).toBe('fixed');
    expect(standing('model', { endpoint: 'https://b.example/v1' })).toBe('fixed');
    expect(standing('model', { provider: 'claude' })).toBe('fixed');
    expect(standing('model', { keyStamp: 8 })).toBe('owed');
  });

  it.each(['cors', 'config'] as const)('reads a %s error as fixed by another endpoint, region or provider', (cls) => {
    expect(standing(cls, { endpoint: 'https://b.example/v1' })).toBe('fixed');
    expect(standing(cls, { region: 1 })).toBe('fixed');
    expect(standing(cls, { provider: 'claude' })).toBe('fixed');
    expect(standing(cls, { model: 'm-2' })).toBe('owed');
    expect(standing(cls, { keyStamp: 8 })).toBe('owed');
  });

  it('reads an endpoint that refused the page as fixed once the same address answers a check, and a missing address as owed', () => {
    expect(standing('cors', { answered: 9 })).toBe('fixed');
    expect(repairStanding({ cls: 'cors', on: { ...ON, answered: 9 } }, { connected: true, armed: { ...ON, answered: 9 } }), 'no answer since the failure').toBe('owed');
    expect(repairStanding({ cls: 'cors', on: { ...ON, answered: 9 } }, { connected: true, armed: { ...ON, answered: 12 } })).toBe('fixed');
    for (const cls of ['config', 'auth', 'model'] as const) expect(standing(cls, { answered: 9 }), cls).toBe('owed');
    const fixed = troubleStanding({ incident: { cls: 'cors', seq: 1, on: ON }, keyCleared: false }, { connected: true, armed: { ...ON, answered: 9 } });
    expect(fixed).toMatchObject({ repair: 'fixed', incidentCls: 'fixed', refusesOrders: false });
    expect(noticeOffer('fixed').actions).toEqual(['continue', 'stop']);
  });

  it('never reads an error with no repair in the app as fixed: it offers Continue from the start', () => {
    for (const cls of ['quota', 'account', 'network', 'rate-limit', 'overloaded', 'abort', 'unknown', 'overflow'] as const) {
      expect(standing(cls, { provider: 'claude', model: 'm-2', keyStamp: 8 }), cls).toBe('owed');
    }
  });

  it('asks for a new sign-in where the refused key came from one', () => {
    expect(repairStanding({ cls: 'auth', on: ON }, { connected: true, signedInAt: 500, armed: ON })).toBe('sign-in');
    expect(repairStanding({ cls: 'model', on: ON }, { connected: true, signedInAt: 500, armed: ON })).toBe('owed');
  });

  it('reads a record that kept no connection as fixed, having nothing to hold against the one armed', () => {
    expect(repairStanding({ cls: 'auth' }, { connected: true, armed: ON })).toBe('fixed');
    expect(repairStanding({ cls: 'network' }, { connected: true, armed: ON })).toBe('owed');
  });
});

describe('what a notice offers', () => {
  it('reads a refused sign-in and a fixed error under their own notices, and every other incident under its class', () => {
    expect(incidentNotice('auth', 'sign-in')).toBe('sign-in-expired');
    expect(incidentNotice('auth', 'fixed')).toBe('fixed');
    expect(incidentNotice('auth', 'owed')).toBe('auth');
    expect(incidentNotice('network', 'owed')).toBe('network');
    expect(noticeOffer('sign-in-expired')).toMatchObject({ act: 'sign-in', actions: ['sign-in', 'stop'] });
    expect(noticeOffer('fixed')).toMatchObject({ act: 'continue', actions: ['continue', 'stop'] });
    expect(noticeOffer('quota')).toBe(REPAIR_POLICY.quota);
  });

  it('gives a cleared key nothing to press, and only storage trouble a dismissal', () => {
    for (const cls of ['key-cleared', 'key-clearing'] as const) expect(noticeOffer(cls).actions, cls).toEqual([]);
    expect(noticeOffer('storage-pruned')).toEqual({ actions: ['dismiss'] });
    expect(noticeOffer('storage-full')).toEqual({ actions: ['dismiss'] });
    expect(noticeOffer('storage-corrupt')).toEqual({ actions: ['dismiss', 'export-log'] });
    for (const cls of CLASSES) expect(REPAIR_POLICY[cls].actions, cls).not.toContain('dismiss');
  });

  it('keeps the other answers of a storage notice put down, or its one answer where it has no other', () => {
    expect(standingActions(['dismiss', 'export-log'])).toEqual(['export-log']);
    expect(standingActions(['dismiss'])).toEqual(['dismiss']);
    expect(standingActions([])).toEqual([]);
  });
});

describe('whether typed words are taken', () => {
  const job = (over: Partial<JobView>): JobView => ({
    orderSeq: 1, orderText: 'build a village', orderAt: 1000, ops: [], asks: [], thought: undefined, checkpoints: [], skills: [], ...over,
  } as JobView);
  const incident = (cls: ErrorClass): PanelView => ({
    phase: cls === 'overflow' ? 'failed' : 'incident', jobs: [job({ outcome: 'incident', errorCls: cls, failedOn: ON })], queuedSteers: [], lastEventAt: 0,
    ...(cls === 'overflow' ? {} : { held: { why: 'error' } }),
  } as unknown as PanelView);
  const idle = { phase: 'idle', jobs: [], queuedSteers: [], lastEventAt: 0 } as unknown as PanelView;
  const HELD = { connected: true, armed: ON };

  it('[ASST-86] takes them under every error but one the connection has to change for', () => {
    expect(ordersRefused(idle, HELD)).toBe(false);
    for (const cls of ['network', 'rate-limit', 'overloaded', 'quota', 'account', 'abort', 'unknown', 'overflow'] as const) {
      expect(ordersRefused(incident(cls), HELD), cls).toBe(false);
    }
    for (const cls of ['auth', 'model', 'cors', 'config'] as const) expect(ordersRefused(incident(cls), HELD), cls).toBe(true);
  });

  it('[ASST-86] takes them again once the error reads as fixed', () => {
    expect(ordersRefused(incident('auth'), { connected: true, signedInAt: 500, armed: ON })).toBe(true);
    expect(ordersRefused(incident('auth'), { connected: true, signedInAt: 1500, armed: { ...ON, keyStamp: 8 } })).toBe(false);
    expect(ordersRefused(incident('model'), { connected: true, armed: { ...ON, model: 'm-2' } })).toBe(false);
  });

  it('[ASST-05] refuses them while no key is held', () => {
    expect(ordersRefused(idle, { connected: false })).toBe(true);
    expect(ordersRefused(incident('network'), { connected: false })).toBe(true);
  });

  it('reads the notice the incident stands under and whether its job is over for good', () => {
    const standing = { incident: { cls: 'auth' as const, seq: 1, on: ON }, keyCleared: false };
    expect(troubleStanding(standing, { connected: true, signedInAt: 500, armed: ON }))
      .toEqual({ repair: 'sign-in', incidentCls: 'sign-in-expired', final: false, refusesOrders: true });
    expect(troubleStanding(standing, { connected: true, armed: { ...ON, keyStamp: 8 } }))
      .toEqual({ repair: 'fixed', incidentCls: 'fixed', final: false, refusesOrders: false });
    expect(troubleStanding({ incident: { cls: 'overflow', seq: 1, on: ON }, keyCleared: false }, HELD))
      .toMatchObject({ incidentCls: 'overflow', final: true, refusesOrders: false });
  });
});
