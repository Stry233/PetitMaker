/**
 * The tool manager's door: what owns the active tool and composes the editor's tool set.
 *
 * `host.ts:createToolHost` builds the host, with the feature channels, that the app, the Help
 * figures and the tests run tools on; `tool-manager.ts` holds the tools, builds their context from
 * the arming source and host channels its caller supplies, and routes the pointer to the active
 * one; `tool-set.ts` is the editor's tool set and what each tool declares about itself. This
 * folder names every pointer tool, and no tool imports it; the contract they write against is
 * `pointer/runtime`.
 */
export { ToolManager, type ToolManagerDeps } from './tool-manager';
export { createToolHost } from './host';
export { toolDeclares } from './tool-set';
