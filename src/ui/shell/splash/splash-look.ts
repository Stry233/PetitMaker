/*
 * The loading screen's ground, masthead, map and pill as numbers and CSS, read by the splash and by the
 * boot ground a Lite package's entry page draws before any of its script has arrived: static markup the
 * build writes from these values (`scripts/lite-build-plugin.mts`), which `src/lite/boot.js` fills as
 * the script's files arrive and `src/lite/boot-handoff-ground.ts` clears. No React and no DOM, so the
 * build reads it in Node.
 */
import { DEVICE_FONT_FAMILY } from '../../../assets/fonts/family';
import { FOCUS_RING, FRAME_INK, HAIRLINE, MUTED, PLATE, SLIDER_YELLOW, inkTint } from '../../design/tokens';
import { cursors, interactionProfilesFor, radii, z } from '../../design/styles';
import { LINE_HEIGHT, TEXT_ROLES } from '../../design/text-weight';
import { amplitude, cssAnimation, cssMotion, cssMotionUnscripted } from '../../design/motion';
import { ZONE_COLORS, ELEVATION_COLORS, WATER_COLOR } from '../../../core/model/palette';
import { CellZone } from '../../../core/game/zones';
import type { TextKey } from '../../../i18n/keys';
import { BOOT_GROUND, bootFileList, type BootFile, type BootSetup } from '../../../platform/build/boot-ground';

/** The masthead's drawn width in css px, the share of a narrow window it keeps to, and its file's size. */
export const BANNER = { width: 300, maxWidth: '70vw', art: { width: 796, height: 228 } } as const;
/** The space between the column's members. */
export const COLUMN_GAP = 32;
/** The pill: its least width, its height, its border and the room it leaves a narrow window. */
export const PILL = { minWidth: 236, height: 42, border: 1.5, maxWidth: 'calc(100vw - 32px)' } as const;
/** The pill's words: the room at each end, the space between the label and the count, and the count's
 *  slot, sized for 100% so the digits never move the label. */
export const PILL_WORDS = { padding: 18, gap: 8, countSlot: '2.9em' } as const;
/** The label the pill carries beside the count. */
export const PILL_LABEL = 'splash.preparing' satisfies TextKey;
/** What the boot ground says once a file has never arrived, the editor's own words for a part that did
 *  not load: the reason, and the name of the action that asks for the file again. */
export const FAILURE_WORDS = { reason: 'boot.chunk_failed', action: 'boot.reload' } as const satisfies Record<string, TextKey>;
/** The space between the boot ground's action and the reason beneath it. */
const FAILURE_GAP = 12;
/** A map tile's side, the space between two, and the pressed edge along its foot. */
export const TILE = { size: 32, gap: 3, edge: 2 } as const;
/** The column's height with breathing room; shorter windows zoom the column down to fit. */
const SPLASH_ROOM = 420;

/** The column's zoom for a window of `viewportH` px, 1 wherever the column fits. */
export function splashFit(viewportH: number): number {
  return Math.min(1, viewportH / SPLASH_ROOM);
}

/** The map, in the editor's own palette: s = sand shore, g = grass, m/M = the first two
 *  mountain greens, p = pond. '.' is open ground (no tile). */
const ISLAND = [
  '..ssss.',
  '.sggggs',
  'sgmMggs',
  'sgmgpgs',
  '.sggss.',
];
const HUES: Record<string, string> = {
  s: ZONE_COLORS[CellZone.Beach]!, g: ZONE_COLORS[CellZone.Grass]!, m: ELEVATION_COLORS[1]!, M: ELEVATION_COLORS[2]!, p: WATER_COLOR,
};
/** The map's size in tiles. */
export const ISLAND_SIZE = { cols: ISLAND[0]!.length, rows: ISLAND.length } as const;

interface IslandTile { x: number; y: number; hue: string; order: number }

/** The tiles in build order: shore first, then inland, so the map rises at its rim. */
function islandTiles(): IslandTile[] {
  const tiles: { x: number; y: number; hue: string }[] = [];
  ISLAND.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== '.') tiles.push({ x, y, hue: HUES[ch]! });
  }));
  const dist = (t: { x: number; y: number }): number => Math.hypot(t.x - 3, (t.y - 2) * 1.4);
  return tiles
    .sort((a, b) => dist(b) - dist(a) || a.x - b.x)
    .map((t, order) => ({ ...t, order }));
}

export const ISLAND_TILES: readonly IslandTile[] = islandTiles();

