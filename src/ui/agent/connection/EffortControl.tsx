import { useState, useSyncExternalStore } from 'react';
import { AnimatePresence, useIsPresent } from 'framer-motion';
import {
  catalogVersion, modelCapabilities, subscribeCatalog, thinkingChoiceKey, thinkingChoices,
} from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { PANEL_GAP } from '../panel-skin';
import { GROUP_STYLE, LABEL_STYLE, NOTE_STYLE } from './setup-parts';
import { effortKey, useAgentConnection } from '../../../agent/boot';
import { Disclosure } from '../../primitives/Disclosure';
import { InfoLine } from '../../primitives/InfoLine';
import { StepSlider } from '../../primitives/StepSlider';
import type { I18nKey } from '../../../i18n/keys';

/** The word for each effort a provider names. */
const LEVEL_KEYS: Record<string, I18nKey> = {
  none: 'agent.effort_none', minimal: 'agent.effort_minimal', low: 'agent.effort_low',
  medium: 'agent.effort_medium', high: 'agent.effort_high', xhigh: 'agent.effort_xhigh', max: 'agent.effort_max',
};
/** The words for a provider's unnamed levels, lightest first. */
const BUDGET_KEYS: readonly I18nKey[] = ['agent.effort_low', 'agent.effort_medium', 'agent.effort_high'];

/** What the group shows: the model's choices and the one chosen. */
interface Standing { choices: ReturnType<typeof thinkingChoices>; chosen: string | undefined }
const sameStanding = (a: Standing, b: Standing): boolean =>
  a.chosen === b.chosen && a.choices.map(thinkingChoiceKey).join() === b.choices.map(thinkingChoiceKey).join();

/**
 * The thinking effort of the chosen model, for the models that offer one. `held` keeps what stands
 * while a menu's card hangs over the group's place: the card that chose the model covers the fold,
 * so the group arrives or leaves once the card has been put away.
 */
export function EffortControl({ model, held = false, onChange }: { model: string; held?: boolean; onChange: () => void }) {
  const t = useT();
  const settings = useAgentConnection();
  useSyncExternalStore(subscribeCatalog, catalogVersion);
  const caps = modelCapabilities(settings.provider, model, settings.customBaseUrl);
  const live: Standing = { choices: thinkingChoices(caps, settings.provider), chosen: settings.effort[effortKey(settings, model)] };
  const [stood, setStood] = useState(live);
  if (!held && !sameStanding(stood, live)) setStood(live);
  const { choices, chosen } = held ? stood : live;
  const current = choices.findIndex((choice) => thinkingChoiceKey(choice) === chosen) + 1;
  const effort = choices[current - 1]?.effort;
  const label = current === 0 ? t('agent.effort_auto')
    : effort !== undefined ? t(LEVEL_KEYS[effort] ?? 'agent.effort_level', { n: current })
      : t(BUDGET_KEYS[current - 1] ?? 'agent.effort_high');
  return (
    <AnimatePresence initial={false}>
      {choices.length > 0 && (
        <Disclosure key="effort" testId="manage-effort-reveal" spaceAfter={PANEL_GAP}>
          <EffortFields label={label} current={current} count={choices.length}
            onPick={(value) => {
              const choice = choices[value - 1];
              settings.setEffort(choice ? thinkingChoiceKey(choice) : 'auto', model);
              onChange();
            }} />
        </Disclosure>
      )}
    </AnimatePresence>
  );
}

function EffortFields({ label, current, count, onPick }: {
  label: string; current: number; count: number; onPick: (value: number) => void;
}) {
  const t = useT();
  const present = useIsPresent();
  return (
    <div data-testid="manage-effort" aria-hidden={!present || undefined}
      style={GROUP_STYLE}>
      <div style={{ ...LABEL_STYLE, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span>{t('agent.effort_label')}</span><span data-testid="manage-effort-value">{label}</span>
      </div>
      <div data-testid="manage-effort-slider" style={{ display: 'flex' }}>
        <StepSlider label={t('agent.effort_label')} stops={count + 1} value={current} valueText={label} mark={0}
          onPick={(value) => { if (present) onPick(value); }} />
      </div>
      <p style={NOTE_STYLE}><InfoLine>{t('agent.effort_hint')}</InfoLine></p>
    </div>
  );
}
