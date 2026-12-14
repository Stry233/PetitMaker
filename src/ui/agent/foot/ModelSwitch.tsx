/*
 * The chat field's model switch: the armed model's name as a quiet chip under the well, opening a
 * menu of the models the connection offers (`agent/connection/model-switch.ts`). A pick arms that
 * model for the next job; the running one keeps the model it launched with.
 */
import { useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { catalogVersion, subscribeCatalog, switchableModels } from '../../../agent/panel';
import { useAgentConnection } from '../../../agent/boot';
import { useT } from '../../../i18n/context';
import { FloatMenu, type FloatMenuItem } from '../../primitives/FloatMenu';
import { ChevronIcon } from '../../primitives/line-glyphs';
import { ActionButton } from '../../primitives/ActionButton';
import { INK, MUTED, ACTIVE, rgbaOf } from '../../design/tokens';
import { radii } from '../../design/styles';
import { prettyModel } from '../connection/pretty-model';
import { text } from '../parts/text';

const CHIP: CSSProperties = {
  ...text.note, display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', minWidth: 0,
  padding: '3px 8px', border: 'none', borderRadius: radii.pill, color: MUTED,
};
const NAME: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 };

export function ModelSwitch({ disabled = false, onSwitched }: { disabled?: boolean; onSwitched?: () => void }) {
  const t = useT();
  const state = useAgentConnection();
  useSyncExternalStore(subscribeCatalog, catalogVersion);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const armed = state.model[state.provider] ?? '';
  const models = switchableModels(state);
  const label = (m: { id: string; label?: string }) => m.label ?? prettyModel(m.id);
  const current = models.find((m) => m.id === armed);
  const items: FloatMenuItem[] = models.map((m) => ({ id: m.id, label: label(m), sub: m.label ? m.id : undefined, text: `${m.id} ${m.label ?? ''}` }));
  if (armed === '' && models.length === 0) return null;
  const face = current ? label(current) : prettyModel(armed);
  return (
    <>
      <ActionButton ref={trigger} data-testid="field-model-switch" aria-label={t('agent.composer_switch_model')}
        aria-haspopup="menu" aria-expanded={open} title={armed} disabled={disabled}
        fill={open ? ACTIVE : rgbaOf(ACTIVE, 0)} hoverFill={rgbaOf(ACTIVE, 0.5)}
        onClick={() => setOpen((o) => !o)} style={CHIP}>
        <span style={{ ...NAME, color: INK }}>{face}</span>
        <ChevronIcon size={12} />
      </ActionButton>
      <FloatMenu
        row={null}
        trigger={{ ref: trigger, align: 'start', gap: 6, minWidth: 220 }}
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        aria-label={t('agent.composer_switch_model')}
        activeId={armed}
        items={items}
        {...(items.length <= 1 ? { note: t('agent.composer_switch_none') } : {})}
        onPick={(id) => {
          setOpen(false);
          if (id !== armed) { state.setModel(id); onSwitched?.(); }
        }}
      />
    </>
  );
}
