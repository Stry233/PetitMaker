/**
 * The two tools over the editor's commands (`editor/commands/run.ts`), the only way a job reaches
 * the app outside the map, and the assistant's policy over them: which commands a job is offered and
 * the approval each needs. Neither tool edits the map, so both declare `read`; an action that changes
 * the app still waits at the door every write passes (`reaches`), since what it changes may end an edit
 * the user has in flight.
 */
import { ALL_COMMANDS, type Command, type CommandEffect, type CommandInfo } from '../../../editor/commands/run';
import type { GateLevel } from '../../core/tool-facts';
import type { AgentToolDeps } from '../deps';
import { obj, req, scalar, str, type ScalarKind, type Shape } from '../schema';
import { defineTool } from '../spec';

/**
 * The approval each effect asks of the gate: answering none, a change an ordinary write's, an
 * outward one a wide call's. An effect absent here is never run: a job destroys no stored work.
 */
const EFFECT_GATE: Readonly<Partial<Record<CommandEffect, GateLevel>>> = { answer: 'none', change: 'write', outward: 'wide' };

/** The families of commands, the part of an id before its dot, of which a job runs only those that
 *  answer. The maps this browser keeps are the user's own stored work, and a job's one way to another
 *  map is its planet switch: it reads which maps there are and renames, copies, opens in a tab or
 *  downloads none of them. */
const READ_ONLY_FAMILIES: ReadonlySet<string> = new Set(['maps']);

/** Whether a job may ever run `command`. The map is edited only through the map tools, which carry
 *  the job's undo grouping, region limit and authorship record, so a command acting on the map is not
 *  offered, nor one whose effect no approval covers, nor one of a family a job only reads that does
 *  more than answer. */
const allowed = (command: Pick<Command, 'id' | 'target' | 'effect' | 'rewinds'>): boolean =>
  command.target === 'app' && EFFECT_GATE[command.effect] !== undefined && !command.rewinds
  && (command.effect === 'answer' || !READ_ONLY_FAMILIES.has(command.id.slice(0, command.id.indexOf('.'))));

/** Whether a job may run `command` now: allowed, and the page can run it, since one it cannot would
 *  ask approval only to be refused. */
const offered = (command: CommandInfo): boolean => command.offered && allowed(command);

/** The approval `command` asks: its effect's, and the user's own answer under every oversight for one
 *  that discards the map's undo history, since a job's take-back rests on that history. */
const gateOf = (command: Pick<Command, 'effect' | 'discardsHistory'>): GateLevel =>
  (command.discardsHistory ? 'always' : EFFECT_GATE[command.effect] ?? 'wide');

const UNAVAILABLE = 'App actions are only available in the live editor, not in this context.';

const KINDS: readonly ScalarKind[] = ['boolean', 'number', 'string'];

/**
 * Every argument name of the commands a job may run, each a field of the kinds those commands give
 * it, so a decoder that fills only what a schema declares can send any of them. Values and bounds
 * stay with the command, which checks them and answers with what it accepts.
 */
function actionArgumentFields(commands: readonly Pick<Command, 'id' | 'target' | 'effect' | 'rewinds' | 'args'>[] = ALL_COMMANDS): Shape {
  const kinds = new Map<string, Set<ScalarKind>>();
  for (const command of commands.filter(allowed)) {
    for (const arg of command.args) {
      // The action's own id keeps its name: a command names what its argument is, never `id`.
      if (arg.name === 'id') throw new Error('a command a job may run takes no argument named id');
      const of = kinds.get(arg.name) ?? new Set<ScalarKind>();
      of.add(arg.kind === 'enum' ? 'string' : arg.kind);
      kinds.set(arg.name, of);
    }
  }
  return Object.fromEntries([...kinds.keys()].sort().map((name) => {
    const of = KINDS.filter((kind) => kinds.get(name)!.has(kind));
    return [name, scalar(of, of.length > 1 ? { description: 'A number may be written as text.' } : undefined)];
  }));
}

const ARGUMENTS = actionArgumentFields();

/** A value that asks nothing: what a decoder that sends every declared argument writes for one it does not mean. */
const idle = (value: unknown): boolean => value === undefined || value === null || value === false || value === 0 || value === '';

/** The arguments a call names, whether beside the action's id or nested under `args`; a nested one wins. */
export function givenActionArgs(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const nested = input.args;
  return {
    ...Object.fromEntries(Object.entries(input).filter(([name]) => Object.prototype.hasOwnProperty.call(ARGUMENTS, name))),
    ...(typeof nested === 'object' && nested !== null && !Array.isArray(nested) ? nested : {}),
  };
}

/** A number written as text, as the wire carries it under a name other actions give text. */
const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;

/**
 * The arguments of a call as `command` is run with them. An idle value is left out where the command
 * takes no such argument and where an optional number cannot be zero, so a call that fills every
 * declared field runs as the same call without them; any other name the command lacks goes through,
 * for the command to refuse by name. A number that came as text is the number.
 */
function argsFor(command: CommandInfo, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  // No prototype, and each value set as its own: an argument named `__proto__` is one more name for the command to refuse.
  const out = Object.create(null) as Record<string, unknown>;
  for (const [name, value] of Object.entries(givenActionArgs(input))) {
    const arg = command.args.find((entry) => entry.name === name);
    if (!arg) {
      if (!idle(value)) out[name] = value;
    } else if (arg.kind !== 'number') {
      out[name] = value;
    } else if (!(arg.optional && value === 0 && arg.min > 0)) {
      out[name] = typeof value === 'string' && NUMBER_TEXT.test(value.trim()) ? Number(value) : value;
    }
  }
  return out;
}

