/*
 * The assistant's policy over its own failure classes: which answer each one leads with, what else
 * is offered beside it, when its fault reads as fixed, and whether typed words are taken while it
 * stands. The panel words and draws these rows; it decides none of them.
 */
import { isRetryable } from '../errors';
import { jobStanding, type JobStanding } from './job-readings';
import type { ErrorClass, FailedOn } from '../types';
import { isContinuable } from '../phase/phase-fold';
import type { PanelView } from './view-types';

/**
 * Every answer a notice offers. `fix-key` and `edit-endpoint` change the connection at that step,
 * `edit-model` the model, `sign-in` replaces a key that came from the provider's own page,
 * `continue` takes the held job on, `stop` ends it where it stands, `new-order` asks for a
 * different order, `export-log` writes the raw log out and `dismiss` puts a storage notice down.
 */
export type RepairAct =
  | 'fix-key' | 'edit-endpoint' | 'edit-model' | 'continue' | 'stop'
  | 'new-order' | 'export-log' | 'dismiss' | 'sign-in';

export interface RepairPolicy {
  /** The one answer offered first. */
  act: RepairAct;
  /** Every answer offered, `act` leading. */
  actions: readonly RepairAct[];
  /** Whether typed words are refused while the fault stands, since the job would fail the same way. */
  refusesOrders: boolean;
  /** The failure is transient and its retries ran out. */
  exhausted: boolean;
}

type Offer = readonly [RepairAct, ...RepairAct[]];

const CONTINUE: Offer = ['continue', 'stop'];
const ENDPOINT = ['provider', 'endpoint', 'region'] as const;

/**
 * Each class's answers while its fault stands. `fixedBy` names the part of the connection the
 * error turns on: once that part differs from the connection the incident failed on, the error
 * reads as fixed. A class with none is remedied outside the app or has nothing to fix, so it
 * offers Continue from the start and takes typed words.
 */
const OFFERS: Record<ErrorClass, { actions: Offer; fixedBy?: readonly (keyof FailedOn)[] }> = {
  auth: { actions: ['fix-key', 'stop'], fixedBy: ['provider', 'keyStamp'] },
  // The user tops the account up with the provider, which the app cannot see.
  quota: { actions: CONTINUE },
  // The server's operator may allow the page at the same address, which an answered check there shows.
  cors: { actions: ['edit-endpoint', 'stop'], fixedBy: [...ENDPOINT, 'answered'] },
  // The user allows the page local network access, or moves the gateway to https or loopback; an
  // answered check at the same address shows the first.
  'local-network': { actions: ['edit-endpoint', 'stop'], fixedBy: [...ENDPOINT, 'answered'] },
  // Nothing was sent: the custom provider has no address, so the request could not be built.
  config: { actions: ['edit-endpoint', 'stop'], fixedBy: ENDPOINT },
  // The host answered and serves no such model, so the repair is the model and not the address.
  model: { actions: ['edit-model', 'stop'], fixedBy: [...ENDPOINT, 'model'] },
  // The key works; the provider serves it only once its account is linked or verified there.
  account: { actions: CONTINUE },
  network: { actions: CONTINUE },
  'rate-limit': { actions: CONTINUE },
  overloaded: { actions: CONTINUE },
  // The same job would overflow at the same place, so the offer is a shorter order.
  overflow: { actions: ['new-order', 'export-log'] },
  abort: { actions: CONTINUE },
  unknown: { actions: CONTINUE },
};

const policyOf = (actions: Offer, refusesOrders: boolean, exhausted: boolean): RepairPolicy =>
  ({ act: actions[0], actions, refusesOrders, exhausted });

/** Each class's policy while its fault stands unrepaired. */
export const REPAIR_POLICY = Object.fromEntries(
  (Object.keys(OFFERS) as ErrorClass[]).map((cls) => [cls, policyOf(OFFERS[cls].actions, OFFERS[cls].fixedBy !== undefined, isRetryable(cls))]),
) as Record<ErrorClass, RepairPolicy>;

/**
 * How the repair of the standing incident stands: `owed` by hand, owed as a new `sign-in` because
 * the refused key came from one, or `fixed`, the connection now differing where the error turns on
 * it. Only a class with a repair in the app is ever other than `owed`.
 */
export type RepairStanding = 'owed' | 'sign-in' | 'fixed';

const FIXED_POLICY = policyOf(CONTINUE, false, false);
const SIGN_IN_POLICY = policyOf(['sign-in', 'stop'], true, false);

/** The policy an incident of `cls` stands under, given how its repair stands. */
export function repairPolicy(cls: ErrorClass, repair: RepairStanding = 'owed'): RepairPolicy {
  return repair === 'fixed' ? FIXED_POLICY : repair === 'sign-in' ? SIGN_IN_POLICY : REPAIR_POLICY[cls];
}

/** How the armed connection stands: whether a key is held, when it came from a sign-in, and the
 *  connection itself as an incident would record it. */
