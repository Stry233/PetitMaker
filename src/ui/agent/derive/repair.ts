/*
 * One row per provider failure class: how the status card, the foot's request and the field name
 * it. Which repair a class gets, which notice it reads under and whether it refuses orders is the
 * assistant's policy (`agent/panel.ts`), which each row carries beside its words.
 */
import {
  REPAIR_POLICY, type ErrorClass, type NoticeClass, type RepairAct, type RepairPolicy, type RepairStanding, type TroubleClass,
} from '../../../agent/panel';
import type { I18nKey } from '../../../i18n/keys';
import type { SubtitleKey } from './subtitles';

/** How a class reads. */
interface RepairFace {
  sentenceKey: I18nKey;
  /** The same sentence without its named fact, for a caller with none to give. */
  bareSentenceKey?: I18nKey;
  /** The sentence that quotes what the provider answered, for a class that says nothing of the cause itself. */
  saidSentenceKey?: I18nKey;
  /** The status word once the job is held on this failure. */
  errorWord: I18nKey;
  /** The status word while the loop retries after this failure. */
  retryWord: I18nKey;
  /** The field's guidance while the fault stands; a class that refuses typed words has one. */
  composerKey?: I18nKey;
}

interface RepairRow extends RepairPolicy, RepairFace {}

const AGAIN: I18nKey = 'agent.status_retry_again';

const FACE: Record<ErrorClass, RepairFace> = {
  auth: {
    sentenceKey: 'agent.error_auth', errorWord: 'agent.status_err_auth', retryWord: AGAIN,
    composerKey: 'agent.composer_blocked_key',
  },
  quota: {
    sentenceKey: 'agent.error_quota', errorWord: 'agent.status_err_quota', retryWord: AGAIN,
  },
  cors: {
    sentenceKey: 'agent.error_cors', errorWord: 'agent.status_err_cors', retryWord: AGAIN,
    composerKey: 'agent.composer_blocked_endpoint',
  },
  'local-network': {
    sentenceKey: 'agent.error_local_network', errorWord: 'agent.status_err_cors', retryWord: AGAIN,
    composerKey: 'agent.composer_blocked_endpoint',
  },
  config: {
    sentenceKey: 'agent.error_config', errorWord: 'agent.status_err_config', retryWord: AGAIN,
    composerKey: 'agent.composer_blocked_endpoint',
  },
  model: {
    sentenceKey: 'agent.error_model', bareSentenceKey: 'agent.error_model_bare',
    errorWord: 'agent.status_err_model', retryWord: AGAIN,
    composerKey: 'agent.composer_blocked_model',
  },
  account: {
    sentenceKey: 'agent.error_account', errorWord: 'agent.status_err_account', retryWord: AGAIN,
  },
  network: {
    sentenceKey: 'agent.error_network', errorWord: 'agent.status_err_no_answer',
    retryWord: 'agent.status_retry_offline',
  },
  'rate-limit': {
    sentenceKey: 'agent.error_rate_limit', errorWord: 'agent.status_err_no_answer',
    retryWord: 'agent.status_retry_busy',
  },
  overloaded: {
    sentenceKey: 'agent.error_network', errorWord: 'agent.status_err_no_answer',
    retryWord: 'agent.status_retry_busy',
  },
  overflow: {
    sentenceKey: 'agent.error_overflow', errorWord: 'agent.status_err_overflow', retryWord: AGAIN,
    composerKey: 'agent.composer_shorter',
  },
  abort: {
    sentenceKey: 'agent.error_incident', errorWord: 'agent.status_incident', retryWord: AGAIN,
  },
  unknown: {
    sentenceKey: 'agent.error_incident', saidSentenceKey: 'agent.error_incident_said',
    errorWord: 'agent.status_incident', retryWord: AGAIN,
  },
};

export const REPAIR = Object.fromEntries(
  (Object.keys(FACE) as ErrorClass[]).map((cls) => [cls, { ...REPAIR_POLICY[cls], ...FACE[cls] }]),
) as Record<ErrorClass, RepairRow>;

