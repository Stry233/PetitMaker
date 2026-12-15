/*
 * The model's total window, separate history budget and reply cap. Blank fields keep model defaults,
 * shown as the placeholder. A value is filed on Enter or when the field loses focus.
 */
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { catalogVersion, modelCapabilities, subscribeCatalog } from '../../../agent/panel';
import { effortKey, MAX_TOKEN_LIMIT, useAgentConnection, type TokenLimits } from '../../../agent/boot';
import { useT } from '../../../i18n/context';
import { ActionButton } from '../../primitives/ActionButton';
import { ChevronIcon, ChevronRightIcon } from '../../primitives/line-glyphs';
import { ACTIVE, rgbaOf } from '../../design/tokens';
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

const fields = [
  ['context', 'agent.models_context'],
  ['output', 'agent.limits_output'],
  ['input', 'agent.limits_input'],
] as const;

/** Both provider kinds start folded. Placeholders are hints, never values to persist on blur. */
export function AdvancedSettings({ limits, onFile, defaults, prefix, children }: {
  children: ReactNode;
  limits: TokenLimits;
  onFile(next: TokenLimits): void;
  defaults?: TokenLimits;
  prefix: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div style={GROUP_STYLE}>
      <ActionButton data-testid={prefix + '-advanced'} aria-expanded={open} onClick={() => setOpen(!open)}
        fill={rgbaOf(ACTIVE, 0)} hoverFill={ACTIVE}
        style={{ ...LABEL_STYLE, display: 'flex', alignItems: 'center', gap: 6, border: 0, minHeight: 32 }}>
        {open ? <ChevronIcon size={16} /> : <ChevronRightIcon size={16} />}
        {t('agent.limits_label')}
      </ActionButton>
      {open && (
        <>
          {fields.map(([field, label]) => (
            <TokenField key={field} testId={prefix + '-' + field} label={t(label)}
              value={limits[field]} fallback={defaults?.[field]}
              onChange={(n) => {
                const next = { ...limits };
                if (n === null) delete next[field];
                else next[field] = n;
                onFile(next);
              }} />
          ))}
          <p style={NOTE_STYLE}><InfoLine>{t('agent.limits_hint')}</InfoLine></p>
          {children}
        </>
      )}
    </div>
  );
}

function TokenField({ testId, label, value, fallback, onChange }: {
  testId: string; label: string; value: number | undefined; fallback: number | undefined;
  onChange(value: number | null): void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const raw = draft ?? String(value ?? '');
  const parsed = parseTokens(raw);
  const file = () => {
    if (draft === null || Number.isNaN(parsed)) return;
    if ((parsed ?? undefined) !== value) onChange(parsed);
    setDraft(null);
  };
  return (
    <div style={GROUP_STYLE}>
      <span style={NOTE_STYLE}>{label}</span>
      <TextField data-testid={testId} inputMode="numeric" spellCheck={false} autoComplete="off" label={label}
        placeholder={fallback === undefined ? t('agent.limits_auto') : t('agent.limits_model', { n: fallback.toLocaleString() })}
        danger={Number.isNaN(parsed)} value={raw} onChange={setDraft} onEnter={file} onBlur={file} />
    </div>
  );
}

export function LimitsControl({ onChange, children }: { onChange: () => void; children: ReactNode }) {
  const settings = useAgentConnection();
  useSyncExternalStore(subscribeCatalog, catalogVersion);
  const key = effortKey(settings);
  const model = settings.model[settings.provider] ?? '';
  if (!model) return null;
  const caps = modelCapabilities(settings.provider, model, settings.customBaseUrl);
  return (
    <div data-testid="manage-limits" style={{ marginBottom: PANEL_GAP }}>
      <AdvancedSettings key={key} prefix="manage-limit" limits={settings.limits[key] ?? {}}
        defaults={{ ...(caps?.context ? { context: caps.context } : {}), ...(caps?.maxOutput ? { output: caps.maxOutput } : {}) }}
        onFile={(next) => { settings.setLimits(next); onChange(); }}>
        {children}
      </AdvancedSettings>
    </div>
  );
}