export interface KeyStanding {
  connected: boolean;
  signedInAt?: number;
  armed?: FailedOn;
}

/**
 * How the repair of `incident` stands against the armed connection. A record that names no
 * connection has nothing to hold against the one armed now, so it reads as fixed.
 */
export function repairStanding(incident: { cls: ErrorClass; on?: FailedOn } | null, key: KeyStanding): RepairStanding {
  const turnsOn = incident ? OFFERS[incident.cls].fixedBy : undefined;
  if (!incident || !turnsOn) return 'owed';
  const { on } = incident;
  const { armed } = key;
  if (on === undefined || (armed !== undefined && turnsOn.some((part) => on[part] !== armed[part]))) return 'fixed';
  return incident.cls === 'auth' && key.signedInAt !== undefined ? 'sign-in' : 'owed';
}

/**
 * The answer an incident leads with. A keyless incident restores a key before anything else,
 * whatever failed, since nothing else can be tried without one.
 */
export function firstRepair(cls: ErrorClass, key: { connected: boolean; repair: RepairStanding }): RepairAct {
  return key.connected ? repairPolicy(cls, key.repair).act : REPAIR_POLICY.auth.act;
}

/** A notice that is not a failure class: a key gone or refused, an error fixed, storage trouble. */
export type NoticeClass =
  | 'key-cleared' | 'key-clearing' | 'sign-in-expired' | 'fixed'
  | 'storage-pruned' | 'storage-full' | 'storage-corrupt';

/** Everything a notice can stand for. */
export type TroubleClass = ErrorClass | NoticeClass;

/** What a notice offers: its answers in order, and the one that repairs it where one does. */
interface NoticeOffer {
  actions: readonly RepairAct[];
  act?: RepairAct;
}

/** A standing fact with nothing to press: dismissing it would only bring the same sentence back. */
const NOTHING: NoticeOffer = { actions: [] };

const NOTICE_OFFERS: Record<NoticeClass, NoticeOffer> = {
  // The held job's own card carries the repair, so the notice carries none.
  'key-cleared': NOTHING,
  // The key went away under a running job whose stop has not settled yet.
  'key-clearing': NOTHING,
  'sign-in-expired': SIGN_IN_POLICY,
  fixed: FIXED_POLICY,
  'storage-pruned': { actions: ['dismiss'] },
  'storage-full': { actions: ['dismiss'] },
  // The unreadable session was kept apart: neither answer repairs it, so neither leads.
  'storage-corrupt': { actions: ['dismiss', 'export-log'] },
};

/** What the notice of `cls` offers. */
export function noticeOffer(cls: TroubleClass): NoticeOffer {
  return cls in REPAIR_POLICY ? REPAIR_POLICY[cls as ErrorClass] : NOTICE_OFFERS[cls as NoticeClass];
}

/** What a storage notice put down keeps offering: its other answers, or its one answer where it has no other. */
export function standingActions(actions: readonly RepairAct[]): readonly RepairAct[] {
  const kept = actions.filter((act) => act !== 'dismiss');
  return kept.length > 0 ? kept : actions;
}

/** The notice an incident of `cls` reads under, given how its repair stands. */
export function incidentNotice(cls: ErrorClass, repair: RepairStanding): TroubleClass {
  return repair === 'fixed' ? 'fixed' : repair === 'sign-in' ? 'sign-in-expired' : cls;
}

/** How the standing trouble reads and whether it admits typed words. */
export interface TroubleStanding {
  /** How the standing incident's repair stands against the armed connection. */
  repair: RepairStanding;
  /** The notice the standing incident reads under. */
  incidentCls: TroubleClass | null;
  /** The standing incident ended its job for good: only a new order follows it. */
  final: boolean;
  /**
   * No words are taken: no key is held, the key went missing under a job that needs it, or the
   * incident's fault would fail the job the same way and its repair is still owed.
   */
  refusesOrders: boolean;
}

export function troubleStanding(
  jobs: Pick<JobStanding, 'incident' | 'keyCleared'>, key: KeyStanding,
): TroubleStanding {
  const { incident } = jobs;
  const repair = repairStanding(incident, key);
  return {
    repair,
    incidentCls: incident ? incidentNotice(incident.cls, repair) : null,
    final: incident !== null && !isContinuable(incident.cls),
    refusesOrders: !key.connected || jobs.keyCleared
      || (incident !== null && repairPolicy(incident.cls, repair).refusesOrders),
  };
}

const NO_SEQS: ReadonlySet<number> = new Set();

/** Whether typed words are refused now, for a caller with no panel between it and the session. */
export function ordersRefused(view: PanelView, key: KeyStanding): boolean {
  const jobs = jobStanding({ view, connected: key.connected, openedSeq: null, cleared: NO_SEQS, restored: false });
  return troubleStanding(jobs, key).refusesOrders;
}
