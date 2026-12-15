/*
 * The custom endpoint's model list: one row per model, folded to its id, unfolding to its
 * optional limits and reasoning levels. Restoring defaults returns to the endpoint's own list.
 * Every edit is written through at once.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { checkCustomModel, type ErrorClass, REASONING_LEVELS, type CustomLevel, type CustomModel, type ReasoningLevel } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { TextField } from '../../primitives/TextField';
import { Switch } from '../../primitives/Switch';
import { Pill } from '../../primitives/Pill';
import { ActionButton } from '../../primitives/ActionButton';
import { ChevronIcon, ChevronRightIcon, PlusIcon, TrashIcon } from '../../primitives/line-glyphs';
import { DANGER_INK, INK, INSET, MUTED, PLATE, TRACK } from '../../design/tokens';
import { cursors, radii } from '../../design/styles';
import { GROUP_STYLE, LABEL_STYLE, NOTE_STYLE } from './setup-parts';
import { AdvancedSettings } from './LimitsControl';
import type { I18nKey } from '../../../i18n/keys';

const CHECK_ERRORS: Partial<Record<ErrorClass, I18nKey>> = {
  model: 'agent.status_err_model', auth: 'agent.status_err_auth', cors: 'agent.status_err_cors',
  quota: 'agent.status_err_quota', 'rate-limit': 'agent.error_rate_limit', network: 'agent.status_err_no_answer',
  account: 'agent.status_err_account', config: 'agent.status_err_config',
};

const ROW: CSSProperties = { border: `1px solid ${TRACK}`, borderRadius: radii.md, background: PLATE, padding: '6px 6px 6px 12px' };
const HEAD: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 };
const ICON_BTN: CSSProperties = {
  width: 28, height: 28, padding: 0, border: 'none', borderRadius: radii.md, background: 'transparent',
  display: 'grid', placeItems: 'center', color: MUTED, cursor: cursors.clickable, flex: 'none',
};
const PAIR: CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-end' };
const SELECT: CSSProperties = {
  flex: 1, minWidth: 0, height: 34, padding: '0 8px', borderRadius: radii.md, border: `1px solid ${TRACK}`,
  background: INSET, color: INK, font: 'inherit', cursor: cursors.clickable,
};
/** The default reasoning levels a new list of them starts from. */
const STARTER: CustomLevel[] = [{ level: 'low' }, { level: 'medium' }, { level: 'high' }];

interface Props {
  models: readonly CustomModel[];
  /** Whether the list is the user's own rather than what the endpoint lists. */
  customized: boolean;
  onChange(models: CustomModel[]): void;
  renderEffort(id: string): ReactNode;
  fetching: boolean;
  onFetch(): void;
  onRestore(): void;
}

export function CustomModelList({ models, customized, onChange, renderEffort, fetching, onFetch, onRestore }: Props) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState('');

  const put = (i: number, next: CustomModel) => onChange(models.map((m, j) => (j === i ? next : m)));
  const drop = (i: number) => onChange(models.filter((_, j) => j !== i));
  const pending = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<ErrorClass | null>(null);
  const id = adding.trim();
  const canAdd = !fetching && !checking && !!id && !models.some((m) => m.id === id);
  // The list remounts on endpoint or credential changes. Ignore late replies and merge with
  // the latest rows so edits made during the probe survive.
  useLayoutEffect(() => {
    if (fetching) {
      pending.current?.abort();
      pending.current = null;
      setChecking(false);
    }
    return () => pending.current?.abort();
  }, [fetching]);
  const latest = useRef({ models, onChange });
  useLayoutEffect(() => { latest.current = { models, onChange }; }, [models, onChange]);
  const add = async () => {
    if (!canAdd || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setChecking(true);
    setFailure(null);
    const error = await checkCustomModel(id, request.signal);
    if (request.signal.aborted) return;
    pending.current = null;
    setChecking(false);
    if (error) { setFailure(error); return; }
    const current = latest.current;
    if (!current.models.some((m) => m.id === id)) current.onChange([...current.models, { id }]);
    setAdding('');
    setOpen(id);
  };

  return (
    <div data-testid="custom-models" style={GROUP_STYLE}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span style={LABEL_STYLE}>{t('agent.models_config')}</span>
        {customized && <span style={NOTE_STYLE}>{t('agent.models_customized')}</span>}
        {customized && (
          <ActionButton data-testid="custom-models-restore" onClick={onRestore}
            style={{ ...NOTE_STYLE, background: 'none', border: 'none', textDecoration: 'underline', cursor: cursors.clickable }}>
            {t('agent.models_restore')}
          </ActionButton>
        )}
        <span style={{ flex: 1 }} />
        <Pill on="plate" variant="quiet" data-testid="custom-models-fetch" disabled={fetching || checking} onClick={onFetch}>
          {t('agent.models_fetch')}
        </Pill>
      </div>

      {models.map((m, i) => (
        <ModelRow key={m.id} model={m} open={open === m.id} effort={open === m.id && renderEffort(m.id)}
          onToggle={() => setOpen(open === m.id ? null : m.id)}
          onChange={(next) => { put(i, next); if (open === m.id && next.id !== m.id) setOpen(next.id); }}
          onRemove={() => drop(i)} taken={(id) => models.some((o, j) => j !== i && o.id === id)} />
      ))}

      <div style={PAIR}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField data-testid="custom-models-add-input" spellCheck={false} autoComplete="off"
            label={t('agent.models_add_placeholder')} placeholder={t('agent.models_add_placeholder')}
            value={adding} disabled={checking} danger={!!failure}
            onChange={(value) => { setAdding(value); setFailure(null); }} onEnter={add} />
        </div>
        <Pill on="plate" variant="quiet" data-testid="custom-models-add" disabled={!canAdd} onClick={add}>
          {checking ? t('agent.setup_row_checking') : <><PlusIcon size={14} />{t('agent.models_add')}</>}
        </Pill>
      </div>
      {failure && <p role="alert" style={{ ...NOTE_STYLE, color: DANGER_INK }}>
        {t(CHECK_ERRORS[failure] ?? 'agent.request_wait_failed')}
      </p>}
    </div>
  );
}

