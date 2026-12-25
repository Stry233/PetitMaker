/**
 * What the save file carries, as the JSON export's switches choose it: one record of section
 * choices, the reducer the switches drive, the live size estimate summed from per-section sizes
 * measured once, and the serializer options the choices make.
 */
import type { HistoryEntry } from '../../core/commands/command-apply';
import type { GridState, MapNotes } from '../../core/model/types';
import { clampNotes } from '../../core/model/notes';
import { RECENT_HISTORY_STEPS } from './facts';
import { SECTIONS, carrying, fieldByteLength, type ExportJsonOptions, type SectionKey, type SectionNeed, type SectionSizes } from '../save/sections';
import { MAX_IMPORT_BYTES } from '../save/admission/limits';

export { RECENT_HISTORY_STEPS };

export type HistoryDepth = 'all' | 'recent';

/** The choices a switch turns on and off: the sections, and pretty printing. */
export type JsonSectionKey = SectionKey | 'pretty';

export interface JsonSections extends Record<JsonSectionKey, boolean> {
  historyDepth: HistoryDepth;
  /** The notes switch was turned by hand or by a prepared choice: it no longer follows the map. */
  notesTurned: boolean;
}

/** Which optional sections the open map can carry at all. */
type JsonSectionAvailability = Record<SectionNeed, boolean>;

/** What `state`'s map has of the data a section needs, nothing without a map; `conversation` is
 *  whether the assistant keeps a conversation with it, which the map itself does not hold. */
export function sectionAvailability(state: Pick<GridState, 'generation' | 'provenance'> | null | undefined, conversation = false): JsonSectionAvailability {
  return { generation: !!state?.generation, provenance: !!state?.provenance, conversation: !!state && conversation };
}

/** Whether a file can carry `key` at all: a section that needs map data only where the map has it. */
export function sectionAvailable(key: SectionKey, available: JsonSectionAvailability): boolean {
  const spec = SECTIONS.find((section) => section.key === key);
  return !spec || !('needs' in spec) || available[spec.needs];
}

type JsonSectionAction =
  | { type: 'toggle'; key: JsonSectionKey }
  | { type: 'set'; key: JsonSectionKey; on: boolean }
  /** The map gained a title or a description while the window stands open. */
  | { type: 'written' }
  | { type: 'depth'; depth: HistoryDepth }
  /** Choices made outside the window, laid over the ones standing. */
  | { type: 'apply'; choices: Partial<JsonSections> };

/** Whether `state`'s map has a title or a description, which a new export of it then carries. */
export function mapHasNotes(state: Pick<GridState, 'notes'> | null | undefined): boolean {
  return clampNotes(state?.notes) !== undefined;
}

/** The file a window opens on: the sections carried by default, those that need map data where the
 *  map has it, and the title and description where the map has either (`hasNotes`), so the window
 *  of a map with neither opens with their fields folded. A section carried only by choice is off. */
export function initialSections(available: JsonSectionAvailability, hasNotes: boolean): JsonSections {
  const sections = Object.fromEntries(SECTIONS.map((spec) => {
    const byDefault = 'byDefault' in spec ? spec.byDefault : undefined;
    return [spec.key, byDefault !== false && ('needs' in spec ? available[spec.needs] : byDefault === true || (byDefault === 'written' && hasNotes))];
  }));
  return { ...sections as Record<SectionKey, boolean>, pretty: false, historyDepth: 'all', notesTurned: false };
}

/** The notes: the one section measured live as it is typed, every other once per opening, and the
 *  one whose switch follows the map until a hand turns it (`notesTurned`). */
const NOTES_SECTION: SectionKey = 'notes';

/** A choice of the notes made by hand or prepared outside stands from then on; until one is made the
 *  switch comes on once the map gains a title or a description (`written`), as one typed for the
 *  picture while this window stands open, and never goes off by itself, so the fields never fold
 *  under a hand that is clearing them. */
export function sectionsReducer(state: JsonSections, action: JsonSectionAction): JsonSections {
  switch (action.type) {
    case 'toggle': return { ...state, [action.key]: !state[action.key], notesTurned: state.notesTurned || action.key === NOTES_SECTION };
    case 'set': {
      const notesTurned = state.notesTurned || action.key === NOTES_SECTION;
      return state[action.key] === action.on && state.notesTurned === notesTurned ? state : { ...state, [action.key]: action.on, notesTurned };
    }
    case 'written': return state.notesTurned || state.notes ? state : { ...state, notes: true };
    case 'depth': return state.historyDepth === action.depth ? state : { ...state, historyDepth: action.depth };
    case 'apply': return { ...state, ...action.choices, notesTurned: state.notesTurned || action.choices.notes !== undefined };
  }
}

/** Each section as carried: a choice the map cannot honour (no recipe, no provenance) counts as off. */
function carriedSections(sections: JsonSections, available: JsonSectionAvailability): Record<SectionKey, boolean> {
  return Object.fromEntries(SECTIONS.map(({ key }) => [key, sections[key] && sectionAvailable(key, available)])) as Record<SectionKey, boolean>;
}

