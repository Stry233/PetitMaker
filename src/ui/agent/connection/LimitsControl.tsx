/*
 * The armed model's token limits: the most input a job sends (its context window, which sets when
 * the record is compacted) and the most a reply may write. Empty fields fall back to the model's own,
 * shown as the placeholder. A value is filed on Enter or when the field loses focus.
 */
import { useState, useSyncExternalStore } from 'react';
import { catalogVersion, modelCapabilities, subscribeCatalog } from '../../../agent/panel';
import { effortKey, MAX_TOKEN_LIMIT, useAgentConnection, type TokenLimits } from '../../../agent/boot';
import { useT } from '../../../i18n/context';
import { TextField } from '../../primitives/TextField';
import { InfoLine } from '../../primitives/InfoLine';
import { PANEL_GAP } from '../panel-skin';
import { GROUP_STYLE, LABEL_STYLE, NOTE_STYLE } from './setup-parts';

/** `raw` as a token count: digits with optional separators and a k or m suffix. Null for empty, NaN for bad. */
export function parseTokens(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/[,_\s]/g, '');
  if (s === '') return null;
  const m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(s);
  if (!m) return Number.NaN;
  const n = Math.round(Number(m[1]) * (m[2] === 'k' ? 1_000 : m[2] === 'm' ? 1_000_000 : 1));
  return n > 0 && n <= MAX_TOKEN_LIMIT ? n : Number.NaN;
}

const shown = (n: number | undefined): string => (n === undefined ? '' : String(n));

export function LimitsControl({ onChange }: { onChange: () => void }) {
  const t = useT();
  const settings = useAgentConnection();
  useSyncExternalStore(subscribeCatalog, catalogVersion);
  const key = effortKey(settings);
  const model = settings.model[settings.provider] ?? '';
  const caps = modelCapabilities(settings.provider, model, settings.customBaseUrl);
  const stored = settings.limits[key] ?? {};
  // Drafts belong to the model they were typed for; another model starts from its own record.
  const [draft, setDraft] = useState({ key, input: shown(stored.input), output: shown(stored.output) });
  const current = draft.key === key ? draft : { key, input: shown(stored.input), output: shown(stored.output) };
  if (current !== draft) setDraft(current);
  if (model === '') return null;

  const input = parseTokens(current.input);
  const output = parseTokens(current.output);

  function file(field: keyof TokenLimits): void {
    const value = field === 'input' ? input : output;
    if (Number.isNaN(value)) return;
    const next: TokenLimits = { ...stored };
    if (value === null) delete next[field];
    else next[field] = value;
    if (next.input === stored.input && next.output === stored.output) return;
    settings.setLimits(next);
    onChange();
  }

  const placeholder = (n: number | undefined) => (n === undefined ? t('agent.limits_auto') : t('agent.limits_model', { n: n.toLocaleString() }));

  return (
    <div data-testid="manage-limits" style={{ ...GROUP_STYLE, marginBottom: PANEL_GAP }}>
      <div style={LABEL_STYLE}>{t('agent.limits_label')}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ ...GROUP_STYLE, flex: 1, minWidth: 0 }}>
          <span style={NOTE_STYLE}>{t('agent.limits_input')}</span>
          <TextField data-testid="manage-limit-input" inputMode="numeric" spellCheck={false} autoComplete="off"
            label={t('agent.limits_input')} placeholder={placeholder(caps?.context)} danger={Number.isNaN(input)}
            value={current.input} onChange={(v) => setDraft({ ...current, input: v })}
            onEnter={() => file('input')} onBlur={() => file('input')} />
        </div>
        <div style={{ ...GROUP_STYLE, flex: 1, minWidth: 0 }}>
          <span style={NOTE_STYLE}>{t('agent.limits_output')}</span>
          <TextField data-testid="manage-limit-output" inputMode="numeric" spellCheck={false} autoComplete="off"
            label={t('agent.limits_output')} placeholder={placeholder(caps?.maxOutput)} danger={Number.isNaN(output)}
            value={current.output} onChange={(v) => setDraft({ ...current, output: v })}
            onEnter={() => file('output')} onBlur={() => file('output')} />
        </div>
      </div>
      <p style={NOTE_STYLE}><InfoLine>{t('agent.limits_hint')}</InfoLine></p>
    </div>
  );
}
