import { catalogModelName } from '../../../agent/panel';
import type { ProviderId } from '../../../agent/panel';

/** Fixed casings for tokens that Title Case would mangle. Derived from a
 *  cross-platform corpus (OpenAI, OpenRouter catalog, ollama gateways). */
const BRAND_CASE: Record<string, string> = {
  gpt: 'GPT', chatgpt: 'ChatGPT', oss: 'OSS', glm: 'GLM', vl: 'VL', ai: 'AI',
  tts: 'TTS', it: 'IT', moe: 'MoE', qwq: 'QwQ', deepseek: 'DeepSeek',
  openrouter: 'OpenRouter', llava: 'LLaVA', medgemma: 'MedGemma',
  codellama: 'CodeLlama', minimax: 'MiniMax', k2: 'K2', ernie: 'ERNIE',
};
/** Families their makers write joined to what follows: GPT-4o, GPT-OSS, GLM-4.6, Qwen3. */
const BRAND_JOIN: Record<string, { glue: string; joins: RegExp }> = {
  GPT: { glue: '-', joins: /^(?:\d|OSS$)/ },
  GLM: { glue: '-', joins: /^\d/ },
  Qwen: { glue: '', joins: /^\d/ },
};
/** Families whose glued version splits off: llama3.1 → llama 3.1. */
const GLUE_SPLIT = /^([a-z]{3,})(\d+(?:\.\d+)?)$/i;
const SIZE = /^\d+(?:\.\d+)?[bkm]$/i;          // 70b, 1.5b, 32k
const QUANT = /^(q\d+|fp\d+|int\d+|a\d+b)$/i;  // q4, fp16, int8, a4b (MoE actives)
/** A quantization tag at the id's end, kept whole: q4_K_M, iq3_xs, fp16, bf16. */
const QUANT_TAIL = /[-_:.]((?:i?q\d+(?:_[a-z0-9]+)*)|fp\d+|bf16|int\d+)$/i;
const VNUM = /^[vmr]\d+(?:\.\d+)?$/i;          // v1, m2.1, r1
const OSERIES = /^o\d$/;                       // OpenAI o1/o3/o4 stay lowercase-o
const INT12 = /^\d{1,2}$/;                     // dash-version parts (4-8 → 4.8)
const MONTH = /^(0[1-9]|1[0-2])$/;
const DAY = /^(0[1-9]|[12]\d|3[01])$/;

/** An id read as a name and the snapshot date it carries, if any. */
interface ModelIdReading { name: string; date?: string }

/** Takes the snapshot date off the end of `tokens`, written year first where the id gives one. */
function takeDate(tokens: string[]): string | undefined {
  const n = tokens.length;
  const last = tokens[n - 1] ?? '';
  const before = tokens[n - 2] ?? '';
  const isYear = (tk: string) => /^(19|20)\d{2}$/.test(tk);
  // 2024-11-20 as three parts
  const year = tokens.findIndex((tk, i) => i > 0 && isYear(tk) && n - i === 3 && tokens.slice(i + 1).every((r) => INT12.test(r)));
  if (year > 0) return tokens.splice(year).map((tk) => tk.padStart(2, '0')).join('-');
  if (n > 2 && MONTH.test(before) && isYear(last)) { tokens.splice(n - 2); return `${last}-${before}`; }       // 04-2026
  if (n > 2 && MONTH.test(before) && DAY.test(last) && !/^\d/.test(tokens[n - 3]!)) { tokens.splice(n - 2); return `${before}-${last}`; }  // 05-20
  if (n > 1 && /^(19|20)\d{6}$/.test(last)) { tokens.pop(); return `${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6)}`; }
  if (n > 1 && /^\d{6}$/.test(last)) { tokens.pop(); return `20${last.slice(0, 2)}-${last.slice(2, 4)}-${last.slice(4)}`; }
  // 0528 is a snapshot's month and day; 2507, a year and month, is a version its maker names
  if (n > 1 && /^\d{4}$/.test(last) && MONTH.test(last.slice(0, 2)) && DAY.test(last.slice(2))) { tokens.pop(); return last; }
  return undefined;
}

