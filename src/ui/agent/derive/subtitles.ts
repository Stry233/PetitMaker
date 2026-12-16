/*
 * The keys the panel draws as a card's title and as its subtitle, the one line under the title or
 * status word. Both close without a full stop in every locale; a question or exclamation mark stays,
 * and a subtitle of two sentences keeps the full stop between them. A subtitle key that another kind
 * of text also draws (a toast, a note under a field) or that runs on into a link is not listed here.
 */
import type { I18nKey } from '../../../i18n/keys';

/** The fact under the head's status word (`head/StatusCard.tsx`), as `status.ts:statusOf` reads it. */
const HEAD_FACT = [
  'agent.status_marking_down', 'agent.status_marking_sub', 'agent.status_connection_next_job', 'agent.history_rewound',
  'agent.status_took', 'agent.status_setup_show_key', 'agent.status_setup_watching', 'agent.status_setup_shaped',
  'agent.setup_row_whose', 'agent.status_setup_paste_again', 'agent.status_no_key', 'agent.status_retry_in',
  'agent.status_try_of', 'agent.status_err_key_missing', 'agent.status_err_auth', 'agent.status_err_quota',
  'agent.status_err_cors', 'agent.status_err_config', 'agent.status_err_model', 'agent.status_err_account',
  'agent.status_err_no_answer', 'agent.status_err_overflow', 'agent.status_err_sign_in', 'agent.status_stages_left',
  'agent.status_edits_kept', 'agent.status_no_edits', 'agent.dc_steps', 'agent.plan_gate_stages', 'units.cells',
  'agent.status_stall', 'agent.status_worked_edits', 'agent.status_worked_no_edits', 'agent.status_nothing_said',
  'agent.status_one_question', 'agent.status_on_map',
  'agent.status_pair_enter', 'agent.status_pair_absent', 'agent.status_pair_wrong', 'agent.status_pair_blocked', 'agent.status_pair_mismatch',
] as const satisfies readonly I18nKey[];

/** The line under a request cell's title (`parts/ActionCell.tsx`'s `detail`), from every cell of `foot/`. */
const CELL_DETAIL = [
  'agent.request_stages_done', 'agent.request_changes_kept',
  'agent.error_auth', 'agent.error_quota', 'agent.error_config', 'agent.error_model', 'agent.error_model_bare',
  'agent.error_account', 'agent.error_network', 'agent.error_rate_limit', 'agent.error_overflow', 'agent.error_incident',
  'agent.error_incident_said', 'agent.error_sign_in_expired', 'agent.error_fixed',
  'agent.request_wait_connection', 'agent.request_wait_retry',
  'agent.error_storage_pruned', 'agent.error_storage_lost',
  'agent.plan_gate_note', 'agent.gate_refuse_note', 'agent.gate_refuse_note_outside', 'agent.outside_wait_note',
  'agent.setup_sign_in_waiting',
] as const satisfies readonly I18nKey[];

/** The line under the question of a confirmation card (`parts/ask-first.tsx`'s `message`). */
const CONFIRM_MESSAGE = ['agent.rewind_cost_mine', 'agent.rewind_redo_note'] as const satisfies readonly I18nKey[];

/** The caption under a welcome row's order (`welcome/PictureRow.tsx`'s `caption`): a sample task's note and a proposal's finding. */
const ROW_CAPTION = [
  'agent.welcome_sample_village_note', 'agent.welcome_sample_hill_note', 'agent.welcome_sample_pond_garden_note',
  'agent.welcome_sample_cafe_park_note', 'agent.welcome_sample_road_note', 'agent.welcome_sample_river_note',
  'agent.welcome_sample_msafiri_home_note', 'agent.welcome_sample_fountain_note', 'agent.welcome_sample_neighbours_note',
  'agent.welcome_sample_waterfall_note', 'agent.welcome_sample_orchard_note', 'agent.welcome_sample_station_square_note',
  'agent.welcome_sample_stream_bank_note', 'agent.welcome_sample_cafe_note', 'agent.welcome_sample_house_garden_note',
  'agent.welcome_sample_water_front_note', 'agent.welcome_sample_picnic_note', 'agent.welcome_sample_bus_stop_note',
  'agent.welcome_sample_star_islet_note', 'agent.welcome_sample_square_note',
  'agent.sketch_lane_cap', 'agent.sketch_pond_cap', 'agent.sketch_bridge_cap', 'agent.sketch_grove_cap',
] as const satisfies readonly I18nKey[];

