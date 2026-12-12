/* The kept pictures of the session's jobs (`agent/panel/site-pictures.ts`), as the window takes and shows them. */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { sitePictures, type PanelView, type PictureTaking, type SitePictures } from '../../../agent/panel';
import { useAgentSession } from '../../../agent/boot';
import { useEditorStore } from '../../../state/store';
import { takeCellShot } from '../parts/map-shot';
import { siteFrame } from './site';

/** A site picture's long side in px: the window's picture at twice its width. */
export const SITE_PX = 960;

const TAKING: PictureTaking = { frame: siteFrame, take: takeCellShot, px: SITE_PX };

/** The kept pictures of `view`'s jobs. `restored` holds for a session read back from storage, whose
 *  standing job was not started on this page. */
export function useSitePictures(view: PanelView, restored: boolean): SitePictures {
  const grid = useEditorStore((s) => s.gridState);
  const log = useAgentSession((s) => s.log);
  const store = useMemo(() => sitePictures(log, TAKING), [log]);
  useEffect(() => { store.watch(view, restored, grid); }, [store, view, restored, grid]);
  return useSyncExternalStore(store.subscribe, store.snapshot);
}
