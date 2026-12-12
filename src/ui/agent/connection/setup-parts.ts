/* Shared connection-flow types, provider roster and styles for setup and management. */
import type { CSSProperties } from 'react';
import type { Transition } from 'framer-motion';
import { type Oversight, PROVIDER_IDS, type ProviderId } from '../../../agent/panel';
import { font } from '../../design/styles';
import { MUTED, PLATE_INK } from '../../design/tokens';
import { roleFont } from '../../design/text-weight';
import { PANEL_GAP } from '../panel-skin';
import { text } from '../parts/text';
import { framerMotion } from '../../design/motion';
import type { I18nKey } from '../../../i18n/keys';

/** Manual provider roster; custom endpoints use a separate entry. */
export const PROVIDER_ROSTER: readonly ProviderId[] = PROVIDER_IDS.filter((id) => id !== 'custom');

/** Connection-flow progress shown by the head's status card while setup owns the body. */
export type SetupStep =
  | 'awake' | 'typing' | 'shaped' | 'unknown' | 'refused' | 'endpoint';

export interface SetupFace {
  step: SetupStep;
  /** What the step's words name, where they name anything: the provider, or the endpoint's host. */
  name?: string;
  /** The address form stands, which holds rows the key form lacks, whatever the step says. */
  address?: true;
}

/** Oversight labels shared by the settings and the i18n drift check. */
export const OVERSIGHT_COPY: Record<Oversight, { label: I18nKey; caption: I18nKey }> = {
  strict: { label: 'agent.oversight_strict', caption: 'agent.oversight_strict_caption' },
  checkpoint: { label: 'agent.oversight_checkpoint', caption: 'agent.oversight_checkpoint_caption' },
  yolo: { label: 'agent.oversight_yolo', caption: 'agent.oversight_yolo_caption' },
};

/* ── the boxes both screens stand controls in ─────────────── */

export const WRAP_STYLE: CSSProperties = {
  flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: PANEL_GAP,
};

/** The sentence a step opens with. */
export const SAY_STYLE: CSSProperties = { ...text.label, color: PLATE_INK, lineHeight: 1.5 };

/** The inset a control's title and its note keep from the control's own edge, in css px. */
const TEXT_INSET = '0 2px';

/** The small title a control is named by, on the window's own line height. */
export const LABEL_STYLE: CSSProperties = { ...roleFont('label'), fontFamily: font.family, color: PLATE_INK, padding: TEXT_INSET };

/** A sentence under the control it is about, in the receding ink. */
export const NOTE_STYLE: CSSProperties = {
  ...roleFont('note'), fontFamily: font.family, color: MUTED, lineHeight: 1.45, padding: TEXT_INSET,
  marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0,
};

/** A control with its title above and its note beneath. */
export const GROUP_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 };

/** How far a control stands under the one it depends on. */
export const CHAIN_GAP = 8;
/** Controls that depend on one another, each under the one it follows. */
export const CHAIN_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: CHAIN_GAP };

/** Pins growing control groups to the panel floor. */
export const FOOT_STYLE: CSSProperties = { marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 };

/** Position-only, zoom-corrected setup-step motion; reduced motion returns no animation props. */
interface StepSlide {
  layout?: 'position';
  transition?: Transition;
  transformTemplate?: (values: object, generated: string) => string;
}

export function stepSlide(
  reduced: boolean, transformTemplate: (values: object, generated: string) => string,
): StepSlide {
  if (reduced) return {};
  return { layout: 'position', transition: framerMotion('panel.setup.step'), transformTemplate };
}
