/* The pictures of the recommended tasks and of the map's proposals: one set captured in the 2D view
   and one in the 3D view, and the one lookup that answers the set of the view the map is in. */
import { byBasename } from '../../../assets/by-basename';
import type { SketchKind } from '../../../agent/panel';
import type { ViewMode } from '../../../state/slices/prefs';
import { useEditorStore } from '../../../state/store';

/** URL imports only, so nothing is fetched until a row draws a picture or the warm schedule asks for it. */
const URLS = byBasename(import.meta.glob('../../../assets/agent/dreams/dream-*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>, '.webp');

export type TaskId =
  | 'village' | 'hill' | 'pond_garden' | 'cafe_park' | 'road' | 'river' | 'msafiri_home' | 'fountain' | 'neighbours' | 'waterfall'
  | 'orchard' | 'station_square' | 'stream_bank' | 'cafe' | 'house_garden' | 'water_front' | 'picnic' | 'bus_stop' | 'star_islet' | 'square';

/** The file each kind of proposal is pictured under. */
const KIND_FILE: Readonly<Record<SketchKind, string>> = { lane: 'lane', pond: 'round-pond', bridge: 'bridge', grove: 'grove' };

/** The tasks whose pictures the warm schedule fetches ahead of the panel; the list fetches each of
 *  the others before its row comes in. */
const WARM: readonly TaskId[] = ['village', 'hill', 'pond_garden', 'cafe_park', 'road'];

/** The capture filed under `name` as `view` shows the place: `dream-<name>.webp` from the 2D view,
 *  `dream-<name>-3d.webp` from the 3D view. */
function capture(name: string, view: ViewMode): string {
  return URLS.get(view === '3d' ? `dream-${name}-3d` : `dream-${name}`) ?? '';
}

/** A capture of what the assistant built from the task's order, as `view` shows it. */
export function taskPicture(id: TaskId, view: ViewMode): string {
  return capture(id.replace(/_/g, '-'), view);
}

/** A capture of a built place of the kind the open map can propose, as `view` shows it. */
export function kindPicture(kind: SketchKind, view: ViewMode): string {
  return capture(KIND_FILE[kind], view);
}

/** The pictures the warm schedule fetches for a map in `view`; the other view's are fetched when a
 *  row first draws one. */
export function warmPictures(view: ViewMode): string[] {
  return WARM.map((id) => taskPicture(id, view));
}

/** The view the rows' pictures follow: the one the map is in. */
export function usePictureView(): ViewMode {
  return useEditorStore((s) => s.viewMode);
}
