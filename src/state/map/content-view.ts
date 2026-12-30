/** How much of the map both views draw: the ground alone, the ground with its flooring, or everything.
 *  What is not drawn is not picked or selected either (`state/selection/selection.ts:shownOn`). */
import type { CatalogItem } from '../../core/model/types';
import { isCoatingItem } from '../../core/model/catalog/traits';
import { isLandmarkItem } from '../../core/model/planet/landmarks';
import type { BuildMode } from '../editing/edit-mode';

export const CONTENT_VIEWS = ['all', 'floor', 'terrain'] as const;
export type ContentView = typeof CONTENT_VIEWS[number];

/** The view drawn now: the one chosen, widened while a mode lays something it would hide. */
export function contentShown(s: { contentView?: ContentView; editMode?: { mode: BuildMode } }): ContentView {
  const view = s.contentView ?? 'all', mode = s.editMode?.mode;
  if (mode === 'object' || mode === 'blueprint') return 'all';
  return mode === 'road' && view === 'terrain' ? 'floor' : view;
}

/** Whether `view` draws an object of `item`. The landmarks stand in every view: ground is shaped round them. */
export const contentShows = (view: ContentView, item: CatalogItem | undefined | null): boolean =>
  view === 'all' || (!!item && isLandmarkItem(item.id)) || (view === 'floor' && isCoatingItem(item));