/** The head's status word (`head/StatusCard.tsx`), as `status.ts:statusOf` reads it from its own rows,
 *  `phase.ts:PHASE` and `repair.ts`'s retry and repair words. */
const HEAD_WORD = [
  'agent.status_idle', 'agent.status_thinking', 'agent.status_writing', 'agent.status_executing', 'agent.status_gated',
  'agent.status_retry_again', 'agent.status_retry_offline', 'agent.status_retry_busy', 'agent.status_stopped',
  'agent.status_stopped_partway', 'agent.status_capped', 'agent.status_incident', 'agent.status_fixed',
  'agent.status_connection', 'agent.status_setup_reading', 'agent.status_setup_new', 'agent.status_setup_refused',
  'agent.status_setup_point_me', 'agent.status_ask_plan', 'agent.status_ask_answer', 'agent.status_ask_change',
  'agent.status_waiting_reply', 'agent.status_helpers', 'agent.status_done', 'agent.status_answered', 'agent.status_ended',
  'agent.history_rewound', 'agent.status_marking', 'agent.status_reading_record', 'agent.status_disconnected',
  'agent.status_pair', 'agent.status_pair_connecting', 'agent.status_pair_failed', 'agent.status_outside_wait',
] as const satisfies readonly I18nKey[];

/** A request cell's title (`parts/ActionCell.tsx`'s `title`), from every cell of `foot/`: a held job's and a
 *  wait's own, a trouble's short name, and the sentence of a notice that has no name. */
const CELL_TITLE = [
  'agent.request_stopped', 'agent.connect_title', 'agent.plan_gate_ask',
  'agent.request_wait_busy', 'agent.request_wait_failed', 'agent.status_retry_offline',
  'agent.status_err_auth', 'agent.status_err_quota', 'agent.status_err_cors', 'agent.status_err_config',
  'agent.status_err_model', 'agent.status_err_account', 'agent.status_err_no_answer', 'agent.status_err_overflow',
  'agent.status_err_sign_in', 'agent.status_incident', 'agent.status_fixed',
  'agent.error_key_cleared', 'agent.error_key_clearing', 'agent.error_storage_full', 'agent.error_storage_corrupt',
  'agent.outside_wait_title', 'agent.outside_wait_title_unnamed',
] as const satisfies readonly I18nKey[];

/** The question of a confirmation card (`parts/ask-first.tsx`'s `title`), which keeps its question mark. */
const CONFIRM_QUESTION = [
  'agent.rewind_q', 'agent.rewind_q_mine', 'agent.rewind_q_mine_single', 'agent.rewind_to_start_q',
  'agent.history_clear_record_q', 'agent.setup_manage_clear_q', 'agent.setup_manage_clear_pause_q',
  'agent.setup_manage_forget_q', 'agent.setup_manage_forget_pause_q',
  'agent.setup_manage_disconnect_q', 'agent.setup_manage_disconnect_pause_q',
] as const satisfies readonly I18nKey[];

/** Every title key, by the slot that draws it. */
export const TITLE_KEYS = { headWord: HEAD_WORD, cellTitle: CELL_TITLE, confirmQuestion: CONFIRM_QUESTION } as const;

/** Every subtitle key, by the slot that draws it. */
export const SUBTITLE_KEYS = { headFact: HEAD_FACT, cellDetail: CELL_DETAIL, confirmMessage: CONFIRM_MESSAGE, rowCaption: ROW_CAPTION } as const;

/** A key a subtitle slot may read; a table that feeds one types its keys with this. */
export type SubtitleKey = (typeof SUBTITLE_KEYS)[keyof typeof SUBTITLE_KEYS][number];
