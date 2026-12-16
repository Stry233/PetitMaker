/**
 * What a script sees: the geometry kit, facts read from the live map, forgiving writes and every
 * tool of the job's role as a function. A write runs its registered tool as the executor would, so
 * approval provenance, the region lock, validation and undo are the tool's own; a refusal comes back
 * as an outcome the script can read, never as a thrown error.
 *
 * This file is one run's accounting and bindings: the queue, `invoke`, the journal and the globals.
 * What a kit function does lives in the module that makes it, each handed the run's context.
 */
import { retainedWrite } from '../../core/tool-result';
import type { ToolFacts } from '../../core/tool-facts';
import type { AgentToolDeps, ScriptSession } from '../deps';
import { oneLineName } from '../feedback';
import { settlePaving } from '../reading/shortlist';
import type { ToolCall, ToolResult } from '../spec';
import { leftSince, ownStep } from '../stroke';
import { R, Rect, both, spread } from './kit';
import { nextMacrotask } from '../../../platform/async/abort';
import { callData, sized } from './bounds';
import { inKitWords } from './kit-words';
import { readFrame, type KitContext, type NestedCall } from './context';
import { Outcome, show, wasRead } from './outcome';
import { createItems } from './parts/items';
import { createReading } from './parts/reading';
import type { RouteOptions } from './parts/path-writes';
import { createWrites } from './parts/writes';
import { createHelp } from './parts/help';
import { createPieces, type KitBase } from './parts/pieces';
import { createFurnishing } from './parts/furnishing';
import { createGrounds } from './parts/grounds';
import { createWater } from './parts/water';
import { createPlan } from './parts/plan';
import { createWalks } from './parts/walks';

/** What the script layer needs of the registry, handed in so this folder imports no tool table. */
export interface ScriptHost {
  /** Runs one registered tool exactly as the executor does. */
  run(call: ToolCall, deps: AgentToolDeps): Promise<ToolResult>;
  /** A tool as a provider would be shown it, or undefined for a name no runnable tool has. */
  schema(name: string): { description: string; parameters: Record<string, unknown> } | undefined;
  /** The tools a role's script reaches as `tools.<name>`. */
  reach(role: ScriptSession['role']): readonly string[];
  facts: Pick<ToolFacts, 'access' | 'verifies' | 'sketches' | 'annotates' | 'delivers'>;
}

/** The most tool calls one script may make. */
const SCRIPT_CALL_LIMIT = 400;
/** The most pieces of kit work one script may ask for, counted where each is asked: work the kit declines before any tool still costs the page time. */
const SCRIPT_WORK_LIMIT = 5000;
/** How long kit work may hold the thread before the page takes a turn. */
const TURN_MS = 50;
/** What a run holds of what its script prints; the result shows less, and the rest is only counted. */
const PRINT_HELD = 50_000;

/** Writes that set things on the ground and move no stair's room, since the kit keeps them off the landings. */
const THING_WRITES: ReadonlySet<string> = new Set(['place_object', 'scatter_objects', 'place_set', 'draw_area', 'build_road', 'rotate_object']);

/** The tools the kit's own functions are built on, reachable through them in every role. */
const KIT_TOOLS: ReadonlySet<string> = new Set([
  'paint_terrain', 'erase_terrain', 'sink_pool', 'carve_river', 'build_road', 'lay_route', 'scatter_objects', 'draw_area',
  'place_object', 'place_set', 'remove_object', 'rotate_object', 'check_build', 'view_map', 'find_ramp_sites', 'find_bridge_sites', 'find_flat_areas',
]);

export { REMOVE_KINDS, REMOVE_PAVING_RULE } from './parts/thing-writes';

/** The kit functions that reach a tool: a script calls them as plain functions and the runner awaits them. */
export const ASYNC_NAMES = [
  'view', 'check', 'sites', 'raise', 'lower', 'water', 'flatten', 'pool', 'fall', 'pave', 'route', 'plant', 'put', 'place', 'set',
  'remove', 'face', 'call', 'undo', 'court', 'approach', 'road', 'terrace', 'pond', 'hedge', 'pair', 'beds', 'centred', 'lake', 'stop', 'cascade', 'home',
  'paths', 'grove', 'mere', 'plaza', 'flank', 'stand', 'furnish', 'stair', 'cross',
] as const;

