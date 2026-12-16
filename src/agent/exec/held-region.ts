/**
 * The assistant's region on the page after a reload. Painted regions are page state, so a page that
 * reads a held job from storage has none: this puts the job's region back as the assistant's, and
 * the map and the panel show where the job goes on working. The job itself is bound by its order's
 * record at every launch (`runner.ts:launch`), whatever stands here.
 */
import type { SessionLog } from '../core/log';
import { jobRegion } from '../core/loop/job/job-reads';
import { panelView, useAgentSession } from '../session/session-store';
import { regionOf } from '../../state/editing/region';
import { useEditorStore } from '../../state/store';

/** The stored logs already looked at: one look each, so a region cleared since stays cleared. */
const looked = new WeakSet<SessionLog>();

/** Puts the region of the job a stored session holds back on the open map, where its order names
 *  that map and no region was painted since. */
function putBack(): void {
  const session = useAgentSession.getState();
  const editor = useEditorStore.getState();
  if (!session.restored || !editor.gridState || looked.has(session.log)) return;
  looked.add(session.log);
  const view = panelView(session);
  const held = view.held ? view.current ?? view.jobs[view.jobs.length - 1] : undefined;
  if (!held || (held.mapId !== undefined && held.mapId !== editor.gridState.template.id)) return;
  const cells = jobRegion(session.log);
  if (cells && cells.length > 0 && regionOf(editor, 'agent').length === 0) editor.setRegion(cells, 'agent');
}

/** Keeps that look current as a stored session is read or a map opens; returns the stop. */
export function watchHeldRegion(): () => void {
  putBack();
  const offSession = useAgentSession.subscribe((now, before) => { if (now.log !== before.log || now.restored !== before.restored) putBack(); });
  const offMap = useEditorStore.subscribe((now, before) => { if (now.gridState !== before.gridState) putBack(); });
  return () => { offSession(); offMap(); };
}
