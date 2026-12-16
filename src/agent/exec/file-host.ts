/**
 * The tool host over a map held outside the page: one opened from a map file's text or begun on a
 * built-in planet. Its executor is the editor's own over a detached map, with the default rules and
 * their repairs, and every call goes through the tool door, so an edit lands or is refused as it is
 * in the page. It reads and writes text only: where a file lies is its caller's.
 */
import type { GridState } from '../../core/model/types';
import { createGridState, type PlanetStart } from '../../core/model/planet/template';
import { DEFAULT_MAP, MAP_LIST, MAP_TEMPLATES } from '../../config/maps';
import { createDefaultRegistry } from '../../rules';
import { createExecutor } from '../../state/executor';
import { applyRelocation } from '../../tools/repair';
import { classifyImport } from '../../io/import/kind';
import { readMapSave, type ImportRefusal, type ImportWarning } from '../../io/import/file';
import { applyOptionalSections } from '../../io/import/sections-restore';
import { ImportError } from '../../io/save/admission/import-error';
import { MAX_IMPORT_BYTES } from '../../io/save/admission/limits';
import { carrying, writeSaveFileAsRead } from '../../io/save/sections';
import { executeToolCall, type AgentToolDeps } from '../tools';
import { jobCells } from '../tools/cells';
import { drawShortlist } from '../tools/reading/shortlist';
import { scriptSession } from './executor';
import { createToolHost, type ToolHost } from './tool-host';

/** One map held for a session, with the host that edits it. */
export interface FileMap {
  host: ToolHost;
  planet: { id: string; width: number; height: number };
  /** Whether the map was edited since it was opened, begun or last saved. */
  changed(): boolean;
  /** The map as a save file the app's import opens, or the refusal of one past the size an import reads. Its custom
   *  tags, the notes that use them and its planet's name are written as the opened file held them. */
  save(): { text: string } | { refused: 'too-large' };
}

/** The built-in planets a map can be begun on. */
export const FILE_PLANETS: readonly { id: string; width: number; height: number }[] = MAP_LIST.map(({ id, width, height }) => ({ id, width, height }));

/** The planet a session begins on, the app's own first map. */
export const DEFAULT_FILE_PLANET: string = DEFAULT_MAP.id;

function fileMap(state: GridState, random: () => number): FileMap {
  const rules = createDefaultRegistry();
  const executor = createExecutor(state, rules);
  // What a job works from in the page: the one script session and the taken-back steps its executor adds
  // (`executor.ts:createExecutor`), and the materials the runner draws for it, here drawn once for the map.
  const deps: AgentToolDeps = {
    getState: () => state,
    getExecutor: () => executor,
    getRegion: () => [],
    takenBack: new Map(),
    script: scriptSession('lead'),
    shortlist: drawShortlist(random, jobCells(state, [])),
  };
  const top = (): unknown => { const entries = executor.getUndoEntries(); return entries[entries.length - 1]; };
  let saved = top();
  // Each call under an id of the map's own, which its undo steps and results are filed by.
  let calls = 0;
  return {
    host: createToolHost({ deps, rules, execute: (call) => executeToolCall({ id: `file-${++calls}`, ...call }, deps) }),
    planet: { id: state.template.id, width: state.template.width, height: state.template.height },
    changed: () => top() !== saved,
    save() {
      // No tool this host offers writes a text (the notes' edit needs the live editor, `ToolSpec.needs`), so every
      // text the map holds was read from the file it was opened from.
      const carry = carrying('annotations', 'notes', ...(state.generation ? ['generation' as const] : []), ...(state.provenance ? ['provenance' as const] : []));
      const file = writeSaveFileAsRead(state, { carry, pretty: false });
      if (!('refused' in file)) saved = top();
      return file;
    },
  };
}

/** A new map on the built-in planet `id`, as the app begins one; undefined for an id that names none. `random` draws the
 *  map's materials, as a job's are drawn. */
export function newFileMap(id: string, start: PlanetStart = 'flat', random: () => number = Math.random): FileMap | undefined {
  const template = Object.prototype.hasOwnProperty.call(MAP_TEMPLATES, id) ? MAP_TEMPLATES[id] : undefined;
  return template ? fileMap(createGridState(template, start), random) : undefined;
}

/**
 * The map a file's text holds, read as the app's import reads a map file: the same size bound, the same decision of
 * what the file is and the same reader, so what an import refuses is refused here with the same code. What stood under a
 * landmark is set back by the repair's own plan, as a save opened without an import surface is (`io/save/open-save.ts`).
 * The file's undo history and view are left in the file: the session's history begins empty.
 */
export async function openFileMap(
  text: string, name: string, random: () => number = Math.random,
): Promise<{ map: FileMap; warnings: ImportWarning[] } | ImportRefusal> {
  const file = new Blob([text]);
  if (file.size > MAX_IMPORT_BYTES) return { status: 'too-large' };
  if ((await classifyImport(file, name)).source !== 'map-save') return { status: 'unsupported' };
  try {
    const { parsed, integrity, loaded: { state, cleared, historyHolds } } = readMapSave(text);
    const sections = applyOptionalSections(parsed.file, { executor: null, state, setLayerLocked: () => {}, setCamera: () => {} }, historyHolds);
    const warnings: ImportWarning[] = sections.dropped.map((section) => ({ kind: 'dropped-section' as const, section }));
    if (cleared.objects + cleared.cells > 0) warnings.push({ kind: 'landmark-cleared', objects: cleared.objects, cells: cleared.cells });
    if (integrity === 'modified') warnings.push({ kind: 'modified-after-export' });
    if (cleared.report) applyRelocation(createExecutor(state, createDefaultRegistry()), state, cleared.report.plan);
    return { map: fileMap(state, random), warnings };
  } catch (e) {
    if (e instanceof ImportError) return { status: 'failed', code: e.code, source: 'json' };
    throw e;
  }
}