/** The call the job's gate ended a run at: the user declined it, or the job was stopped while it asked. */
interface ScriptHalt { why: 'declined' | 'stopped'; name: string; note: string }

interface ScriptRun {
  globals: Record<string, unknown>;
  journal: NestedCall[];
  /** Each kit result of the run that should reach the reader, in order. */
  writes: { outcome: Outcome }[];
  /** Whether a look, check or view ran after the run's last landed write. */
  verified(): boolean;
  sketched(): boolean;
  printed(): string;
  /** How many characters the script printed, held or not. */
  printedSize(): number;
  /** The filed outcomes the script never read the line of. */
  unread(): string[];
  image(): string | undefined;
  /** The newest picture a look left for the record alone, on a seat whose model reads none. */
  scene(): string | undefined;
  /** Waits for every call the script started and did not await; rejects with the first that threw. */
  drain(): Promise<void>;
  /** Refuses any call made after the run ended. */
  close(): void;
  /** The first error a call or a function of the script raised, if any. */
  failure(): unknown;
  /** Sets the test that ends a run gone on too long, asked before each call. */
  deadline(overdue: () => boolean): void;
  /** The time the run has spent waiting for pictures. */
  pictureMs(): number;
  /** The time the kit's queued work has taken, pictures and the user's answers left out. */
  workedMs(): number;
  /** The time the run has spent waiting for the user's answers, a wait still open included. */
  waitedMs(): number;
  /** The call the job's gate ended the run at, if it did. */
  halt(): ScriptHalt | undefined;
  /** Why the job's gate held edits of the run back, in the sentence the model reads, if it held any. */
  withheld(): string | undefined;
}

