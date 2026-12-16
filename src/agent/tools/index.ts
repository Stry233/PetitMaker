// Barrel: the agent tool surface (registry, dispatch, map context and the dependency contract).
export {
  TOOLS, TOOL_FACTS,
  checkToolArgs, executeToolCall, hostTools, pageHostTools, roleToolNames, toolFacts, wireSchemas,
} from './registry';
export type { HostTool } from './registry';
export { TOOL_NAMES } from './names';
export { boundsReading, buildMapContext } from './defs/inspect';
export { forkedSession } from './script/run';
export type { AgentToolDeps } from './deps';