const ACT_LABEL: Record<RepairAct, I18nKey> = {
  'fix-key': 'agent.action_fix_key',
  'edit-endpoint': 'agent.action_edit_endpoint',
  'edit-model': 'agent.action_edit_model',
  continue: 'agent.action_resume',
  stop: 'agent.request_end_job',
  'new-order': 'agent.action_new_order',
  'export-log': 'agent.action_export_log',
  dismiss: 'agent.action_dismiss',
  'sign-in': 'agent.action_sign_in',
};

/** How an incident's fault is worded on the status card and in the field. */
interface IncidentWords {
  errorWord: I18nKey;
  composerKey?: I18nKey;
}

/** A refused key that came from a sign-in, and an error since fixed, worded in place of the class's row. */
const REPAIR_WORDS: Record<Exclude<RepairStanding, 'owed'>, IncidentWords> = {
  'sign-in': { errorWord: 'agent.status_err_sign_in', composerKey: 'agent.composer_blocked_sign_in' },
  fixed: { errorWord: 'agent.status_fixed' },
};

/** The words an incident of `cls` reads by, given how its repair stands. */
export function incidentWords(cls: ErrorClass, repair: RepairStanding): IncidentWords {
  return repair === 'owed' ? REPAIR[cls] : REPAIR_WORDS[repair];
}

/** The sentence of each notice that is not a failure class. */
const NOTICE_SENTENCE: Record<NoticeClass, I18nKey> = {
  'key-cleared': 'agent.error_key_cleared',
  'key-clearing': 'agent.error_key_clearing',
  'sign-in-expired': 'agent.error_sign_in_expired',
  fixed: 'agent.error_fixed',
  'storage-pruned': 'agent.error_storage_full',
  'storage-full': 'agent.error_storage_full',
  'storage-corrupt': 'agent.error_storage_corrupt',
};

/** What a notice's fact costs the session, for the notices whose sentence does not say it. */
const NOTICE_CONSEQUENCE: Partial<Record<TroubleClass, SubtitleKey>> = {
  'storage-pruned': 'agent.error_storage_pruned',
  'storage-full': 'agent.error_storage_lost',
};

/** The line of consequence under a notice's sentence, where it has one. */
export function noticeConsequence(cls: TroubleClass): SubtitleKey | undefined {
  return NOTICE_CONSEQUENCE[cls];
}

/** The sentence a trouble of `cls` reads by; one that names a model falls back to its nameless form
 *  without one, and one that quotes the provider's answer (`said`) to the class's own without it. */
export function troubleSentence(cls: TroubleClass, model?: string, said?: string): { key: I18nKey; params?: Record<string, string> } {
  if (!(cls in FACE)) return { key: NOTICE_SENTENCE[cls as NoticeClass] };
  const face = FACE[cls as ErrorClass];
  // The quote closes the sentence's own way: the provider's last full stop would stand beside the locale's.
  if (said !== undefined && face.saidSentenceKey) return { key: face.saidSentenceKey, params: { message: said.replace(/[\s.。]+$/u, '') } };
  if (model !== undefined && model !== '') return { key: face.sentenceKey, params: { model } };
  return { key: face.bareSentenceKey ?? face.sentenceKey };
}

/** The short name a trouble of `cls` goes by over its sentence, for the classes that have one. */
export function troubleTitle(cls: TroubleClass): I18nKey | undefined {
  if (cls in FACE) return FACE[cls as ErrorClass].errorWord;
  if (cls === 'sign-in-expired') return REPAIR_WORDS['sign-in'].errorWord;
  if (cls === 'fixed') return REPAIR_WORDS.fixed.errorWord;
  return undefined;
}

/** How a notice words an answer of its own: discarding is what dismissing the unreadable session does. */
export function actLabel(act: RepairAct, cls?: TroubleClass): I18nKey {
  return cls === 'storage-corrupt' && act === 'dismiss' ? 'agent.action_discard' : ACT_LABEL[act];
}
