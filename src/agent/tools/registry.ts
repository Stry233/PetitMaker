/**
 * The tool surface: every `ToolSpec` by name, and everything derived from them. The wire schemas,
 * the tool facts the approval gate reads, the helper surface and dispatch all read `TOOLS`, so a tool
 * cannot be offered without a handler, run without a schema, or edit the map without passing the gate.
 */
import { getAnnotationsTool, removeAnnotationTool, setAnnotationTool } from './defs/annotations';
import { listAppActionsTool, runAppActionTool } from './defs/app-actions';
import { argError } from './feedback';
import { copyAreaTool, mirrorAreaTool, replaceObjectsTool } from './defs/pattern';
import { placeSetTool } from './defs/furnish';
import { checkBuildTool } from './defs/check';
import { raisePlatformTool } from './defs/raise-platform';
import { layRouteTool } from './defs/route';
import { drawAreaTool } from './defs/draw';
import { scriptTool } from './script/run';
import type { ScriptSession } from './deps';
import {
  askUserTool, delegateTaskTool, listSkillsTool, loadSkillTool, redoTool, suggestReplyTool, undoTool, updatePlanTool,
} from './defs/job';
import { toolCrashed, unknownTool } from '../core/loop/request/nudges';
import { loopNoteResult } from '../core/tool-result';
import type { GuideTools, ToolFacts } from '../core/tool-facts';
import type { AgentToolDeps } from './deps';
import { callFootprint } from './geometry';
import {
  evaluateMapTool, findSpeckleTool, getCatalogItemTool, getObjectsTool, getSelectionTool, inspectRegionTool, viewMapTool,
} from './defs/inspect';
import { TOOL_NAMES, type ToolName } from './names';
import { buildRoadTool, placeObjectTool, removeObjectTool, rotateObjectTool, scatterObjectsTool } from './defs/objects';
import { checkArgs, toJsonSchema, type Shape } from './schema';
import { findBridgeSitesTool, findFlatAreasTool, findRampSitesTool } from './defs/search';
import type { ToolCall, ToolOutcome, ToolResult, ToolSchema, ToolSpec } from './spec';
import { freeToWrite, heldResult, historyChange } from './stroke';
import { clearAreaTool, eraseTerrainTool, paintTerrainTool, trimCornerTool } from './defs/terrain';
import { carveRiverTool, sculptTerraceTool, sculptWallTool, sinkPoolTool } from './defs/terraform';

/** run_script over this registry: its nested calls are this module's own dispatch. */
const runScriptTool = scriptTool({
  run: (call, deps) => executeToolCall(call, deps),
  schema: (name) => {
    const spec = toolSpec(name);
    return spec?.run && name !== 'run_script' ? { description: spec.description, parameters: toJsonSchema(spec.input) } : undefined;
  },
  reach: (role) => scriptReach(role),
  facts: {
    access: (name) => toolSpec(name)?.access,
    verifies: (name) => toolSpec(name)?.verifies === true,
    sketches: (name) => toolSpec(name)?.sketches === true,
    annotates: (name) => toolSpec(name)?.annotates === true,
    delivers: (name) => toolSpec(name)?.delivers === true,
  },
});

export const TOOLS = {
  get_annotations: getAnnotationsTool,
  set_annotation: setAnnotationTool,
  remove_annotation: removeAnnotationTool,
  inspect_region: inspectRegionTool,
  get_objects: getObjectsTool,
  get_selection: getSelectionTool,
  get_catalog_item: getCatalogItemTool,
  view_map: viewMapTool,
  evaluate_map: evaluateMapTool,
  update_plan: updatePlanTool,
  ask_user: askUserTool,
  list_app_actions: listAppActionsTool,
  run_app_action: runAppActionTool,
  suggest_reply: suggestReplyTool,
  paint_terrain: paintTerrainTool,
  erase_terrain: eraseTerrainTool,
  place_object: placeObjectTool,
  remove_object: removeObjectTool,
  rotate_object: rotateObjectTool,
  trim_corner: trimCornerTool,
  find_flat_areas: findFlatAreasTool,
  scatter_objects: scatterObjectsTool,
  sculpt_terrace: sculptTerraceTool,
  sculpt_wall: sculptWallTool,
  sink_pool: sinkPoolTool,
  raise_platform: raisePlatformTool,
  copy_area: copyAreaTool,
  replace_objects: replaceObjectsTool,
  mirror_area: mirrorAreaTool,
  place_set: placeSetTool,
  check_build: checkBuildTool,
  carve_river: carveRiverTool,
  clear_area: clearAreaTool,
  find_speckle: findSpeckleTool,
  find_bridge_sites: findBridgeSitesTool,
  find_ramp_sites: findRampSitesTool,
  build_road: buildRoadTool,
  lay_route: layRouteTool,
  draw_area: drawAreaTool,
  list_skills: listSkillsTool,
  load_skill: loadSkillTool,
  delegate_task: delegateTaskTool,
  run_script: runScriptTool,
  undo: undoTool,
  redo: redoTool,
} satisfies Record<ToolName, ToolSpec<Shape>>;