/** Builds one run's globals over the job's dependencies. */
export function createScriptApi(deps: AgentToolDeps, host: ScriptHost, session: ScriptSession, callId: string): ScriptRun {
  const journal: NestedCall[] = [];
  const writes: { outcome: Outcome }[] = [];
  const lines: string[] = [];
  let printedSize = 0;
  const reach = new Set(host.reach(session.role));
  let image: string | undefined;
  let scene: string | undefined;
  let verifiedAfterWrite = false;
  let sketched = false;
  let closed = false;
  let calls = 0;
  let firstError: unknown;
  let overdue: (() => boolean) | undefined;
  let pictureMs = 0;
  let waitedMs = 0;
  /** When the question now open was asked. */
  let asking: number | undefined;
  let halt: ScriptHalt | undefined;
  let withheld: string | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  let asked = 0;
  /** The time queued kit work has taken, pictures and the user's answers left out. */
  let workedMs = 0;
  let turnAt = Date.now();

  /** Runs kit work one at a time in call order, whether or not the script awaits it. */
  const queued = <T>(work: () => Promise<T> | T): Promise<T> => {
    if (++asked > SCRIPT_WORK_LIMIT) throw new Error(`a script may ask the kit for ${SCRIPT_WORK_LIMIT} things; do the rest in another run`);
    const mine = tail.then(async () => {
      if (Date.now() - turnAt > TURN_MS) { await nextMacrotask(); turnAt = Date.now(); }
      if (!closed && overdue?.()) throw new Error('this script has run too long and was stopped here; do the rest in another run');
      const began = Date.now(), idle = pictureMs + waitedMs;
      try { return await work(); } finally { workedMs += Math.max(0, Date.now() - began - (pictureMs + waitedMs - idle)); }
    });
    tail = mine.catch((err: unknown) => { firstError ??= err; });
    return mine;
  };

  const frame = readFrame(deps);
  const { region, framed } = frame;

  /** One tool call, counted and filed; `kit` marks a call a kit function makes for the script. */
  async function invoke(name: string, given: Record<string, unknown>, kit = false): Promise<ToolResult> {
    if (closed) throw new Error('the script has ended; this call did not run');
    // Plain data only, whether the script or a kit function built them: the gate shows them and the session log stores them.
    const args = callData(given) as Record<string, unknown>;
    if (!(kit && KIT_TOOLS.has(name)) && !reach.has(name)) throw new Error(`tools.${name} is not available here; help() lists what is`);
    if (++calls > SCRIPT_CALL_LIMIT) throw new Error(`a script may make ${SCRIPT_CALL_LIMIT} tool calls; do the rest in another run`);
    if (overdue?.()) throw new Error('this script has run too long and was stopped here; do the rest in another run');
    const write = host.facts.access(name) === 'write' || host.facts.access(name) === 'wide';
    // Ground, water, stairs and removals change where a stair fits; a thing set off the landings does not.
    if (write && !THING_WRITES.has(name)) forgetLandings();
    // A job is built from one paving set: the offer of a second closes with the first write.
    if (write && deps.shortlist?.other) settlePaving(deps.shortlist, false);
    const id = `${callId}:${calls}`;
    let scoped = deps;
    if (deps.admit) {
      asking = Date.now();
      const admitted = await deps.admit({ name, input: args }).finally(() => { waitedMs += Date.now() - asking!; asking = undefined; });
      if (!admitted.go) {
        journal.push({
          name, write, landed: false, failed: admitted.why === 'withheld', cells: 0, objects: 0, items: [],
          ...(admitted.why === 'withheld' ? { withheld: true as const } : { halted: true as const }),
        });
        // An edit held back for a plan is refused alone, as any refused write is; the script goes on.
        if (admitted.why === 'withheld') {
          withheld ??= admitted.note;
          return { toolCallId: id, isError: true, content: admitted.note, detail: { withheld: true } };
        }
        closed = true;
        halt ??= { why: admitted.why, name, note: admitted.note };
        throw new Error(`${admitted.note} (${name})`);
      }
      // Only a call the user allowed at its own question is one a person approved.
      const source = deps.getProvenanceSource;
      if (source) scoped = { ...deps, getProvenanceSource: () => ({ ...source(), userApproved: admitted.approved === true }) };
    }
    const began = Date.now();
    const stood = write ? deps.getExecutor().getUndoEntries() : undefined;
    const result = await host.run({ id, name, input: args }, scoped);
    if (result.image || result.scene) pictureMs += Date.now() - began;
    const landed = retainedWrite({ write, isError: result.isError, detail: result.detail });
    journal.push({
      name, write, landed, failed: result.isError,
      cells: landed ? result.detail?.cells ?? 0 : 0, objects: landed ? result.detail?.objects ?? 0 : 0,
      items: [args.catalogId, ...(Array.isArray(args.catalogIds) ? args.catalogIds : [])].filter((id): id is string => typeof id === 'string'),
      ...(stood ? { entries: leftSince(deps.getExecutor(), stood, ownStep(deps)) } : {}),
    });
    if (landed) verifiedAfterWrite = false;
    else if (!result.isError && host.facts.verifies(name)) verifiedAfterWrite = true;
    if (!result.isError && host.facts.sketches(name)) sketched = true;
    if (result.image) image = result.image.dataUrl;
    if (result.scene) scene = result.scene.dataUrl;
    return result;
  }

  /** Files a kit write's outcome so an unprinted one still reaches the result. */
  const filed = (outcome: Outcome): Outcome => { writes.push({ outcome }); return outcome; };

  /** A look, a check or a view of the map stands for a check of the writes before it. */
  const looked = (): void => { verifiedAfterWrite = true; };
  // The kit, each part made from the run's context and the parts before it.
  const ctx: KitContext = { deps, session, ...frame, invoke, journal, looked };
  const items = createItems(ctx);
  const { footprint, unknownId, fits, describeItem, find, palette, materials } = items;
  const reading = createReading(ctx);
  const { forgetLandings, at, look, free, site, check, view, sites, levels, ledges } = reading;
  const plain = createWrites(ctx, items, reading);
  const { terrain, pool, fall, pave, route, plant, put, face, set, remove, flatten, wild, stair } = plain;
  const base: KitBase = { ctx, items, reading, writes: plain };
  const pieces = createPieces(base);
  const furnishing = createFurnishing(base, pieces);
  const { grove, furnish, flank, hedge, centred, pair, beds } = furnishing;
  const grounds = createGrounds(base, pieces, furnishing);
  const { court, approach, road, terrace, stand, plaza, home, stop, cross } = grounds;
  const water = createWater(base, pieces, grounds);
  const { pond, lake, cascade, mere, formedWater } = water;
  const plan = createPlan(base, pieces);
  const { parts } = plan;
  const walks = createWalks(base, pieces, furnishing);
  const { paths } = walks;

  const help = createHelp({ reach, host, isKit: (name) => name in globals });

  /* ── every tool of the role, and the script's own words ────────────── */

  // No prototype: a name reads a tool or nothing, never what the page's objects carry.
  const tools = Object.create(null) as Record<string, (args?: Record<string, unknown>) => Promise<{ ok: boolean; text: string }>>;
  for (const name of reach) {
    if (!host.schema(name)) continue;
    tools[name] = (args = {}) => queued(async () => {
      const result = await invoke(name, args);
      let text = result.content;
      if (session.legendShown) text = text.split('\n').filter((line) => !line.startsWith('Legend:')).join('\n');
      else if (text.includes('\nLegend:')) session.legendShown = true;
      return { ok: !result.isError, text, toString: () => text };
    });
    Object.defineProperty(tools[name], 'name', { value: `tools.${name}` });
  }

  function print(...args: unknown[]): void {
    void queued(async () => {
      // Only a real promise is waited on; a script's own object with a `then` may never settle. The wrapping array keeps such an object from being awaited on return.
      const real = async (v: unknown): Promise<[unknown]> => [v instanceof Promise ? await v : v];
      const list = async (a: unknown[]): Promise<[unknown]> => [(await Promise.all(a.map(real))).map(([v]) => v)];
      const settled = await Promise.all(args.map((a) => (Array.isArray(a) ? list(a) : real(a))));
      const line = settled.map(([v]) => show(v)).join(' ');
      if (printedSize < PRINT_HELD) lines.push(line.slice(0, PRINT_HELD - printedSize));
      printedSize += line.length + 1;
    });
  }

  // A call a callback left waiting when the script ended is passed over: its rejection would have no reader.
  const ended = (): Outcome => new Outcome({ ok: false, text: 'not run: the script had ended' });
  const write = <A extends unknown[]>(fn: (...args: A) => Promise<Outcome>) => (...args: A): Promise<Outcome> =>
    queued(async () => (closed ? ended() : filed(await fn(...args))));
  const read = <A extends unknown[], T>(fn: (...args: A) => Promise<T>) => (...args: A): Promise<T> => queued(() => (closed ? ended() as T : fn(...args)));

  const globals: Record<string, unknown> = {
    R: (...args: Parameters<typeof R>) => framed(R(...args)), Rect,
    both: (r: Rect, axis: 'x' | 'y', within: Rect = region) => both(r, axis, within), spread,
    region,
    S: session.store,
    palette, materials,
    court: write(court), cross: write(cross), approach: write(approach), road: write(road), terrace: write(terrace), pond: write(pond), hedge: write(hedge),
    lake: write(lake), stop: write(stop), cascade: write(cascade), home: write(home), paths: write(paths), grove: write(grove), mere: write(mere),
    plaza: write(plaza), flank: write(flank), stand: write(stand), furnish: write(furnish),
    site, parts, levels, ledges, stair: write(stair),
    pair: write(pair), beds: write(beds), centred: write(centred),
    at, look, inspect: look, footprint, fits, free, find, item: (id: string) => describeItem(id) ?? unknownId(id), help,
    sites: read(sites), check: write(check), view: write(view),
    raise: write((target: unknown, level: number = 1, opts: { round?: boolean } = {}) => terrain('raise', 'mountain', target, level, opts.round)),
    lower: write((target: unknown, level: number = 0, opts: { round?: boolean } = {}) => terrain('lower', 'mountain', target, level, opts.round)),
    water: write((target: unknown, opts: { level?: number; round?: boolean; plain?: boolean } | number = {}) => formedWater(target, typeof opts === 'number' ? { level: opts } : opts,
      (o) => terrain('water', 'water', target, o.level ?? 0, o.round))),
    flatten: write(flatten),
    pool: write((target: unknown, opts: { level?: number; round?: boolean; plain?: boolean } = {}) => formedWater(target, opts, (o) => pool(target, o))),
    wild, fall: write(fall), pave: write(pave), plant: write(plant), put: write(put), place: write(put),
    route: write((from: unknown, to: unknown, id?: string | RouteOptions, opts: RouteOptions = {}) => route(from, to, id, opts, true)),
    set: write(set), remove: write(remove), face: write(face),
    undo: read(async (steps: number = 1) => {
      if (!reach.has('undo')) return 'undo is not available here';
      return (await invoke('undo', { steps })).content;
    }),
    call: (name: string, args: Record<string, unknown> = {}) => {
      const tool = typeof name === 'string' && Object.prototype.hasOwnProperty.call(tools, name) ? tools[name] : undefined;
      return tool ? tool(args) : Promise.reject(new Error(`tools.${String(name).slice(0, 80)} is not available here; help() lists what is`));
    },
    tools,
    print, log: print, console: { log: print, warn: print, error: print },
    // A function's own error ends the script where it rose: the first is the one reported, and no later call runs.
    __fail: (err: unknown) => { firstError ??= err; closed = true; },
  };
  // An error rising in a kit function names it, so the script's author knows which call to mend.
  const SELF_NAMED = new Set(['R', 'Rect', 'print', 'log', '__fail', 'call']);
  const signed = (name: string, err: unknown): never => {
    if (err instanceof Error && !err.message.startsWith(name) && !/^[a-z]+\(/i.test(err.message)) err.message = `${name}(): ${err.message}`;
    throw err;
  };
  // An error the page's engine raised inside a kit function is put in the kit's words with the call's name (`inKitWords`).
  for (const [name, fn] of Object.entries(globals)) {
    if (typeof fn !== 'function' || SELF_NAMED.has(name) || fn === Rect) continue;
    const inner = fn as (...args: unknown[]) => unknown;
    // Named as the script knows it, so an error about the function names it.
    globals[name] = Object.defineProperty((...args: unknown[]): unknown => {
      try {
        sized(args);
      } catch (err) { return signed(name, err); }
      try {
        // A name the script passes (an id, a kind, a side) is one line, so no line of the kit's that repeats it breaks at it.
        const out = inner(...args.map((arg) => (Array.isArray(arg) && arg.some((v) => oneLineName(v) !== v) ? arg.map(oneLineName) : oneLineName(arg))));
        return out instanceof Promise ? out.catch((err: unknown) => signed(name, inKitWords(err, name))) : out;
      } catch (err) { return signed(name, inKitWords(err, name)); }
    }, 'name', { value: name });
  }
  globals.mirror = (r: Rect, axis: 'x' | 'y', within: Rect = region) => r.mirror(axis, within);

  return {
    globals, journal, writes,
    verified: () => verifiedAfterWrite,
    sketched: () => sketched,
    printed: () => lines.join('\n'),
    printedSize: () => Math.max(0, printedSize - 1),
    unread: () => writes.filter((w) => !wasRead(w.outcome)).map((w) => w.outcome.line),
    image: () => image,
    scene: () => scene,
    async drain() {
      let seen: Promise<unknown> | undefined;
      while (seen !== tail) { seen = tail; await tail; }
      if (firstError !== undefined) throw firstError;
    },
    close() { closed = true; },
    failure: () => firstError,
    deadline(test) { overdue = test; },
    pictureMs: () => pictureMs,
    workedMs: () => workedMs,
    waitedMs: () => waitedMs + (asking === undefined ? 0 : Date.now() - asking),
    halt: () => halt,
    withheld: () => withheld,
  };
}
