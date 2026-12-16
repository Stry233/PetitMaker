/** What a surface reads about the stored preferences without reading or writing storage: the UI
 *  scale's range and each profile's default, the 3D quality choices, the ways a new map starts, the
 *  grid tile's order and what a motion preference resolves to. */
export {
  GRID_MODES, NEW_MAP_STARTS, QUALITIES_3D, TOUCH_UI_ZOOM_DEFAULT, TOUCH_WIDE_UI_ZOOM_DEFAULT, UI_ZOOM_DEFAULT, UI_ZOOM_DEFAULTS, UI_ZOOM_MAX, UI_ZOOM_MIN,
  resolveReducedMotion,
} from './setting-values';