/** One command as the model reads it: its arguments by name with their kinds, values and bounds. */
function shownAction({ id, effect, description, args, current }: CommandInfo): Record<string, unknown> {
  return {
    id, effect, description,
    args: Object.fromEntries(args.map((arg) => [arg.name, {
      kind: arg.kind,
      ...(arg.kind === 'enum' ? { values: arg.values } : {}),
      ...(arg.kind === 'number' ? { min: arg.min, max: arg.max } : {}),
      ...(arg.optional ? { optional: true } : {}),
      description: arg.description,
    }])),
    ...(current !== undefined ? { current } : {}),
  };
}

/** The command `id` names among those a job is offered. */
const offeredCommand = (deps: AgentToolDeps, id: unknown): CommandInfo | undefined =>
  deps.listAppActions?.().find((command) => command.id === id && offered(command));

export const listAppActionsTool = defineTool({
  description: 'List what you can do in the app outside the map: settings, view options, windows, preparing an export, the blueprint and planet libraries, and reading the app\'s Help and key bindings. Returns each action id with its arguments, its effect (answer, change or outward) and its current value. Call it before run_app_action, unless the action and its arguments are already named to you.',
  input: obj({}),
  access: 'read',
  needs: ['listAppActions'],
  run(deps) {
    if (!deps.listAppActions) return { isError: true, content: UNAVAILABLE };
    return { isError: false, content: JSON.stringify(deps.listAppActions().filter(offered).map(shownAction)) };
  },
});

/** The map's history as an app action finds and leaves it: the steps that can be undone and those that can be redone. */
interface HistoryRead { undo: readonly unknown[]; redo: readonly unknown[] }

/** What `id` did to the map's history between `stood` and `stands`, or nothing where every step stands as it stood:
 *  steps taken off first, then steps added, then a change to what can be redone alone. */
function historyMoved(id: string, stood: HistoryRead, stands: HistoryRead): string | undefined {
  const steps = (n: number): string => `${n} step${n > 1 ? 's' : ''}`;
  const kept = new Set(stands.undo), had = new Set(stood.undo);
  const gone = stood.undo.filter((entry) => !kept.has(entry)).length;
  const added = stands.undo.filter((entry) => !had.has(entry)).length;
  const never = 'which an app action never should';
  if (gone > 0) return `${id} took ${steps(gone)} off the map's history, ${never}: the map is not as the steps before this one left it.`;
  if (added > 0) return `${id} added ${steps(added)} to the map's history, ${never}: the map may not be as the steps before this one left it.`;
  const redone = stands.redo.length !== stood.redo.length || stands.redo.some((entry, i) => entry !== stood.redo[i]);
  return redone ? `${id} changed what the map's history can redo, ${never}.` : undefined;
}

export const runAppActionTool = defineTool({
  description: 'Run one app action from list_app_actions: its id, and beside the id each of its arguments by the name the listing gives it. Use it only for what the user asked: it changes the app, never the map. An export action opens the export window with the choices set, or the export notice for a blueprint file; the user confirms the download there.',
  input: obj({ id: req(str({ description: 'The action id from list_app_actions.' })), ...ARGUMENTS }),
  access: 'read',
  // A setting changed, a window opened or a Help page read for an answer is the job's delivery.
  delivers: true,
  needs: ['listAppActions', 'runAppAction'],
  example: '{"id":"overlay.chunks","on":true}',
  // Asked by the action's own effect whether or not the page can run it at this moment, so one that has become runnable
  // by the time the call runs was asked about. An id that names nothing a job may ever run asks nothing: it is refused.
  gate: (deps, input) => {
    const command = deps.listAppActions?.().find((entry) => entry.id === input.id && allowed(entry));
    return command ? gateOf(command) : 'none';
  },
  // Only an action that answers leaves the app as it found it; any other may close what the user holds open.
  reaches: (deps, input) => deps.listAppActions?.().some((entry) => entry.id === input.id && allowed(entry) && entry.effect !== 'answer') === true,
  async run(deps, input) {
    const { id } = input;
    if (!deps.runAppAction) return { isError: true, content: UNAVAILABLE };
    const command = offeredCommand(deps, id);
    if (!command) {
      const lacked = deps.listAppActions?.().some((entry) => entry.id === id && !entry.offered);
      return { isError: true, content: lacked ? `${id} cannot run on this page: its browser, device or edition lacks it. Nothing was changed.` : `No app action is called ${id}. Nothing was changed.` };
    }
    const history = deps.getExecutor();
    const stood = { undo: history.getUndoEntries(), redo: history.getRedoEntries() };
    const outcome = await deps.runAppAction(id, argsFor(command, input));
    // No action a job runs moves the map's history. One that did, for an argument its declaration does not cover, is said and never passed over.
    const moved = historyMoved(String(id), stood, { undo: history.getUndoEntries(), redo: history.getRedoEntries() });
    if (moved) return { isError: true, content: `${moved} Make no further edit. Tell the user what happened, and look at the map before anything else.` };
    return outcome.ok
      ? { isError: false, content: outcome.result }
      : { isError: true, content: `${outcome.reason} Nothing was changed.` };
  },
});