export const historyDepthSteps = (depth: HistoryDepth): 'all' | number => (depth === 'all' ? 'all' : RECENT_HISTORY_STEPS);

/** The serializer options that measure every section but the notes, for `sectionSizeFormats`. */
export function measuringOptions(
  history: ExportJsonOptions['history'], session: ExportJsonOptions['session'], conversation?: ExportJsonOptions['conversation'],
): ExportJsonOptions {
  return {
    carry: carrying(...SECTIONS.map(({ key }) => key).filter((key) => key !== NOTES_SECTION)),
    ...(history ? { history } : {}), ...(session ? { session } : {}), ...(conversation ? { conversation } : {}), pretty: false,
  };
}

/** The notes' size as the file writes them, measured on their own so typing never serializes the history. */
export function notesByteLength(notes: MapNotes | undefined, pretty: boolean): number {
  return fieldByteLength('notes', notes, pretty);
}

/** The file's estimated size: the carried sections' measured sizes plus the notes, measured live. The
 *  written file adds the manifest's integrity code. */
export function estimatedTotal(sizes: SectionSizes, sections: JsonSections, available: JsonSectionAvailability, notesBytes: number): number {
  const carried = carriedSections(sections, available);
  return SECTIONS.reduce((sum, { key }) => sum + (key !== NOTES_SECTION && carried[key] ? sizes[key] : 0), sizes.core + sizes.manifest + notesBytes);
}

/** What the written file may add to `estimatedTotal`: the manifest's integrity code, and the notes'
 *  attribution, which the estimate reads before the file is sealed. */
const SEAL_ALLOWANCE = 1024;

/** The history section's size at each depth, in the format the file is written in. */
export type HistorySizes = Record<HistoryDepth, number>;

/** Which choices fit in a file an import opens (`MAX_IMPORT_BYTES`): each history depth beside
 *  everything else chosen but the conversation, and the conversation beside the history carried. */
interface SizeFit {
  depths: Record<HistoryDepth, boolean>;
  conversation: boolean;
}

/** What fits of `sections` (`SizeFit`): the history first, at the depths that fit, and the
 *  conversation in the room the history leaves, so a conversation gives way to the history. */
export function sizeFit(
  sizes: SectionSizes, history: HistorySizes, sections: JsonSections, available: JsonSectionAvailability, notesBytes: number,
): SizeFit {
  const room = MAX_IMPORT_BYTES - SEAL_ALLOWANCE;
  const rest = estimatedTotal({ ...sizes, history: 0, conversation: 0 }, sections, available, notesBytes);
  const depths: Record<HistoryDepth, boolean> = { all: rest + history.all <= room, recent: rest + history.recent <= room };
  const depth = fittedDepth(sections.historyDepth, depths);
  const carried = sections.history && depth !== null ? history[depth] : 0;
  return { depths, conversation: rest + carried + sizes.conversation <= room };
}

/** The depth a file carries of `chosen`: itself where it fits, else the shorter one that does; none
 *  where neither fits. */
function fittedDepth(chosen: HistoryDepth, depths: Record<HistoryDepth, boolean>): HistoryDepth | null {
  return depths[chosen] ? chosen : depths.recent ? 'recent' : null;
}

/** The choices as a file can carry them (`sizeFit`): the history at a depth that fits or not at all,
 *  and the conversation only where it fits beside it. The window's own choices stand, so a choice that
 *  fits again comes back. */
export function fittedSections(sections: JsonSections, fit: SizeFit): JsonSections {
  const depth = fittedDepth(sections.historyDepth, fit.depths);
  return {
    ...sections,
    history: sections.history && depth !== null,
    historyDepth: depth ?? sections.historyDepth,
    conversation: sections.conversation && fit.conversation,
  };
}

/** The serializer options the choices make; history, session and conversation are read as the file is written. */
export function exportOptionsFor(sections: JsonSections, available: JsonSectionAvailability, notes: MapNotes | null, read: {
  history: () => HistoryEntry[];
  session: () => NonNullable<ExportJsonOptions['session']>;
  /** The assistant's conversation of the map, or none; absent where the caller has no assistant. */
  conversation?: () => ExportJsonOptions['conversation'] | null;
}): ExportJsonOptions {
  const carry = carriedSections(sections, available);
  carry.notes &&= !!notes;
  const conversation = carry.conversation ? read.conversation?.() : undefined;
  return {
    carry,
    ...(carry.notes && notes ? { notes } : {}),
    ...(carry.history ? { history: { entries: read.history(), depth: historyDepthSteps(sections.historyDepth) } } : {}),
    ...(carry.session ? { session: read.session() } : {}),
    ...(conversation ? { conversation } : {}),
    pretty: sections.pretty,
  };
}
