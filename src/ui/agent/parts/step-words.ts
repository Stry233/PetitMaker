import { useMemo } from 'react';
import { describeToolSubject, describeWorkSubject, toolVerbKey, workTools, type OpRow } from '../../../agent/panel';
import { localizedName, useLocale, useT } from '../../../i18n/context';
import { joinList } from '../../../i18n/locale-info';
import { getRecordedItem } from '../../../state/catalog/catalog';
import { figureParts, outcomeKey, type StepRun } from '../derive/steps';

export interface StepWords {
  /** What the tool does, as a phrase. */
  verb(name: string): string;
  /** What a call works on, by name; empty where it names nothing. Its place shows on the map, never in words. */
  target(op: Pick<OpRow, 'name' | 'input' | 'detail'>): string;
  /** A run's name: its step, and how many times where it repeats; one step of several calls is named
   *  by the two kinds of edit that changed most and how many more kinds it made. */
  name(run: Pick<StepRun, 'name' | 'ops'>): string;
  /** What came of a run: how it failed, or what it changed; empty where there is nothing to state. */
  came(run: StepRun): string;
  /** Facts as one run of words. */
  join(parts: readonly string[]): string;
}

/** The words every step is named by, in the interface language. */
export function useStepWords(): StepWords {
  const t = useT();
  const locale = useLocale();
  return useMemo(() => {
    const join = (parts: readonly string[]): string => joinList(locale, parts.filter((part) => part !== ''), { conjunction: false });
    const verb = (name: string): string => t(toolVerbKey(name));
    /** The first two of a list as the language joins names, and how many more there are. */
    const leading = (list: readonly string[]): string => (list.length > 2 ? `${join(list.slice(0, 2))} +${list.length - 2}` : join(list));
    const catalog = (id: string): string | undefined => { const item = getRecordedItem(id); return item ? localizedName(item.name, locale) : undefined; };
    return {
      verb,
      target: (op) => {
        // What a step of several calls worked on is read from what its calls did, never from its arguments.
        if (op.detail?.work) return leading(describeWorkSubject(op.detail.work, { catalog }));
        return op.input ? describeToolSubject({ name: op.name, input: op.input }, t, { catalog, object: () => undefined }) ?? '' : '';
      },
      name: (run) => {
        if (run.ops.length > 1) return t('agent.step_repeated', { step: verb(run.name), n: run.ops.length });
        const tools = workTools(run.ops[0]?.detail?.work);
        return tools.length < 2 ? verb(run.name) : leading(tools.map(verb));
      },
      came: (run) => {
        const outcome = outcomeKey(run.ops[run.ops.length - 1]!);
        return join([...figureParts(run, t), outcome ? t(outcome) : '']);
      },
      join,
    };
  }, [t, locale]);
}
