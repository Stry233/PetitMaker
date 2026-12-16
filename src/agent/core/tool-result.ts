/**
 * What a settled tool result says about the map, read from its structured fields only. The governor,
 * the panel projection and a hand-over's summed result all classify results here, never from result prose.
 * A loop-authored note standing as a result is filed here, so it carries the field its readers ask.
 */
import type { StepWork, ToolResultDetail } from './types';

type ResultFields = { write?: boolean; isError: boolean; detail?: ToolResultDetail };

/** A loop-authored note (`core/loop/request/nudges.ts`) as the failed result standing where a tool's own answer would be. */
export function loopNoteResult(content: string, detail: ToolResultDetail = {}): { content: string; isError: true; detail: ToolResultDetail } {
  return { content, isError: true, detail: { ...detail, loopNote: true } };
}

/** Whether a write left edits on the map, including the retained part of a partial rollback. */
export function retainedWrite(result: ResultFields): boolean {
  if (!result.write || (result.detail?.reverted && !result.detail.partialRevert)) return false;
  const { cells, objects, partialRevert } = result.detail ?? {};
  if (cells !== undefined || objects !== undefined) return (cells ?? 0) + (objects ?? 0) > 0;
  return partialRevert === true || !result.isError;
}

/** How a result settled: rolled back by post-stroke rules, refused by the region lock, failed, or ok. */
type ResultStatus = 'revert' | 'blocked' | 'error' | 'ok';

export function resultStatus(result: Omit<ResultFields, 'write'>): ResultStatus {
  if (result.detail?.reverted) return 'revert';
  if (result.detail?.regionBlocked) return 'blocked';
  if (result.isError) return 'error';
  return 'ok';
}

/** Whether a result stamped as a write only looked at the map: a step of several calls, none of them an edit. */
export function onlyRead(result: Pick<ResultFields, 'detail'>): boolean {
  const work = result.detail?.work;
  return work !== undefined && !work.some((entry) => entry.write);
}

/**
 * The tools a step of several calls reads as, the first naming it: its edits that landed, the one that
 * changed most first; else the edits it tried; else what it read. Empty where the step kept no work.
 */
export function workTools(work: readonly StepWork[] | undefined): string[] {
  if (!work) return [];
  const edits = work.filter((entry) => entry.write);
  const landed = edits.filter((entry) => entry.calls > 0).sort((a, b) => b.cells + b.objects - (a.cells + a.objects));
  return (landed.length > 0 ? landed : edits.length > 0 ? edits : work).map((entry) => entry.name);
}
