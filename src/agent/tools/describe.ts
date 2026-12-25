/** What a call names and how much it does, in the interface language and never by place. */
import { displayAgentText, toolVerbKey } from './labels';
import type { ToolCall } from './spec';
import type { FlatDefault } from './geometry';
import { TOOL_DEFAULTS, defaultRoadId } from './defaults';
import { givenActionArgs } from './defs/app-actions';
import { quotedText, withoutQuoteMarks } from './feedback';
import { isToolName, type ToolName } from './names';
import type { Translate } from '../../i18n/keys';
import type { Infer } from './schema';
import type { TOOLS } from './registry';
import type { CommandArg, CommandInfo } from '../../editor/commands/run';
import type { StepWork } from '../core/types';

type In = Record<string, unknown>;
/** One tool's arguments as its schema declares them. A described call may be one the schema later
 *  refuses, so every field may be absent and the describer still guards what it prints. */
type Args<N extends ToolName> = Partial<Infer<(typeof TOOLS)[N]['input']>>;
/** How a describer sets down text a call chose, cut to `most` characters: on one line, and in a question in the reader's quotation marks. */
type Words = (text: string, most: number) => string;
type Describer<N extends ToolName> = (input: Args<N>, t: Translate, names: DescribeNames, words: Words) => string;

interface DescribeNames {
  catalog(id: string): string | undefined;
  object(id: string): string | undefined;
  /** The command an app action's id names, where the caller holds the commands. */
  action?(id: string): Pick<CommandInfo, 'labelKey' | 'args' | 'discardsHistory' | 'leftMapKept'> | undefined;
  /** How many cells of the map a call's shape covers, where the caller holds the map. */
  cells?(input: Record<string, unknown>, flatDefault: FlatDefault): number;
}
const NO_NAMES: DescribeNames = { catalog: () => undefined, object: () => undefined };
const itemName = (id: unknown, t: Translate, names: DescribeNames): string => names.catalog(String(id)) ?? t('agent.object_name');

/** A number to print; an absent or malformed field reads as NaN, which drops the whole line. */
const n = (v: unknown): number => Number(v);

/** The most a question shows of one value a call chose, in characters. */
const ACTION_VALUE_CHARS = 200;
/** The most a question shows of a label a call chose, in characters. */
const LABEL_CHARS = 90;

/** Text a call chose as a step's name shows it: on one line and cut. */
const plainWords: Words = (text, most) => quotedText(text, most, true);

/** Text a call chose as a question repeats it: on one line, cut, and inside the reader's quotation marks, holding none of its own. */
const askedWords = (t: Translate): Words => (text, most) => t('agent.dc_quoted', { text: withoutQuoteMarks(quotedText(text, most, true)) });

/** A label a call chose, nothing where the call gave none. */
const chosenLabel = (label: unknown, words: Words): string => (typeof label === 'string' && label.trim() ? words(label, LABEL_CHARS) : '');

/** One app-action value as the interface words it: a switch as on or off, a choice by its label. */
function actionValue(arg: CommandArg, value: unknown, t: Translate, words: Words): string {
  if (typeof value === 'boolean') return t(value ? 'agent.dc_on' : 'agent.dc_off');
  const label = arg.kind === 'enum' ? arg.labels?.[String(value)] : undefined;
  if (label) return t(label);
  // A value the call chose, or the name the user gave what it names, never stands as lines of its own or as the question's words.
  const chosen = (arg.kind === 'string' ? arg.shown?.(String(value)) : undefined) ?? value;
  return typeof chosen === 'string' ? words(chosen, ACTION_VALUE_CHARS) : String(chosen);
}

/** The first two names of a list, and how many more there are. */
const firstNames = (list: readonly string[]): string => (list.length > 2 ? `${list.slice(0, 2).join(', ')} +${list.length - 2}` : list.join(', '));
const catalogNames = (ids: readonly unknown[] | undefined, names: DescribeNames): string =>
  firstNames((ids ?? []).flatMap((id) => names.catalog(String(id)) ?? []));

