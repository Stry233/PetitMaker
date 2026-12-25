/** A command as any caller meets it: what it takes, what it acts on, its effect and how it runs. */
import type { I18nKey } from '../../i18n/keys';
import type { HelpFactsOf } from '../help/page-schema';

/** What the handlers can't get from the global store, supplied by the mounted shell. */
export interface CommandContext {
  /** Open the shell's menu, or put it away. Answered by the shell rather than by a store flag,
   *  because the menu's open state lives in the shell's own React state. */
  toggleMenu: () => void;
  /** Loads the values Help's copy quotes whose owners rank above this layer. A context without it
   *  answers from Help with those `{token}`s standing (`help/page-schema.ts:HelpFactAbove`). */
  helpFactsAbove?: () => Promise<HelpFactsOf>;
  /** Opens the responsibility notice a file export asks and resolves whether the person accepted it,
   *  answered by whoever can show it: the frame, or the surface whose control was pressed. A context
   *  without it exports nothing. */
  exportNotice?: () => Promise<boolean>;
}

/**
 * What running a command does. `answer` only answers a question; `change` alters something the same
 * command changes back; `outward` reaches outside the page or is hard to take back; `destroy`
 * removes stored work.
 */
export type CommandEffect = 'answer' | 'change' | 'outward' | 'destroy';

/** What a command acts on: the map with its history, its selection and the tool the pointer holds,
 *  or the app around it. */
export type CommandTarget = 'map' | 'app';

export type CommandValue = boolean | number | string;
export type CommandArgs = Readonly<Record<string, CommandValue>>;

interface ArgBase {
  name: string;
  /** One line in English, for a caller that reads the command instead of seeing its control. */
  description: string;
  optional?: true;
}

export type CommandArg = ArgBase & (
  | { kind: 'boolean' }
  | { kind: 'number'; min: number; max: number; integer?: true }
  /** `shown` gives the name the interface shows for a value that is an id, where one stands for it now. */
  | { kind: 'string'; shown?(value: string): string | undefined }
  /** `labels` names a value as the interface does, where it has such a name. */
  | { kind: 'enum'; values: readonly string[]; labels?: Readonly<Partial<Record<string, I18nKey>>> }
);

/** An argument a caller may leave out; a command a key runs takes no other kind. */
export type OptionalArg = CommandArg & { optional: true };

export interface CommandRefusal { ok: false; reason: string }

export const refuse = (reason: string): CommandRefusal => ({ ok: false, reason });

export const NO_MAP = 'No map is open.';

/** What a command that would replace the map or write it out answers while a repair lands on it. */
export const REPAIR_LANDING = 'The repair is landing on the map; ask again once it has landed.';

/** What a refusal says for each way the name check holds a given name back. */
export const NAME_ISSUES = {
  refused: 'The name check refused this name; choose another.',
  'too-long': 'The name is too long for the name check.',
  unavailable: 'The name check could not run; try again.',
} as const;

/** A short English line saying what was done, or a refusal. */
export type CommandResult = string | CommandRefusal;

export interface Command {
  /** Stable: saved keymaps and callers name it. */
  id: string;
  /** What the interface calls it. */
  labelKey: I18nKey;
  /** One line in English, for a caller that reads the command instead of seeing its control. */
  description: string;
  effect: CommandEffect;
  target: CommandTarget;
  /** Its invoke can take steps off the map's history though its target is not the map (ending a Show me returns the map
   *  to its mark): a caller that must never rewind the user's map is not offered it. */
  rewinds?: true;
  /** Its invoke opens the map with a new, empty history though its target is not the map (moving the map to another
   *  planet): nothing done on the map before it can be undone after it, the caller's own work included. */
  discardsHistory?: true;
  /** For a command that opens the map with a new history: whether the map it leaves stays stored as a
   *  map of its own with its history (a browser that keeps each map), read as the command is listed;
   *  absent, or false, where that history is gone for good. */
  leftMapKept?(): boolean;
  args: readonly CommandArg[];
  /** It reads the text of a file handed in beside its arguments, or hands one out beside its result
   *  (`live/handed-file.ts`), so a caller that carries no file beside a call is not offered it. */
  handsFile?: 'in' | 'out';
  /** The present value of what the command changes, where it has one. */
  current?(): CommandValue;
  /** Whether this page can run it at all, as its browser, device and edition stand (`now`), and the
   *  watch that tells when that changes, absent where it never does during a visit; a control for it
   *  stands only where it holds. `later` says whether a watched command not offered now may still be
   *  offered during this visit, absent where it may. Absent, everywhere. */
  offered?: { now(): boolean; watch?(tell: () => void): () => void; later?(): boolean };
  /** Runs with arguments already checked against `args`. */
  invoke(args: CommandArgs, ctx: CommandContext): CommandResult | Promise<CommandResult>;
}

/** A command as a caller is shown it, with its present value read. */
export interface CommandInfo extends Omit<Command, 'current' | 'offered' | 'invoke' | 'leftMapKept'> {
  current?: CommandValue;
  /** Whether the map it leaves stays stored with its history (`Command.leftMapKept`), read now. */
  leftMapKept?: boolean;
  /** Whether this page can run it now (`Command.offered`). */
  offered: boolean;
}

export type CommandOutcome = { ok: true; result: string } | CommandRefusal;
