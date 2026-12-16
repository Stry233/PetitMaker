/**
 * What help() answers a script: the tools its role reaches, one tool's arguments as a provider is shown them, and
 * where a kit function is described.
 */
import { REMOVE_KINDS, REMOVE_PAVING_RULE } from './thing-writes';

/** What help() reads of a run. */
interface HelpSource {
  /** The tools the role's script reaches as `tools.<name>`. */
  reach: ReadonlySet<string>;
  host: { schema(name: string): { description: string; parameters: Record<string, unknown> } | undefined };
  /** Whether a name is a kit function of the run. */
  isKit(name: string): boolean;
}

/** The help() of one run. */
export function createHelp({ reach, host, isKit }: HelpSource): (name?: string) => string {
  function help(name?: string): string {
    if (!name) return `tools.<name>(args) reaches: ${[...reach].filter((n) => host.schema(n)).join(', ')}. help('name') prints one.`;
    if (name === 'set') {
      const props = (host.schema('place_set')?.parameters.properties ?? {}) as Record<string, { enum?: unknown[]; description?: string }>;
      return `set(kind, r, {facing, theme, series}) lays one furniture group whole. Kinds: ${props.kind?.description ?? ''} Themes: ${(props.theme?.enum ?? []).map(String).join(', ')}.`;
    }
    if (name === 'remove') return `remove(r | ids, {kind}): kind is an item id or one of ${REMOVE_KINDS.join(', ')}; ${REMOVE_PAVING_RULE}.`;
    if (isKit(name)) return `${name} is a kit function: your instructions describe it under ACTING BY SCRIPT. help('name') prints a tools.<name>.`;
    const schema = host.schema(name);
    if (!schema || !reach.has(name)) return `No tool "${name}" here. ${help()}`;
    const props = (schema.parameters.properties ?? {}) as Record<string, { type?: unknown; enum?: unknown[]; description?: string }>;
    const required = new Set((schema.parameters.required as string[] | undefined) ?? []);
    const args = Object.entries(props).map(([key, p]) => {
      const kind = p.enum ? p.enum.slice(0, 14).map(String).join('|') + (p.enum.length > 14 ? '|...' : '') : String(p.type ?? 'any');
      return `  ${key}${required.has(key) ? '' : '?'}: ${kind}${p.description ? ` (${p.description.slice(0, 160)})` : ''}`;
    });
    return `tools.${name}({...}): ${schema.description}\nArguments:\n${args.join('\n')}`;
  }

  return help;
}