/** The spec a name declares, or undefined for a name no tool has. */
function toolSpec(name: string): ToolSpec<Shape> | undefined {
  return (TOOLS as Partial<Record<string, ToolSpec<Shape>>>)[name];
}

const schemaOf = (name: ToolName): ToolSchema => {
  const spec = TOOLS[name] as ToolSpec<Shape>;
  return {
    name,
    description: spec.description,
    input: spec.input,
    // Emitted on read: an enum may come from data registered after this module loads.
    get inputSchema() { return toJsonSchema(spec.input); },
  };
};

/** Every tool as the parent job's provider is shown it, in wire order. */
const TOOL_SCHEMAS: ToolSchema[] = TOOL_NAMES.map(schemaOf);

/**
 * What a delegated helper is offered: a helper builds one place, so it reads its ground, draws the
 * place, stands and removes single things and furniture sets, joins paths and checks its work. The area-wide brushes,
 * the macros, planning ink and the history stay with the lead.
 */
const HELPER_TOOLS: readonly ToolName[] = [
  'inspect_region', 'get_objects', 'get_catalog_item', 'view_map', 'check_build',
  'find_flat_areas', 'find_bridge_sites', 'find_ramp_sites',
  'draw_area', 'carve_river', 'place_object', 'place_set', 'remove_object', 'rotate_object', 'clear_area', 'lay_route',
  'list_skills', 'load_skill',
];

/** What each role is offered on the wire: the script and the harness's own tools. Every other tool is reached inside a script. */
const LEAD_WIRE: readonly ToolName[] = [
  'run_script', 'update_plan', 'ask_user', 'suggest_reply', 'list_skills', 'load_skill', 'delegate_task', 'list_app_actions', 'run_app_action', 'undo', 'redo',
];
const DISTRICT_WIRE: readonly ToolName[] = ['run_script', 'update_plan', 'list_skills', 'load_skill'];
const HELPER_WIRE: readonly ToolName[] = ['run_script', 'list_skills', 'load_skill'];

const offered = (names: readonly ToolName[]): ToolSchema[] => TOOL_SCHEMAS.filter((t) => names.includes(t.name as ToolName));
const SUBAGENT_TOOL_SCHEMAS: ToolSchema[] = offered(HELPER_WIRE);
const LEAD_TOOL_SCHEMAS: ToolSchema[] = offered(LEAD_WIRE);

/** The tools a role's script reaches as `tools.<name>`: the role's own set, the script itself left out. */
function scriptReach(role: ScriptSession['role']): readonly string[] {
  const names: readonly string[] = role === 'helper' ? HELPER_TOOLS : role === 'district' ? DISTRICT_TOOLS : TOOL_NAMES;
  return names.filter((name) => name !== 'run_script');
}

/** Every tool a role's executor runs by name: what it is offered and what its scripts reach. */
export function roleToolNames(opts?: { subagent?: boolean; district?: boolean }): string[] {
  const role = opts?.subagent ? 'helper' : opts?.district ? 'district' : 'lead';
  return [...new Set([...wireSchemas(opts).map((s) => s.name), ...scriptReach(role)])];
}

/** What a district lead is offered: a helper's tools, and what it takes to plan an area and lay one side as the mirror of the other. */
const DISTRICT_TOOLS: readonly ToolName[] = [
  ...HELPER_TOOLS, 'set_annotation', 'get_annotations', 'remove_annotation', 'update_plan', 'mirror_area', 'copy_area',
];

const DISTRICT_TOOL_SCHEMAS: ToolSchema[] = offered(DISTRICT_WIRE);

/** The tools the loop's advice names, by what each offers. */
const GUIDES: GuideTools = {
  inspect: 'look(r)', view: 'view(r)', score: 'tools.evaluate_map()', skill: 'load_skill', search: 'sites(...) or fits(...)',
  helper: 'delegate_task', sketch: 'tools.get_annotations()',
};

/** The registry as the harness reads it, without naming a tool. */
export const TOOL_FACTS: ToolFacts = {
  access: (name) => toolSpec(name)?.access,
  verifies: (name) => toolSpec(name)?.verifies === true,
  sketches: (name) => toolSpec(name)?.sketches === true,
  annotates: (name) => toolSpec(name)?.annotates === true,
  delivers: (name) => toolSpec(name)?.delivers === true,
  nests: (name) => toolSpec(name)?.nests === true,
  footprint: callFootprint,
  guides: GUIDES,
};

/** The facts over one job's dependencies: a tool whose approval follows its arguments answers from them. */
export function toolFacts(deps: AgentToolDeps): ToolFacts {
  return { ...TOOL_FACTS, gateLevel: (name, input) => toolSpec(name)?.gate?.(deps, input) };
}