function ModelRow({ model, open, onToggle, onChange, onRemove, taken, effort }: {
  effort: ReactNode;
  model: CustomModel; open: boolean; onToggle(): void; onChange(m: CustomModel): void; onRemove(): void; taken(id: string): boolean;
}) {
  const t = useT();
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
          <ActionButton style={ICON_BTN} aria-label={t('agent.models_collapse')} onClick={onToggle}><ChevronIcon size={16} /></ActionButton>
          <ActionButton data-testid="custom-model-remove" style={ICON_BTN} aria-label={t('agent.models_remove')} onClick={onRemove}><TrashIcon size={16} /></ActionButton>
        </div>
      ) : (
        <div style={HEAD}>
          <ActionButton data-testid="custom-model-open" onClick={onToggle}
            style={{ ...HEAD, flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: cursors.clickable, font: 'inherit', textAlign: 'left' }}>
            <span style={{ flex: 1, minWidth: 0, color: INK, overflowWrap: 'anywhere' }}>{model.id}</span>
            <span style={{ color: MUTED, display: 'grid' }}><ChevronRightIcon size={16} /></span>
          </ActionButton>
          <ActionButton data-testid="custom-model-remove" style={ICON_BTN} aria-label={t('agent.models_remove')} onClick={onRemove}><TrashIcon size={16} /></ActionButton>
        </div>
      )}
      {open && <ModelDetail model={model} onChange={onChange} effort={effort} />}
    </div>
  );
}

function ModelDetail({ model, onChange, effort }: { model: CustomModel; onChange(m: CustomModel): void; effort: ReactNode }) {
  const t = useT();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 6px 6px 0' }}>
      <div data-testid="custom-model-api-name" style={{ ...NOTE_STYLE, display: 'flex', gap: 8, minWidth: 0 }}>
        <span style={{ flex: 'none' }}>{t('agent.models_api_name')}</span>
        <span style={{ color: INK, overflowWrap: 'anywhere' }}>{model.name ?? model.id}</span>
      </div>
      <AdvancedSettings prefix="custom-model"
        limits={{
          ...(model.context !== undefined ? { context: model.context } : {}),
          ...(model.maxInput !== undefined ? { input: model.maxInput } : {}),
          ...(model.maxOutput !== undefined ? { output: model.maxOutput } : {}),
        }}
        onFile={({ context, input, output }) => {
          const { context: _ctx, maxInput: _in, maxOutput: _out, ...rest } = model;
          onChange({
            ...rest,
            ...(context !== undefined ? { context } : {}),
            ...(input !== undefined ? { maxInput: input } : {}),
            ...(output !== undefined ? { maxOutput: output } : {}),
          });
        }}>
        <ReasoningLevels model={model} onChange={onChange} />
        {effort}
      </AdvancedSettings>
    </div>
  );
}

/** Custom API level mappings and the selected effort share the same per-model disclosure. */
function ReasoningLevels({ model, onChange }: { model: CustomModel; onChange(m: CustomModel): void }) {
  const t = useT();
  const reasoning = model.reasoning ?? { on: false, levels: [] };
  const levels = reasoning.levels;
  const setReasoning = (next: { on: boolean; levels: CustomLevel[] }) => onChange({ ...model, reasoning: next });
  const setLevel = (i: number, next: CustomLevel) => setReasoning({ ...reasoning, levels: levels.map((l, j) => (j === i ? next : l)) });
  const unused = REASONING_LEVELS.filter((l) => !levels.some((x) => x.level === l));

  return (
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
              <ActionButton style={ICON_BTN} aria-label={t('agent.models_level_remove')}
                onClick={() => setReasoning({ ...reasoning, levels: levels.filter((_, j) => j !== i) })}>
                <TrashIcon size={16} />
              </ActionButton>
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
  );
}