/** The things a call names, per tool, and never where: an item, a helper's task, the plan's stages. */
const SUBJECTS: { [N in ToolName]?: Describer<N> } = {
  place_object: (i, _t, names) => names.catalog(String(i.catalogId)) ?? '',
  build_road: (i, _t, names) => names.catalog(String(i.catalogId ?? defaultRoadId())) ?? '',
  scatter_objects: (i, _t, names) => catalogNames(i.catalogIds, names),
  remove_object: (i, _t, names) => (i.objectId !== undefined && !i.ids?.length && !i.catalogIds?.length
    ? names.object(String(i.objectId)) ?? '' : catalogNames(i.catalogIds, names)),
  rotate_object: (i, _t, names) => names.object(String(i.objectId)) ?? '',
  replace_objects: (i, t, names) => t('agent.dc_replace', {
    from: itemName(String(i.from ?? ''), t, names),
    to: itemName(String(i.to ?? ''), t, names),
  }),
  run_app_action: (i, t, names, words) => {
    const action = names.action?.(String(i.id));
    if (!action) return '';
    const given = givenActionArgs(i) as In;
    // A command's only argument, those it cannot run without and those that name a stored thing say what
    // it does; other optional ones are read in the window it opens.
    const telling = action.args.length === 1 ? action.args
      : action.args.filter((arg) => !arg.optional || (arg.kind === 'string' && arg.shown !== undefined));
    const values = telling.filter((arg) => given[arg.name] !== undefined).map((arg) => actionValue(arg, given[arg.name], t, words));
    return values.length > 0 ? t('agent.dc_app_action', { what: t(action.labelKey), value: values.join(', ') }) : t(action.labelKey);
  },
  undo: (i, t) => t('agent.dc_steps', { n: n(i.steps) || TOOL_DEFAULTS.historySteps }),
  redo: (i, t) => t('agent.dc_steps', { n: n(i.steps) || TOOL_DEFAULTS.historySteps }),
  delegate_task: (i, _t, _names, words) => chosenLabel(i.label ?? (i as { task?: unknown }).task, words),
  update_plan: (i, t, _names, words) => {
    const stages = Array.isArray(i.stages) ? i.stages : undefined;
    if (!stages || stages.length === 0) return '';
    const labels = stages.map((s) => chosenLabel(s.label, words)).filter(Boolean);
    const list = labels.slice(0, 3).join(', ') + (labels.length > 3 ? ` +${labels.length - 3}` : '');
    return t('agent.dc_plan', { n: labels.length, list });
  },
};

/** A count as the interface words it; nothing where the call states none. */
const counted = (key: 'units.cells' | 'units.objects', count: number, t: Translate): string => (count > 0 ? t(key, { n: count }) : '');
const area: Describer<ToolName> = (i, t, names) => counted('units.cells', names.cells?.(i as In, 'rect') ?? 0, t);
const course: Describer<ToolName> = (i, t, names) => counted('units.cells', names.cells?.(i as In, 'line') ?? 0, t);

/** How much a call does, per tool: the cells its shape covers on the map, or the things it counts. */
const SIZES: { [N in ToolName]?: Describer<N> } = {
  set_annotation: area,
  paint_terrain: area,
  erase_terrain: area,
  clear_area: area,
  mirror_area: area,
  place_set: area,
  sink_pool: area,
  raise_platform: area,
  sculpt_wall: area,
  copy_area: area,
  delegate_task: area,
  lay_route: course,
  build_road: course,
  scatter_objects: (i, t) => counted('units.objects', n(i.count), t),
  remove_object: (i, t) => counted('units.objects', i.ids?.length ?? 0, t),
};

/** What a call leaves behind, per tool, where an app action opens the map with a new history: the map
 *  that was open, kept in Maps with its undo history, or that history, which nothing brings back. */
const COSTS: { [N in ToolName]?: Describer<N> } = {
  run_app_action: (i, t, names) => {
    const action = names.action?.(String(i.id));
    return action?.discardsHistory ? t(action.leftMapKept ? 'agent.dc_left_map_kept' : 'agent.dc_history_discarded') : '';
  },
};

/** One table's words for a call; undefined where the tool has no row, says nothing or its arguments do not read. */
function said(
  table: { [N in ToolName]?: Describer<N> }, call: Pick<ToolCall, 'name' | 'input'>, t: Translate, names: DescribeNames, words: Words,
): string | undefined {
  const d = isToolName(call.name) ? table[call.name] as Describer<ToolName> | undefined : undefined;
  if (!d) return undefined;
  try {
    const detail = d((call.input ?? {}) as Args<ToolName>, t, names, words);
    return detail === '' || /NaN|Infinity|undefined/.test(detail) ? undefined : displayAgentText(detail, t);
  } catch {
    return undefined;
  }
}

/** What a call works on by name alone, for a reader who sees the place on the map: no coordinate, box,
 *  zone number or size is printed. Undefined where the call names nothing. */
export function describeToolSubject(call: Pick<ToolCall, 'name' | 'input'>, t: Translate, names: DescribeNames = NO_NAMES): string | undefined {
  return said(SUBJECTS, call, t, names, plainWords);
}

/** The things the edits of one step named between them, each by name and once, for the caller to
 *  join as its language lists names; empty where they named none the caller can name. */
export function describeWorkSubject(work: readonly StepWork[], names: Pick<DescribeNames, 'catalog'>): string[] {
  const ids = work.filter((entry) => entry.write && entry.calls > 0).flatMap((entry) => entry.items ?? []);
  return [...new Set(ids.flatMap((id) => names.catalog(id) ?? []))];
}

/** A question's words for a call: the step's name, what it works on by name, how much, and what it costs that
 *  nothing brings back. Where it works shows in the request's picture and on the map, so no coordinate, box or
 *  zone number is printed. */
export function describeToolQuestion(call: Pick<ToolCall, 'name' | 'input'>, t: Translate, names: DescribeNames = NO_NAMES): string {
  const label = t(toolVerbKey(call.name));
  const words = askedWords(t);
  const facts = [SUBJECTS, SIZES, COSTS].map((table) => said(table, call, t, names, words)).filter((fact) => fact !== undefined);
  return facts.length > 0 ? `${label} (${facts.join(', ')})` : label;
}
