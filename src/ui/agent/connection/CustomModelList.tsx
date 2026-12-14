/*
 * The custom endpoint's model list: one row per model, folded to its id and name, unfolding to its
 * context window, reply cap, input types and reasoning levels. "Get models" adds what the endpoint
 * lists that the list lacks; "Restore default" drops the list, returning to what the endpoint lists.
 * Every edit is written through at once.
 */
import { useState, type CSSProperties } from 'react';
import { customLabel, REASONING_LEVELS, type CustomLevel, type CustomModel, type ReasoningLevel } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { TextField } from '../../primitives/TextField';
import { Switch } from '../../primitives/Switch';
import { Pill } from '../../primitives/Pill';
import { InfoLine } from '../../primitives/InfoLine';
import { ActionButton } from '../../primitives/ActionButton';
import { ChevronIcon, ChevronRightIcon, PlusIcon, TrashIcon, CheckIcon } from '../../primitives/line-glyphs';
import { INK, INSET, MUTED, PLATE, TRACK } from '../../design/tokens';
import { cursors, radii } from '../../design/styles';
import { GROUP_STYLE, LABEL_STYLE, NOTE_STYLE } from './setup-parts';
import { parseTokens } from './LimitsControl';
import { FullName } from './FullName';

const ROW: CSSProperties = { border: `1px solid ${TRACK}`, borderRadius: radii.md, background: PLATE, padding: '6px 6px 6px 12px' };
const HEAD: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 };
const ICON_BTN: CSSProperties = {
  width: 28, height: 28, padding: 0, border: 'none', borderRadius: radii.md, background: 'transparent',
  display: 'grid', placeItems: 'center', color: MUTED, cursor: cursors.clickable, flex: 'none',
};
const PAIR: CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-end' };
const HALF: CSSProperties = { ...GROUP_STYLE, flex: 1, minWidth: 0 };
const SELECT: CSSProperties = {
  flex: 1, minWidth: 0, height: 34, padding: '0 8px', borderRadius: radii.md, border: `1px solid ${TRACK}`,
  background: INSET, color: INK, font: 'inherit', cursor: cursors.clickable,
};
const CHECK: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: cursors.clickable, color: INK };
const BOX: CSSProperties = {
  width: 18, height: 18, borderRadius: 4, border: `1px solid ${TRACK}`, display: 'grid', placeItems: 'center',
  background: INSET, color: INK, padding: 0, cursor: cursors.clickable,
};

const shown = (n: number | undefined): string => (n === undefined ? '' : n >= 1_000_000 && n % 1_000_000 === 0 ? `${n / 1_000_000}M` : n >= 1000 && n % 1000 === 0 ? `${n / 1000}K` : String(n));

/** The default reasoning levels a new list of them starts from. */
const STARTER: CustomLevel[] = [{ level: 'low' }, { level: 'medium' }, { level: 'high' }];

interface Props {
  models: readonly CustomModel[];
  /** Whether the list is the user's own rather than what the endpoint lists. */
  customized: boolean;
  onChange(models: CustomModel[]): void;
  onFetch(): void;
  onRestore(): void;
}

export function CustomModelList({ models, customized, onChange, onFetch, onRestore }: Props) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState('');

  const put = (i: number, next: CustomModel) => onChange(models.map((m, j) => (j === i ? next : m)));
  const drop = (i: number) => onChange(models.filter((_, j) => j !== i));
  const add = () => {
    const id = adding.trim();
    if (id === '' || models.some((m) => m.id === id)) return;
    onChange([...models, { id }]);
    setAdding('');
    setOpen(id);
  };

  return (
    <div data-testid="custom-models" style={GROUP_STYLE}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={LABEL_STYLE}>{t('agent.setup_manage_model')}</span>
        {customized && <span style={NOTE_STYLE}>{t('agent.models_customized')}</span>}
        {customized && (
          <button type="button" data-testid="custom-models-restore" onClick={onRestore}
            style={{ ...NOTE_STYLE, background: 'none', border: 'none', textDecoration: 'underline', cursor: cursors.clickable }}>
            {t('agent.models_restore')}
          </button>
        )}
        <span style={{ flex: 1 }} />
        <Pill on="plate" variant="quiet" data-testid="custom-models-fetch" onClick={onFetch}>
          {t('agent.models_fetch')}
        </Pill>
      </div>

      {models.map((m, i) => (
        <ModelRow key={m.id} model={m} open={open === m.id}
          onToggle={() => setOpen(open === m.id ? null : m.id)}
          onChange={(next) => { put(i, next); if (open === m.id && next.id !== m.id) setOpen(next.id); }}
          onRemove={() => drop(i)} taken={(id) => models.some((o, j) => j !== i && o.id === id)} />
      ))}

      <div style={PAIR}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField data-testid="custom-models-add-input" spellCheck={false} autoComplete="off"
            label={t('agent.models_add_placeholder')} placeholder={t('agent.models_add_placeholder')}
            value={adding} onChange={setAdding} onEnter={add} />
        </div>
        <Pill on="plate" variant="quiet" data-testid="custom-models-add" disabled={adding.trim() === ''} onClick={add}>
          <PlusIcon size={14} />{t('agent.models_add')}
        </Pill>
      </div>
      <p style={NOTE_STYLE}><InfoLine>{t(models.length === 0 ? 'agent.models_empty' : 'agent.models_hint')}</InfoLine></p>
    </div>
  );
}