/**
 * A readable name from the id shapes registered providers and gateways expose: vendor prefixes and
 * snapshot dates come off (the date is kept aside), versions keep their dots (and dash versions
 * regain them), sizes and quantization tags are upper case, and brands keep their makers' spelling.
 */
function readModelId(id: string): ModelIdReading {
  let seg = id.split('/').pop() ?? id;
  const quant = QUANT_TAIL.exec(seg);
  if (quant) seg = seg.slice(0, quant.index);
  // ollama/openrouter ":tag" folds into the token stream; ":latest" is noise
  const tokens = seg.split(/[:\-_]/).map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== 'latest');
  const date = takeDate(tokens);
  if (date && tokens[tokens.length - 1]?.toLowerCase() === 'ga') tokens.pop();

  // split glued family+version (llama3.1 → llama, 3.1)
  const split: string[] = [];
  for (const tk of tokens) {
    const m = !SIZE.test(tk) && !QUANT.test(tk) ? GLUE_SPLIT.exec(tk) : null;
    if (m && !BRAND_CASE[tk.toLowerCase()]) split.push(m[1]!, m[2]!);
    else split.push(tk);
  }

  // join runs of small integers into dotted versions (opus, 4, 8 → opus, 4.8)
  const joined: string[] = [];
  for (const tk of split) {
    const prev = joined[joined.length - 1];
    if (INT12.test(tk) && prev !== undefined && /^\d{1,2}(\.\d{1,2})*$/.test(prev)) joined[joined.length - 1] = `${prev}.${tk}`;
    else joined.push(tk);
  }

  const words = joined.map((tk) => {
    const lo = tk.toLowerCase();
    if (BRAND_CASE[lo]) return BRAND_CASE[lo];
    if (OSERIES.test(lo)) return lo;                       // o3 stays o3
    if (SIZE.test(lo)) return lo.toUpperCase();            // 70B / 32K
    if (QUANT.test(lo)) return lo.toUpperCase();           // Q4 → uppercase family
    if (VNUM.test(lo)) return lo.toUpperCase();            // V1 / R1 / M2.1
    if (/^\d/.test(lo)) return lo;                         // bare versions: 4.8, 4o
    return lo.charAt(0).toUpperCase() + lo.slice(1);
  });
  if (quant) words.push(quant[1]!.toUpperCase());

  const glued: string[] = [];
  for (const word of words) {
    const prev = glued[glued.length - 1];
    const join = prev === undefined ? undefined : BRAND_JOIN[prev];
    if (join && join.joins.test(word)) glued[glued.length - 1] = `${prev}${join.glue}${word}`;
    else glued.push(word);
  }

  const name = glued.join(' ').replace(/\s+/g, ' ').trim();
  return { name: name || seg || id, ...(date ? { date } : {}) };
}

/** A readable name for `id` alone, where no list is at hand to tell its versions apart. */
export const prettyModel = (id: string): string => readModelId(id).name;

/** The name of `id` on a connection: the catalogue's own where it has one, else one read off the id. */
export function modelName(provider: ProviderId, id: string, endpoint?: string): string {
  return catalogModelName(provider, id, endpoint) ?? prettyModel(id);
}

/**
 * The names a list of models is picked by: `nameOf` where it answers, else one read off the id, and
 * where two models would share a name, each that carries a snapshot date shows it after the name.
 */
export function modelLabels(ids: readonly string[], nameOf: (id: string) => string | undefined): Map<string, string> {
  const named = ids.map((id) => ({ id, name: nameOf(id) ?? prettyModel(id), date: readModelId(id).date }));
  const count = new Map<string, number>();
  for (const { name } of named) count.set(name, (count.get(name) ?? 0) + 1);
  return new Map(named.map(({ id, name, date }) => [id, (count.get(name) ?? 0) > 1 && date && !name.includes(date) ? `${name} ${date}` : name]));
}
