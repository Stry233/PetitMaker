/**
 * The questions a job may put to the user before it builds: how many, with how many answers each,
 * and the reading of a call's arguments against those limits. The loop enforces them
 * (`calls.ts`); the tool's description and the refusals quote them from here.
 */

/** One round a job: at most `questions` at once, each offering `minOptions` to `maxOptions` answers. */
export const ASK_LIMITS = { questions: 3, minOptions: 2, maxOptions: 4 } as const;

/** One question as the model put it: its sentence and the answers it offers. */
interface AskedQuestion { question: string; options: string[] }

const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The questions of a call's arguments, or undefined where they break a limit: none or too many,
 *  a question without words, too few or too many answers, or the same question or answer twice. */
export function parseQuestions(raw: unknown): AskedQuestion[] | undefined {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > ASK_LIMITS.questions) return undefined;
  const questions: AskedQuestion[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return undefined;
    const { question, options } = item as Record<string, unknown>;
    if (words(question) === '' || !Array.isArray(options)) return undefined;
    const offered = options.map(words);
    if (offered.length < ASK_LIMITS.minOptions || offered.length > ASK_LIMITS.maxOptions) return undefined;
    if (offered.includes('') || new Set(offered).size !== offered.length) return undefined;
    questions.push({ question: words(question), options: offered });
  }
  return new Set(questions.map((q) => q.question)).size === questions.length ? questions : undefined;
}