function ModelRow({ model, open, onToggle, onChange, onRemove, taken }: {
  model: CustomModel; open: boolean; onToggle(): void; onChange(m: CustomModel): void; onRemove(): void; taken(id: string): boolean;
}) {
  const t = useT();
  const [focused, setFocused] = useState(false);
  const [id, setId] = useState(model.id);
  if (!open && id !== model.id) setId(model.id);
  const fileId = () => {
    const next = id.trim();
    if (next === '' || taken(next)) { setId(model.id); return; }
    if (next !== model.id) onChange({ ...model, id: next });
  };

  return (
    <div data-testid="custom-model-row" data-model={model.id} style={ROW}>
      {open ? (
        <div style={{ ...HEAD, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextField data-testid="custom-model-id" spellCheck={false} autoComplete="off" label={t('agent.models_id')}
              placeholder={t('agent.models_id')} value={id} danger={id.trim() === '' || taken(id.trim())}
              onChange={setId} onEnter={fileId} onBlur={fileId} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextField data-testid="custom-model-note" spellCheck={false} autoComplete="off" label={t('agent.models_note')}
              placeholder={model.name ?? t('agent.models_note')} value={model.note ?? ''}
              onChange={(v) => onChange(v === '' ? withoutKey(model, 'note') : { ...model, note: v })} />
          </div>
          <button type="button" style={ICON_BTN} aria-label={t('agent.models_collapse')} onClick={onToggle}><ChevronIcon size={16} /></button>
          <button type="button" data-testid="custom-model-remove" style={ICON_BTN} aria-label={t('agent.models_remove')} onClick={onRemove}><TrashIcon size={16} /></button>
        </div>
      ) : (
        <div style={HEAD}>
          <button type="button" data-testid="custom-model-open" onClick={onToggle}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            style={{ ...HEAD, flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: cursors.clickable, font: 'inherit', textAlign: 'left' }}>
            <FullName text={model.id} style={{ color: INK }} focused={focused} />
            {customLabel(model) && <FullName text={customLabel(model)!} style={{ color: MUTED }} focused={focused} />}
            <span style={{ color: MUTED, display: 'grid' }}><ChevronRightIcon size={16} /></span>
          </button>
          <button type="button" data-testid="custom-model-remove" style={ICON_BTN} aria-label={t('agent.models_remove')} onClick={onRemove}><TrashIcon size={16} /></button>
        </div>
      )}
      {open && <ModelDetail model={model} onChange={onChange} />}
    </div>
  );
}

function withoutKey<K extends keyof CustomModel>(m: CustomModel, key: K): CustomModel {
  const { [key]: _drop, ...rest } = m;
  return rest as CustomModel;
}

function TokenField({ testId, label, value, onFile }: { testId: string; label: string; value: number | undefined; onFile(n: number | undefined): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? shown(value);
  const parsed = parseTokens(text);
  const file = () => {
    if (Number.isNaN(parsed)) return;
    onFile(parsed ?? undefined);
    setDraft(null);
  };
  return (
    <div style={HALF}>
      <span style={NOTE_STYLE}>{label}</span>
      <TextField data-testid={testId} inputMode="numeric" spellCheck={false} autoComplete="off" label={label}
        placeholder="—" danger={Number.isNaN(parsed)} value={text} onChange={setDraft} onEnter={file} onBlur={file} />
    </div>
  );
}

function ModelDetail({ model, onChange }: { model: CustomModel; onChange(m: CustomModel): void }) {
  const t = useT();
  const reasoning = model.reasoning ?? { on: false, levels: [] };
  const levels = reasoning.levels;
  const setReasoning = (next: { on: boolean; levels: CustomLevel[] }) => onChange({ ...model, reasoning: next });
  const setLevel = (i: number, next: CustomLevel) => setReasoning({ ...reasoning, levels: levels.map((l, j) => (j === i ? next : l)) });
  const unused = REASONING_LEVELS.filter((l) => !levels.some((x) => x.level === l));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 6px 6px 0' }}>
      <div data-testid="custom-model-api-name" style={{ ...NOTE_STYLE, display: 'flex', gap: 8, minWidth: 0 }}>
        <span style={{ flex: 'none' }}>{t('agent.models_api_name')}</span>
        <FullName text={model.name ?? model.id} style={{ color: INK }} />
      </div>
      <div style={PAIR}>
        <TokenField testId="custom-model-context" label={t('agent.models_context')} value={model.context}
          onFile={(n) => onChange(n === undefined ? withoutKey(model, 'context') : { ...model, context: n })} />
        <TokenField testId="custom-model-output" label={t('agent.models_output')} value={model.maxOutput}
          onFile={(n) => onChange(n === undefined ? withoutKey(model, 'maxOutput') : { ...model, maxOutput: n })} />
      </div>

      <div style={GROUP_STYLE}>
        <span style={NOTE_STYLE}>{t('agent.models_input')}</span>
        <div style={{ display: 'flex', gap: 20 }}>
          <span style={CHECK}><span style={{ ...BOX, opacity: 0.6 }}><CheckIcon size={13} /></span>{t('agent.models_input_text')}</span>
          <label style={CHECK}>
            <button type="button" role="checkbox" aria-checked={model.image === true} data-testid="custom-model-image" style={BOX}
              onClick={() => onChange(model.image ? withoutKey(model, 'image') : { ...model, image: true })}>
              {model.image && <CheckIcon size={13} />}
            </button>
            {t('agent.models_input_image')}
          </label>
        </div>
      </div>

      <div style={GROUP_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={NOTE_STYLE}>{t('agent.models_reasoning')}</span>
          <Switch on={reasoning.on} label={t('agent.models_reasoning')}
            onClick={() => setReasoning({ on: !reasoning.on, levels: !reasoning.on && levels.length === 0 ? STARTER : levels })} />
        </div>
        {reasoning.on && (
          <>
            <div style={PAIR}>
              <span style={{ ...NOTE_STYLE, flex: 1 }}>{t('agent.models_level')}</span>
              <span style={{ ...NOTE_STYLE, flex: 1 }}>{t('agent.models_level_value')}</span>
              <span style={{ width: 28 }} />
            </div>
            {levels.map((l, i) => (
              <div key={`${l.level}-${i}`} data-testid="custom-model-level" style={{ ...PAIR, alignItems: 'center' }}>
                <select aria-label={t('agent.models_level')} style={SELECT} value={l.level}
                  onChange={(e) => setLevel(i, { ...l, level: e.target.value as ReasoningLevel })}>
                  {REASONING_LEVELS.filter((x) => x === l.level || !levels.some((o) => o.level === x)).map((x) => (
                    <option key={x} value={x}>{x}</option>
                  ))}
                </select>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <TextField spellCheck={false} autoComplete="off" label={t('agent.models_level_value')}
                    placeholder={l.level === 'off' ? t('agent.models_level_off') : l.level} value={l.value ?? ''}
                    onChange={(v) => setLevel(i, v === '' ? { level: l.level } : { level: l.level, value: v })} />
                </div>
                <button type="button" style={ICON_BTN} aria-label={t('agent.models_level_remove')}
                  onClick={() => setReasoning({ ...reasoning, levels: levels.filter((_, j) => j !== i) })}>
                  <TrashIcon size={16} />
                </button>
              </div>
            ))}
            <div>
              <ActionButton data-testid="custom-model-level-add" disabled={unused.length === 0}
                onClick={() => setReasoning({ ...reasoning, levels: [...levels, { level: unused[0]! }] })}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', border: `1px solid ${TRACK}`, borderRadius: radii.md, background: PLATE, color: INK }}>
                <PlusIcon size={14} />{t('agent.models_level_add')}
              </ActionButton>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