/** The schemas a provider is sent at the requested execution depth. */
export function wireSchemas(opts?: { subagent?: boolean; district?: boolean }): { name: string; description: string; parameters: Record<string, unknown> }[] {
  const schemas = opts?.subagent ? SUBAGENT_TOOL_SCHEMAS : opts?.district ? DISTRICT_TOOL_SCHEMAS : LEAD_TOOL_SCHEMAS;
  return schemas.map((s) => ({ name: s.name, description: s.description, parameters: s.inputSchema }));
}

/** One tool as a host outside the loop offers it: the schema a provider is sent, and whether a call can change nothing. */
export interface HostTool { name: string; description: string; parameters: Record<string, unknown>; readOnly: boolean }

/** The tools with a handler whose every need `wires` answers for, in wire order. A protocol tool has no handler,
 *  since the in-app loop answers it, so no host but that loop offers one. */
function offeredBy(wires: (seam: keyof AgentToolDeps) => boolean): HostTool[] {
  return TOOL_SCHEMAS.flatMap((schema) => {
    const spec = toolSpec(schema.name)!;
    if (!spec.run || spec.needs?.some((seam) => !wires(seam))) return [];
    const readOnly = spec.access === 'read' && !spec.reaches && !spec.nests;
    return [{ name: schema.name, description: schema.description, parameters: schema.inputSchema, readOnly }];
  });
}

/** What a host that wires `has` offers: every tool with a handler whose `needs` the host wires. */
export function hostTools(has: Partial<AgentToolDeps>): HostTool[] {
  return offeredBy((seam) => has[seam] !== undefined);
}

/**
 * What the page offers a caller outside the app, known without a page: the page wires every seam a tool may need (the
 * rendered view, the selection, the app's commands, the notes' edit), so it is every tool with a handler. The local
 * program lists these before a tab is connected; a connected tab's own list, made from its wiring by `hostTools`, is
 * the same.
 */
export function pageHostTools(): HostTool[] {
  return offeredBy(() => true);
}

/** A call's arguments checked against its tool's schema before anything runs: the accepted
 *  arguments, or the refusal naming the first problem. A name with no tool passes through. */
export function checkToolArgs(name: string, input: Record<string, unknown> | undefined): { input: Record<string, unknown> } | { refusal: ToolOutcome } {
  const spec = toolSpec(name);
  if (!spec) return { input: input ?? {} };
  const checked = checkArgs(spec.input, input);
  if (checked.ok) return { input: checked.value };
  const example = typeof spec.example === 'function' ? spec.example() : spec.example;
  return { refusal: argError(`${checked.problem} Nothing was changed.`, example) };
}

/**
 * Whether a call can reach the map's history or an edit the user has in flight: every tool that is not a reading, unless
 * its own answer says otherwise (an app action by its command's effect). A tool that edits only through calls of other
 * tools reaches nothing itself: each of those calls passes the door on its own.
 */
function reachesMap(spec: ToolSpec<Shape>, deps: AgentToolDeps, input: Record<string, unknown>): boolean {
  if (spec.nests) return false;
  return spec.reaches ? spec.reaches(deps, input) : spec.access !== 'read';
}

export async function executeToolCall(call: ToolCall, deps: AgentToolDeps): Promise<ToolResult> {
  let body: ToolOutcome;
  const history = deps.getExecutor().getUndoEntries();
  // The only place the call id reaches the provenance source, which tells an edit approved at this
  // call's gate from one run under an approval of the rest of its job for the export disclosure's
  // `aiAccepted` count.
  const scoped: AgentToolDeps = deps.getProvenanceSource
    ? { ...deps, getProvenanceSource: () => deps.getProvenanceSource!(call.id) }
    : deps;
  try {
    const spec = toolSpec(call.name);
    const args = checkToolArgs(call.name, call.input);
    // The one door: a call that can reach the map's history or an edit in flight waits here for a stroke the user or a
    // generation run holds open, and is refused where that one stays open. Nothing behind the door runs under such a stroke.
    const held = spec?.run && !('refusal' in args) && reachesMap(spec, scoped, args.input) && !(await freeToWrite(scoped));
    body = !spec?.run
      ? { isError: true, content: unknownTool(call.name) }
      : 'refusal' in args ? args.refusal : held ? heldResult(scoped) : await spec.run(scoped, args.input);
  } catch (err) {
    body = loopNoteResult(toolCrashed(err));
  }
  // A call that may edit the map says what it did to the history even where it did nothing, so its
  // result reads apart from one stored before calls were measured.
  const measured = historyChange(deps.getExecutor(), history, toolSpec(call.name)?.access !== 'read');
  return { toolCallId: call.id, ...body, ...(measured.history ? { detail: { ...body.detail, ...measured } } : {}) };
}
