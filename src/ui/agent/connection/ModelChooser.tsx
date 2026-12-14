/*
 * The window "Get available models" opens: what the endpoint lists, each with a box, the ones
 * already in the list ticked. Saving makes the ticked ones the list, keeping the settings of those it
 * already held. A long id shows whole in a bubble when it is pointed at or focused.
 */
import { useMemo, useState, type CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import { ModalShell } from '../../primitives/ModalShell';
import { WindowBody, WindowFooter, WindowHeader, windowFrame } from '../../primitives/Window';
import { ActionButton } from '../../primitives/ActionButton';
import { TextField } from '../../primitives/TextField';
import { Spinner } from '../../primitives/Spinner';
import { CheckIcon } from '../../primitives/line-glyphs';
import { INK, INSET, MUTED, TRACK } from '../../design/tokens';
import { cursors } from '../../design/styles';
import { NOTE_STYLE } from './setup-parts';
import { FullName } from './FullName';

const CARD: CSSProperties = { ...windowFrame, gap: 12 };
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px', cursor: cursors.clickable, minWidth: 0 };
const BOX: CSSProperties = {
  width: 18, height: 18, borderRadius: 4, border: `1px solid ${TRACK}`, background: INSET, color: INK,
  display: 'grid', placeItems: 'center', flex: 'none',
};
const NAME: CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 13, color: INK };

interface Props {
  open: boolean;
  /** What the endpoint lists. */
  listed: readonly string[];
  /** The ids the list holds now, ticked as the window opens. */
  chosen: readonly string[];
  listing: boolean;
  onRefresh(): void;
  onSave(ids: string[]): void;
  onClose(): void;
}

export function ModelChooser({ open, listed, chosen, listing, onRefresh, onSave, onClose }: Props) {
  const t = useT();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(chosen));
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  // Each opening starts from the list as it stands.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setTicked(new Set(chosen)); setQuery(''); }
  }

  // Ids the list holds that the endpoint no longer lists stay offered, so a save keeps them unless untick.
  const all = useMemo(() => [...new Set([...listed, ...chosen])], [listed, chosen]);
  const q = query.trim().toLowerCase();
  const shown = q === '' ? all : all.filter((id) => id.toLowerCase().includes(q));
  const allShownTicked = shown.length > 0 && shown.every((id) => ticked.has(id));

  const toggle = (id: string) => setTicked((now) => {
    const next = new Set(now);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleShown = () => setTicked((now) => {
    const next = new Set(now);
    for (const id of shown) if (allShownTicked) next.delete(id); else next.add(id);
    return next;
  });

  const title = t('agent.models_choose_title');
  return (
    <ModalShell open={open} onClose={onClose} size="confirm" width={460} ariaLabel={title} cardStyle={CARD} testId="model-chooser">
      <WindowHeader title={title} reserve close={{ label: t('hint.close'), onPress: onClose }} />
      <p style={{ ...NOTE_STYLE, padding: 0 }}>{t('agent.models_choose_intro')}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField data-testid="model-chooser-search" spellCheck={false} autoComplete="off" label={t('agent.models_choose_search')}
            placeholder={t('agent.models_choose_search')} value={query} onChange={setQuery} />
        </div>
        <ActionButton appearance="secondary" data-testid="model-chooser-all" disabled={shown.length === 0} onClick={toggleShown}>
          {t(allShownTicked ? 'agent.models_choose_none' : 'agent.models_choose_all')}
        </ActionButton>
      </div>
      <WindowBody data-testid="model-chooser-list" style={{ minHeight: 120 }}>
        {listing && all.length === 0 && <div style={{ display: 'grid', placeItems: 'center', padding: 24 }}><Spinner size={16} color={INK} /></div>}
        {!listing && shown.length === 0 && (
          <p style={{ ...NOTE_STYLE, textAlign: 'center', padding: 16 }}>{t(all.length === 0 ? 'agent.setup_models_unavailable' : 'agent.setup_model_no_matches')}</p>
        )}
        {shown.map((id) => {
          const on = ticked.has(id);
          return (
            <div key={id} role="checkbox" aria-checked={on} tabIndex={0} data-testid="model-chooser-row" data-model={id} style={ROW}
              onClick={() => toggle(id)}
              onFocus={() => setFocused(id)} onBlur={() => setFocused((f) => (f === id ? null : f))}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(id); } }}>
              <span style={BOX}>{on && <CheckIcon size={13} />}</span>
              <FullName text={id} style={NAME} focused={focused === id} />
            </div>
          );
        })}
      </WindowBody>
      <WindowFooter
        tertiary={<span style={{ ...NOTE_STYLE, color: MUTED }}>{t('agent.models_choose_count', { n: ticked.size })}</span>}
        cancel={<ActionButton appearance="secondary" data-testid="model-chooser-refresh" disabled={listing} onClick={onRefresh}>{t('agent.models_choose_refresh')}</ActionButton>}
        primary={<ActionButton appearance="primary" data-testid="model-chooser-save" onClick={() => onSave(all.filter((id) => ticked.has(id)))}>{t('agent.models_choose_save')}</ActionButton>}
      />
    </ModalShell>
  );
}