/** How many tiles stand, and the count the pill shows, at `share` (0 to 1) of the load. */
export function splashShown(share: number): { tiles: number; percent: number } {
  return { tiles: Math.round(share * ISLAND_TILES.length), percent: Math.round(share * 100) };
}
/** The floor on the loading screen's visible time: below it the screen reads as a flicker. */
export const MIN_SHOW_MS = 1200;
/** The pause between the bar filling and the hand-off, long enough for the pill's fill to land. */
export const DONE_BEAT_MS = 550;
/** How far up the loading screen slides to leave, past its own height so no edge lingers. */
export const HANDOFF_TRAVEL = '-104%';

/** The app's cream ground with the editor's own macro grid, barely there. */
export const SPLASH_GROUND = [
  `repeating-linear-gradient(0deg, transparent 0 33px, ${inkTint(0.05)} 33px 34px)`,
  `repeating-linear-gradient(90deg, transparent 0 33px, ${inkTint(0.05)} 33px 34px)`,
  PLATE,
].join(', ');

const css = (style: Record<string, string | number>): string => Object.entries(style).map(([name, value]) => `${name}:${value}`).join(';');
const px = (value: number): string => `${value}px`;

/** Text as an attribute's value. */
const attr = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The boot ground: the splash's ground and its column of the masthead at `banner`, the map with no tile
 * standing and an empty pill, which the loader fills and words from `wording`. Longhand edges and no
 * `gap`, `inset`, `aspect-ratio` or grid, which the oldest engine a Lite package runs on lacks or
 * spells otherwise. A tile stands once its `BOOT_GROUND.tile` reads `BOOT_GROUND.landed`. The failure is
 * hidden until the loader shows it in the pill's place: its action as the pill filled, where the pill
 * stood, and the reason beneath, hanging below a box of the pill's height so the column stays where it was.
 */
