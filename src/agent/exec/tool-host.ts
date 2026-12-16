/**
 * A tool host: what a caller that is not the in-app loop is given of the assistant's tools. It lists
 * the tools it offers, runs one call and gives the game's rules, the catalogue, the skills and the map
 * to read, each in the words the assistant's own model reads. A host is its wiring: it offers the
 * registry's tools whose needs are among the seams it wires (`tools/registry.ts:hostTools`) and runs
 * every call through the executor it was given, so two hosts differ in nothing but that wiring.
 */
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { unknownTool } from '../core/loop/request/nudges';
import { guideSections, type GuideSections } from '../prompts/index';
import { SKILLS } from '../skills';
import { buildMapContext, hostTools, pageHostTools, type AgentToolDeps, type HostTool } from '../tools';
import { skillReading, skillsListing } from '../tools/defs/job';
import type { ToolCall, ToolOutcome } from '../tools/spec';

/** One text a host gives to read. `state` marks the one read from the host's map as it stands, where the others are
 *  the app's own and the same for every map. */
export interface HostResource { uri: string; name: string; description: string; mimeType: 'text/plain' | 'text/markdown'; state?: true }

/** What a call answers: the tool's own words, whether it was refused or failed, and its picture as a data URL. */
export interface HostAnswer { content: string; isError: boolean; image?: string }

export interface ToolHost {
  tools(): Promise<HostTool[]>;
  /** Runs one call. A name the host does not offer, a refused argument and a rule's refusal each answer as the
   *  in-app assistant is answered, with `isError`; nothing is thrown for them. `signal` withdraws the call where the
   *  host can: one that had not begun does not run, and what an edit under way does with it is the host's. */
  call(name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<HostAnswer>;
  resources(): Promise<HostResource[]>;
  /** A listed resource's text, or undefined for a URI the host does not list. */
  read(uri: string): Promise<string | undefined>;
}

interface HostWiring {
  /** The seams the host wires over its map. What it has is what is defined here. */
  deps: AgentToolDeps;
  /** Runs one call as the host's executor does, under an id of the executor's own. */
  execute(call: Pick<ToolCall, 'name' | 'input'>, signal?: AbortSignal): Promise<ToolOutcome>;
  /** The rules the map's executor judges by, which the rules reading lists. */
  rules: RuleDispatcher;
}

const SCHEME = 'petitmaker://';
const GUIDE: readonly { part: keyof GuideSections; name: string; description: string }[] = [
  { part: 'rules', name: 'Building rules', description: 'Every rule an edit is judged by, and how a refusal reads.' },
  { part: 'traits', name: 'Placement traits', description: 'What each trait the catalogue names requires of the ground an item stands on.' },
  { part: 'catalog', name: 'Catalogue', description: 'Every item by category with its id, footprint, traits and load.' },
  { part: 'script', name: 'Script kit', description: 'The functions a run_script program has in scope.' },
];
const MAP_URI = `${SCHEME}map`;
const SKILLS_URI = `${SCHEME}skills`;
const skillUri = (name: string): string => `${SKILLS_URI}/${name}`;

/** The readings every host lists, which are the same for every map but the map's own: the list alone, no text. */
function listedResources(): HostResource[] {
  return [
    { uri: MAP_URI, name: 'Map', description: 'The open map as the assistant reads it before an order: its size, load, notes and an overview.', mimeType: 'text/plain', state: true },
    ...GUIDE.map(({ part, name, description }) => ({ uri: `${SCHEME}guide/${part}`, name, description, mimeType: 'text/markdown' as const })),
    { uri: SKILLS_URI, name: 'Skills', description: 'The build playbooks by name.', mimeType: 'text/plain' },
    ...Object.entries(SKILLS).map(([name, skill]) => ({ uri: skillUri(name), name: skill.title, description: skill.description, mimeType: 'text/markdown' as const })),
  ];
}

/** What a page's host lists, known without a page: its tools (`tools/registry.ts:pageHostTools`) and its readings by
 *  name. The local program's live mode lists these before a tab is connected, since an agent host may read a list once. */
export interface PageOffer { tools: HostTool[]; resources: HostResource[] }
export function pageOffer(): PageOffer {
  return { tools: pageHostTools(), resources: listedResources() };
}

export function createToolHost(wiring: HostWiring): ToolHost {
  const { deps } = wiring;
  const tools = (): HostTool[] => hostTools(deps);
  const call = async (name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<HostAnswer> => {
    if (!tools().some((tool) => tool.name === name)) return { content: unknownTool(name), isError: true };
    const result = await wiring.execute({ name, input }, signal);
    return { content: result.content, isError: result.isError, ...(result.image ? { image: result.image.dataUrl } : {}) };
  };
  return {
    tools: async () => tools(),
    call,
    resources: async () => listedResources(),
    read: async (uri) => {
      if (uri === MAP_URI) return buildMapContext(deps.getState(), deps.getRegion(), deps);
      const part = GUIDE.find((entry) => uri === `${SCHEME}guide/${entry.part}`)?.part;
      if (part) return guideSections(wiring.rules, { uiLocale: deps.interfaceLanguage?.() })[part];
      if (uri === SKILLS_URI) return skillsListing();
      const skill = Object.entries(SKILLS).find(([name]) => uri === skillUri(name))?.[1];
      return skill ? skillReading(skill) : undefined;
    },
  };
}
