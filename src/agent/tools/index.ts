// Barrel: the agent tool surface (registry, dispatch, map context and the dependency contract).
export {
  TOOLS, TOOL_FACTS,
  checkToolArgs, executeToolCall, roleToolNames, toolFacts, wireSchemas,
} from './registry';
export { TOOL_NAMES } from './names';
export { boundsReading, buildMapContext } from './defs/inspect';
export type { AgentToolDeps } from './deps';
