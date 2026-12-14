/*
 * The models a user lists by hand for a custom endpoint: each one's id, display name, token limits,
 * whether it reads pictures and the reasoning levels it offers with the value each sends. Kept per
 * endpoint address; a listed model's settings stand over anything the catalog says of its id.
 */
import type { ModelCapabilities } from '../core/adapter';

/** The levels a reasoning row may name, in the order the menu offers them. `off` turns thinking off. */
export const REASONING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'off'] as const;
export type ReasoningLevel = typeof REASONING_LEVELS[number];

/** One reasoning level: its name on the effort slider and the value the request carries for it. */
export interface CustomLevel { level: ReasoningLevel; value?: string }

export interface CustomModel {
  id: string;
  /** The model's name as the endpoint's listing gives it, filled in when the model is picked. */
  name?: string;
  /** The user's own optional note, shown in place of the name where there is one. */
  note?: string;
  context?: number;
  maxOutput?: number;
  image?: boolean;
  reasoning?: { on: boolean; levels: CustomLevel[] };
}

/** The value `off` sends where the user names none, and the effort name it stands under. */
const OFF_EFFORT = 'none';

/** The effort name a level carries on the slider and in the stored effort choice. */
export const effortOf = (level: ReasoningLevel): string => (level === 'off' ? OFF_EFFORT : level);

/** The words a listed model goes by: the user's note, else the endpoint's name, else undefined. */
export const customLabel = (m: CustomModel): string | undefined => m.note || m.name || undefined;

/** What a listed model can do, as its row says. */
export function customCapabilities(m: CustomModel): ModelCapabilities {
  const levels = m.reasoning?.on ? m.reasoning.levels : [];
  const efforts = [...new Set(levels.map((l) => effortOf(l.level)))];
  const effortValues = Object.fromEntries(levels.map((l) => [effortOf(l.level), l.value?.trim() || effortOf(l.level)]));
  const label = customLabel(m);
  return {
    ...(label ? { name: label } : {}),
    tools: true,
    input: m.image ? ['text', 'image'] : ['text'],
    reasoning: m.reasoning?.on === true,
    ...(efforts.length > 0 ? { efforts, effortValues } : {}),
    ...(m.context !== undefined ? { context: m.context } : {}),
    ...(m.maxOutput !== undefined ? { maxOutput: m.maxOutput } : {}),
  };
}

/** The largest token count a row may hold. */
const MAX_TOKENS = 10_000_000;

const isText = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length < max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_TOKENS;
const isLevel = (v: unknown): v is ReasoningLevel => (REASONING_LEVELS as readonly unknown[]).includes(v);

function readModel(v: unknown): CustomModel | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (!isText(r.id)) return null;
  const reasoning = r.reasoning && typeof r.reasoning === 'object' ? r.reasoning as Record<string, unknown> : undefined;
  const levels = Array.isArray(reasoning?.levels)
    ? reasoning.levels.flatMap((l): CustomLevel[] => {
      const row = l && typeof l === 'object' ? l as Record<string, unknown> : {};
      if (!isLevel(row.level)) return [];
      return [{ level: row.level, ...(isText(row.value) && row.value !== '' ? { value: row.value } : {}) }];
    })
    : [];
  return {
    id: r.id,
    ...(isText(r.name) ? { name: r.name } : {}),
    ...(isText(r.note) && r.note !== '' ? { note: r.note } : {}),
    ...(isCount(r.context) ? { context: r.context } : {}),
    ...(isCount(r.maxOutput) ? { maxOutput: r.maxOutput } : {}),
    ...(r.image === true ? { image: true } : {}),
    ...(reasoning ? { reasoning: { on: reasoning.on === true, levels } } : {}),
  };
}

/** The stored lists whose endpoints and rows are sound. */
export function readCustomModels(rec: unknown): Record<string, CustomModel[]> | undefined {
  if (!rec || typeof rec !== 'object') return undefined;
  const out: Record<string, CustomModel[]> = {};
  for (const [endpoint, list] of Object.entries(rec)) {
    if (!isText(endpoint, 2000) || !Array.isArray(list)) continue;
    out[endpoint] = list.slice(0, 500).map(readModel).filter((m): m is CustomModel => m !== null);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