export function bootGroundMarkup(banner: string, files: readonly BootFile[], wording: Omit<BootSetup, 'room'>): string {
  const setup: BootSetup = { ...wording, room: SPLASH_ROOM };
  const pitch = TILE.size + TILE.gap;
  const ground = css({
    position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, 'z-index': z.splash, display: 'flex', 'align-items': 'center', 'justify-content': 'center',
    background: SPLASH_GROUND, 'font-family': DEVICE_FONT_FAMILY, '--focus-ring': FOCUS_RING,
  });
  const masthead = css({ display: 'block', width: px(BANNER.width), 'max-width': BANNER.maxWidth, height: 'auto', margin: '0 auto' });
  const island = css({
    position: 'relative', margin: `${px(COLUMN_GAP)} auto 0`,
    width: px(ISLAND_SIZE.cols * pitch - TILE.gap), height: px(ISLAND_SIZE.rows * pitch - TILE.gap),
  });
  const tile = ({ x, y, hue, order }: IslandTile): string => css({
    position: 'absolute', left: px(x * pitch), top: px(y * pitch), width: px(TILE.size), height: px(TILE.size), 'border-radius': px(radii.chip),
    background: hue, 'border-bottom': `${px(TILE.edge)} solid ${HAIRLINE}`, 'box-sizing': 'border-box', 'z-index': order + 1,
  });
  const pill = css({
    position: 'relative', margin: `${px(COLUMN_GAP)} auto 0`, width: 'max-content', 'min-width': px(PILL.minWidth), 'max-width': PILL.maxWidth, height: px(PILL.height),
    'border-radius': px(radii.pill), background: PLATE, border: `${px(PILL.border)} solid ${HAIRLINE}`, 'box-sizing': 'border-box', overflow: 'hidden',
  });
  const fill = css({
    position: 'absolute', top: 0, bottom: 0, left: 0, width: '0%', background: SLIDER_YELLOW, 'border-radius': px(radii.pill),
    transition: cssMotion('splash.pill.fill', ['width']),
  });
  const words = css({
    position: 'relative', height: '100%', 'box-sizing': 'border-box', padding: `0 ${px(PILL_WORDS.padding)}`, display: 'flex', 'align-items': 'center', 'justify-content': 'center',
    'white-space': 'nowrap', color: FRAME_INK, 'font-size': px(TEXT_ROLES.head.px), 'font-weight': TEXT_ROLES.head.weight,
  });
  const label = css({ 'min-width': 0, overflow: 'hidden', 'text-overflow': 'ellipsis' });
  const count = css({
    'margin-left': px(PILL_WORDS.gap), 'min-width': PILL_WORDS.countSlot, 'text-align': 'center', color: MUTED, 'font-weight': TEXT_ROLES.small.weight,
    'font-variant-numeric': 'tabular-nums',
  });
  const failure = css({ margin: `${px(COLUMN_GAP)} auto 0`, height: px(PILL.height) });
  const retry = css({
    display: 'block', margin: '0 auto', 'min-width': px(PILL.minWidth), 'max-width': PILL.maxWidth, height: px(PILL.height),
    padding: `0 ${px(PILL_WORDS.padding)}`, 'border-radius': px(radii.pill), background: SLIDER_YELLOW, border: `${px(PILL.border)} solid ${HAIRLINE}`,
    'box-sizing': 'border-box', overflow: 'hidden', 'white-space': 'nowrap', 'text-overflow': 'ellipsis', color: FRAME_INK, 'font-family': 'inherit',
    'font-size': px(TEXT_ROLES.head.px), 'font-weight': TEXT_ROLES.head.weight, cursor: cursors.clickable, '-webkit-appearance': 'none',
    '-webkit-tap-highlight-color': 'transparent', 'touch-action': 'manipulation',
  });
  const reason = css({
    margin: `${px(FAILURE_GAP)} auto 0`, width: px(BANNER.width), 'max-width': PILL.maxWidth, 'text-align': 'center', 'text-wrap': 'balance', color: FRAME_INK,
    'font-size': px(TEXT_ROLES.body.px), 'font-weight': TEXT_ROLES.body.weight, 'line-height': LINE_HEIGHT.snug,
  });
  const press = interactionProfilesFor('pc').pill;
  const arrival = `${BOOT_GROUND.id}-failure`;
  const part = (name: string): string => `#${BOOT_GROUND.id} [${name}]`;
  const still = (name: string): string => `#${BOOT_GROUND.id}[${BOOT_GROUND.still}] [${name}]`;
  const rules = [
    `${part(BOOT_GROUND.tile)}{opacity:0;transform:translateY(${px(-amplitude('splash.tile.plop'))}) scale(0.2);transition:${cssMotionUnscripted('splash.tile.plop', ['opacity', 'transform'])}}`,
    `${part(`${BOOT_GROUND.tile}="${BOOT_GROUND.landed}"`)}{opacity:1;transform:none}`,
    `@keyframes ${arrival}{from{opacity:0}}`,
    `${part(BOOT_GROUND.failure)}{animation:${cssAnimation('splash.content.fade', arrival)}}`,
    `${part(BOOT_GROUND.retry)}{transition:${cssMotionUnscripted('press.pill', ['transform'])}}`,
    // A finger makes no hover, and the one a tap leaves behind would hold the action grown.
    `@media (hover:hover){${part(BOOT_GROUND.retry)}:hover{transform:scale(${press.whileHover.scale})}}`,
    `${part(BOOT_GROUND.retry)}:active{transform:scale(${press.whileTap.scale})}`,
    // A rule of its own: an engine without the selector drops the whole rule and keeps its own ring. The app's
    // stylesheet, where it has arrived, draws the same ring from the colour the ground publishes.
    `${part(BOOT_GROUND.retry)}:focus-visible{outline:var(--focus-width,3px) solid var(--focus-ring);outline-offset:var(--focus-offset,2px)}`,
    `${still(BOOT_GROUND.tile)},${still(BOOT_GROUND.fill)},${still(BOOT_GROUND.retry)}{transition:none!important}`,
    `${still(BOOT_GROUND.failure)}{animation:none!important}`,
  ].join('');
  return `<style>${rules}</style>`
    + `<div id="${BOOT_GROUND.id}" ${BOOT_GROUND.files}="${bootFileList(files)}" ${BOOT_GROUND.setup}="${attr(JSON.stringify(setup))}" style="${ground}"><div ${BOOT_GROUND.column}>`
    + `<img src="${banner}" alt="" width="${BANNER.art.width}" height="${BANNER.art.height}" style="${masthead}">`
    + `<div style="${island}">${ISLAND_TILES.map((each) => `<div ${BOOT_GROUND.tile} style="${tile(each)}"></div>`).join('')}</div>`
    + `<div ${BOOT_GROUND.pill} style="${pill}"><div ${BOOT_GROUND.fill} style="${fill}"></div>`
    + `<div style="${words}"><span ${BOOT_GROUND.label} style="${label}"></span><span ${BOOT_GROUND.count} style="${count}">0%</span></div></div>`
    + `<div ${BOOT_GROUND.failure} hidden style="${failure}"><button type="button" ${BOOT_GROUND.retry} style="${retry}"></button><p ${BOOT_GROUND.reason} role="alert" style="${reason}"></p></div>`
    + `</div></div>`;
}
