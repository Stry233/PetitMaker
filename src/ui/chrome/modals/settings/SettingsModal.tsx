import { ActionButton } from '../../../primitives/controls/ActionButton';
import { useRadioKeys } from '../../../primitives/controls/use-radio-keys';
import { BrandName } from '../../BrandName';
import { useMemo, useState, type CSSProperties } from 'react';
import { useLocale, useT } from '../../../../i18n/context';
import { font, radii, cursors } from '../../../design/styles';
import { skin, windowPill } from '../../../design/window-skin';
import { WindowBody, WindowHeader, windowFrame } from '../../../primitives/window/Window';
import { roleFont } from '../../../design/text-weight';
import { BUILD_NUMBER } from '../../../../platform/build/build-info';
import { EDITION_LOCALES } from '../../../../platform/build/edition';
import { LOCALE_INFO } from '../../../../i18n/locale-info';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { useOpenCount } from '../../../primitives/window/use-open-count';
import { pressCommand, runCommand } from '../../../../editor/commands/run';
import { ConfirmationModal } from '../../../primitives/window/ConfirmationModal';
import { useEditorStore } from '../../../../state/store';
import { useOfferedCommands } from '../../../session/readings/use-offered-commands';
import { useWindow, type WindowProps } from '../use-window';
import { KeymapMiniature } from '../keyboard/KeymapMiniature';
import { useFullscreen } from '../../../primitives/media/use-fullscreen';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { DANGER_INK, DANGER_SURFACE, HAIRLINE, SEA, WASH } from '../../../design/tokens';
import { ChevronRightIcon } from '../../../primitives/marks/line-glyphs';
import { GRID_MODES, NEW_MAP_STARTS, QUALITIES_3D } from '../../../../platform/storage/facts';
import { stepIn } from '../../../../core/base/cycle';
import type { GridMode, MotionPref } from '../../../../platform/storage/setting-values';
import type { I18nKey } from '../../../../i18n/keys';
import { keptCopy } from '../../../../i18n/terms/host-copy';
import { QualityShot, picStyle, tileStyle, capStyle, MapTile, GridOverlay, ChunkOverlay, stepStyle, stepName, MotionDemo, SYSTEM_ARROW, PAINTED_ARROW } from './settings-pictures';
import { PlanetStill } from '../planet/PlanetStill';
import { DEFAULT_MAP } from '../../../../config/maps';
import { createGridState } from '../../../../core/model/planet/template';
import { UiScaleSlider } from './UiScaleSlider';
import { PlanetLevelChoice } from './PlanetLevelChoice';
import { useWindowColumns } from '../use-window-columns';
import { useTouchMode } from '../../../design/input-mode';
import { useMorphPresence } from '../../../primitives/morph';


/** The window's one gutter, in css px: between its sections and between the mosaic's cells. */
const CARD_ROW_GAP = 14;

const cardStyle: CSSProperties = { ...windowFrame, gap: CARD_ROW_GAP };
/** Every row under the title scrolls together past the card's height cap; the title and Close stay. */
const rowsStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: CARD_ROW_GAP };

/** The pills share out the band's width, so the band meets the mosaic's edges; a narrow window wraps it. */
const langBandStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 4,
};

const langPill = (on: boolean): CSSProperties => ({
  ...windowPill(on ? 'active' : 'quiet'),
  padding: '6px 9px',
  flex: '1 1 auto',
});

// The mosaic after the classic Control Panel: one cell per setting, the map's on the left and the
// interface's on the right, rows of equal height, one gutter; each control self-describes.
const bodyStyle = (columns: 1 | 2): CSSProperties => ({
  display: 'grid',
  gridTemplateColumns: columns === 2 ? `${LEFT_COLUMN}px 1fr` : 'minmax(0, 1fr)',
  gap: CARD_ROW_GAP,
  alignItems: 'stretch',
});

/** The left column's width in two columns, in css px. */
const LEFT_COLUMN = 272;

/** The command the tips control presses, read for whether it stands. */
const TOUR_COMMAND = ['tour.start'];
/** The body's width, in css px, below which the two groups stack. */
const SETTINGS_TWO_COLUMNS_FROM = 500;

/** A cell's inner margin, in css px, the same on every side and in every cell. */
const CELL_PADDING = 12;

const cellStyle: CSSProperties = {
  background: WASH,
  borderRadius: radii.card,
  padding: CELL_PADDING,
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  minWidth: 0,
};

type CellId = 'tiles' | 'scale' | 'quality' | 'motion';
/** Where each cell stands. In two columns the map's tiles and quality stand on the left beside the
 *  interface's scale and motion, and the lower row runs under both. In one column the map's cells come
 *  first. */
const TWO_COLUMN_CELLS: Record<CellId, CSSProperties> = {
  tiles: { gridColumn: 1, gridRow: 1 }, scale: { gridColumn: 2, gridRow: 1 },
  quality: { gridColumn: 1, gridRow: 2 }, motion: { gridColumn: 2, gridRow: 2 },
};
const ONE_COLUMN_ROWS: Record<CellId, number> = { tiles: 1, quality: 2, scale: 4, motion: 5 };
const cellAt = (id: CellId, columns: 1 | 2): CSSProperties => ({
  ...cellStyle,
  ...(columns === 1 ? { gridColumn: 1, gridRow: ONE_COLUMN_ROWS[id] } : TWO_COLUMN_CELLS[id]),
});
/** The planet level's cell at its narrowest, in css px: its − and + either side of the number. */
const PLANET_CELL_MIN = 148;
/** The lower row: the new-map start under quality as wide as the left column, wherever the row leaves
 *  room, the cursor as wide as its names, and the planet level the rest; in one column, one under another. */
const lowerRow = (columns: 1 | 2, cursor: boolean): CSSProperties => columns === 1
  ? { display: 'grid', gap: CARD_ROW_GAP, gridColumn: 1, gridRow: 3 }
  : {
    display: 'grid', gap: CARD_ROW_GAP, gridColumn: '1 / -1', gridRow: 3,
    gridTemplateColumns: `minmax(0, ${LEFT_COLUMN}px)${cursor ? ' max-content' : ''} minmax(${PLANET_CELL_MIN}px, 1fr)`,
  };

/** The start and cursor pictures, square, over their names as the motion steps draw theirs. */
const PAIR_PICTURE = 44;
const startPicture: CSSProperties = {
  width: PAIR_PICTURE, height: PAIR_PICTURE, flex: 'none', borderRadius: radii.chip, boxShadow: `inset 0 0 0 1px ${HAIRLINE}`, background: SEA,
};
/** A cursor arrow's box, narrower than the start's picture so the cursor's cell stays narrow. */
const arrowBox: CSSProperties = { width: 36, height: PAIR_PICTURE, display: 'grid', placeItems: 'center', flex: 'none' };
const pairTile = (on: boolean): CSSProperties => ({ ...stepStyle(on), padding: '10px 6px 8px' });
const pairName: CSSProperties = { ...stepName, whiteSpace: 'nowrap' };

const rowOfTiles: CSSProperties = { display: 'flex', gap: 12 };

const GRID_MODE_LABELS: Record<GridMode, I18nKey> = {
  auto: 'modal.settings_grid_auto',
  object: 'modal.settings_grid_object',
  terrain: 'modal.settings_grid_terrain',
  off: 'modal.settings_grid_off',
};

// The keyboard row: the live keymap as one wide pressable tile on the same wash the groups sit
// on, picture above and label below like every other tile here.
const keyboardRowStyle: CSSProperties = {
  background: WASH,
  border: 'none',
  borderRadius: radii.card,
  padding: `${CELL_PADDING}px 14px`,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  textAlign: 'left',
  cursor: cursors.clickable,
};

const keyboardFootStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
};

/** The identity stays on one line; the action group wraps as a unit and fills its row. */
const metaStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'stretch' };

const metaPillsStyle: CSSProperties = {
  display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(0, 1fr)',
  gap: 10, alignItems: 'stretch', flex: '1 0 auto', minWidth: 0, maxWidth: '100%',
};

/** In one column the actions stand two to a row, and the last one alone takes its whole row. */
const stackedPillsStyle: CSSProperties = {
  ...metaPillsStyle, gridAutoFlow: 'row', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
};
const wholeRow: CSSProperties = { gridColumn: '1 / -1' };

const readoutStyle: CSSProperties = {
  flex: '1 0 auto',
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  background: skin.inset,
  border: 'none',
  borderRadius: radii.field,
  padding: '10px 16px',
  whiteSpace: 'nowrap',
  textAlign: 'left',
  cursor: cursors.clickable,
  fontFamily: font.family,
};

const metaPillStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  background: skin.inset,
  border: 'none',
  borderRadius: radii.field,
  padding: '10px 12px',
  minWidth: 0,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  cursor: cursors.clickable,
  ...roleFont('chip'),
  fontFamily: font.family,
  color: skin.plateInk,
};

const dangerPillStyle: CSSProperties = {
  ...metaPillStyle,
  background: DANGER_SURFACE,
  color: DANGER_INK,
};

export function SettingsModal(props: WindowProps) {
  const t = useT();
  const { open, close } = useWindow('settings', props);
  // The erase question belongs to the opening it was asked in; a sibling shell keeps it mounted
  // with the Settings card rather than with each opening's content.
  const opening = useOpenCount(open);
  const [askedIn, setAskedIn] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  // A reset that ends without its reload leaves the question standing, to be confirmed again.
  const erase = (): void => {
    setResetting(true);
    void runCommand('app.reset_local_data').then((outcome) => { if (!outcome.ok) setResetting(false); });
  };
  return (
    <>
      <ModalShell helpTarget={{ page: 'settings' }} open={open} onClose={close} size="panel" width={620} cardStyle={cardStyle} ariaLabel={t('modal.settings_title')}>
        <SettingsBody onClose={close} onReset={() => setAskedIn(opening)} />
      </ModalShell>
      <ConfirmationModal open={open && askedIn === opening} helpTarget={{ page: 'settings', anchor: 'settings-reset' }}
        title={t('modal.settings_reset_title')} message={t(keptCopy('modal.settings_reset_warn'))}
        cancelLabel={t('delete.cancel')} confirmLabel={t('modal.settings_reset_confirm')}
        onCancel={() => setAskedIn(null)} busy={resetting}
        onConfirm={erase} />
    </>
  );
}

/** The cursor choices left to right: the painted arrow, then the system's. */
const CURSOR_CHOICES = [false, true] as const;

/** The motion tiles left to right: reduced, then the device's own setting, then full. */
const motionOptions = ['reduced', 'system', 'full'] as const satisfies readonly MotionPref[];

function SettingsBody({ onClose, onReset }: { onClose: () => void; onReset: () => void }) {
  const t = useT();
  const fullscreen = useFullscreen();
  const locale = useLocale();
  const gridMode = useEditorStore((s) => s.gridMode);
  const lastGridMode = useEditorStore((s) => s.lastGridMode);
  const showChunks = useEditorStore((s) => s.showChunkBounds);
  const motionPref = useEditorStore((s) => s.motionPref);
  const systemCursors = useEditorStore((s) => s.systemCursors);
  const quality3d = useEditorStore((s) => s.quality3d);
  const newMapStart = useEditorStore((s) => s.newMapStart);
  // The original terrain's fresh map, made once: the flat start is the still's own fresh map.
  const originalStart = useMemo(() => createGridState(DEFAULT_MAP, 'original'), []);
  const onAbout = () => pressCommand('window.open', { window: 'about' });
  const tourShut = !useOfferedCommands(TOUR_COMMAND).has('tour.start');
  // The cursor and the keyboard are a mouse's and a keyboard's settings.
  const touch = useTouchMode();
  // Shown in PC mode only, so a switch fades them out or in within the window.
  const cursorOnly = useMorphPresence('settings-cursor');
  const keyboardOnly = useMorphPresence('settings-keyboard');
  const [columns, bodyRef] = useWindowColumns(SETTINGS_TWO_COLUMNS_FROM);
  // Each choice is one tab stop whose arrows choose within it.
  const languageKeys = useRadioKeys(EDITION_LOCALES, locale, (code) => pressCommand('settings.language', { value: code }));
  const qualityKeys = useRadioKeys(QUALITIES_3D, quality3d, (q) => pressCommand('settings.quality_3d', { value: q }));
  const motionKeys = useRadioKeys(motionOptions, motionPref, (p) => pressCommand('settings.motion', { value: p }));
  const startKeys = useRadioKeys(NEW_MAP_STARTS, newMapStart, (start) => pressCommand('settings.new_map_start', { value: start }));
  const cursorKeys = useRadioKeys(CURSOR_CHOICES, systemCursors, (on) => pressCommand('settings.system_cursors', { on }));
  const resetAlone = columns === 1 && fullscreen.available;

  return (
    <>
      <WindowHeader title={t('modal.settings_title')} close={{ label: t('hint.close'), onPress: onClose }} reserve />

      <WindowBody contentStyle={rowsStyle}>

        {/* Language: every endonym the build offers visible at once; each names itself in its own script. */}
        <div {...helpTargetAttr('settings', 'settings-language')} style={langBandStyle} role="radiogroup" aria-label={t('modal.settings_language')}>
          {EDITION_LOCALES.map((code) => (
            <ActionButton interaction="choice"
              key={code}
              type="button"
              role="radio"
              aria-checked={locale === code}
              {...languageKeys(code)}
              style={langPill(locale === code)}
              onClick={() => pressCommand('settings.language', { value: code })}
           >
              {LOCALE_INFO[code].label}
            </ActionButton>
          ))}
        </div>

        {/* The mosaic: one cell per setting, rows of equal height across the two columns, one gutter. */}
        <div ref={bodyRef} data-columns={columns} style={bodyStyle(columns)}>
          <div {...helpTargetAttr('settings', 'settings-map')} style={cellAt('tiles', columns)}>
            <div style={rowOfTiles}>
              {/* Each press moves to the next grid mode. */}
              <MapTile on={gridMode !== 'off'} onPress={() => pressCommand('overlay.grid', { value: stepIn(GRID_MODES, gridMode, 1) })} announce
                name={t('modal.settings_grid')} state={t(GRID_MODE_LABELS[gridMode])}>
                <GridOverlay mode={gridMode} shown={gridMode === 'off' ? lastGridMode : gridMode} />
              </MapTile>
              <MapTile on={showChunks} asSwitch onPress={() => pressCommand('overlay.chunks')}
                name={t('modal.settings_chunks')} state={t(showChunks ? 'modal.settings_chunks_shown' : 'modal.settings_chunks_hidden')}>
                <ChunkOverlay on={showChunks} />
              </MapTile>
            </div>
          </div>

          <div style={cellAt('scale', columns)}>
            <UiScaleSlider label={t('modal.settings_ui_scale')} stacked />
          </div>

          {/* Graphics quality — governs the 3D scene and the 2D canvas's render-scale cap on a
              software rasterizer (device-quality.ts:maxRenderScale reads this pref). Auto follows
              the GL probe; Full and Lite pin the choice, for a misread GPU or a screenshot worth
              the wait. Shown as the same map at each quality. */}
          <div {...helpTargetAttr('settings', 'settings-map')} style={cellAt('quality', columns)}>
            <div style={rowOfTiles} role="radiogroup" aria-label={t('modal.settings_quality3d')}>
              {QUALITIES_3D.map((q) => (
                <ActionButton interaction="toggle"
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={quality3d === q}
                  {...qualityKeys(q)}
                  style={{ ...tileStyle, minWidth: 0 }}
                  onClick={() => pressCommand('settings.quality_3d', { value: q })}
               >
                  <span style={{ ...picStyle(quality3d === q), position: 'relative' }} aria-hidden>
                    <QualityShot q={q} />
                  </span>
                  <span lang={locale} style={{ ...capStyle, overflowWrap: 'anywhere', hyphens: 'auto' }}>{t(`modal.settings_quality3d_${q}`)}</span>
                </ActionButton>
              ))}
            </div>
          </div>

          {/* Motion preference: Auto ('system') follows the OS reduce-motion setting; the others
              override it. Each step's falling cell performs the choice. */}
          <div {...helpTargetAttr('settings', 'settings-feel')} style={cellAt('motion', columns)}>
            <div style={{ display: 'flex', gap: 10 }} role="radiogroup" aria-label={t('modal.settings_motion')}>
              {motionOptions.map((p) => (
                <ActionButton interaction="pill"
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={motionPref === p}
                  {...motionKeys(p)}
                  style={stepStyle(motionPref === p)}
                  onClick={() => pressCommand('settings.motion', { value: p })}
               >
                  <MotionDemo pref={p} />
                  <span style={stepName}>{t(`modal.settings_motion_${p}`)}</span>
                </ActionButton>
              ))}
            </div>
          </div>

          <div style={lowerRow(columns, !touch)}>
          {/* How every new map starts; the open map stays as it is. */}
          <div {...helpTargetAttr('settings', 'settings-map')} data-testid="settings-new-map-start" style={cellStyle}>
            <div style={{ display: 'flex', gap: 10 }} role="radiogroup" aria-label={t('modal.settings_new_map_start')}>
              {NEW_MAP_STARTS.map((start) => (
                <ActionButton interaction="pill"
                  key={start}
                  type="button"
                  role="radio"
                  aria-checked={newMapStart === start}
                  {...startKeys(start)}
                  style={pairTile(newMapStart === start)}
                  onClick={() => pressCommand('settings.new_map_start', { value: start })}
               >
                  <PlanetStill template={DEFAULT_MAP} {...(start === 'original' ? { state: originalStart } : {})} margin={0} style={startPicture} />
                  <span style={pairName}>{t(start === 'original' ? 'modal.settings_start_original' : 'modal.settings_start_flat')}</span>
                </ActionButton>
              ))}
            </div>
          </div>

            {/* Cursor — the accessibility opt-out. A custom CSS cursor is an image, so it cannot
                honour the pointer size or theme the OS is configured with; a user who relies on
                those needs a way back. The choice shows the two arrows themselves. */}
            {!touch && <div {...helpTargetAttr('settings', 'settings-feel')} {...cursorOnly} style={cellStyle}>
              <div style={{ display: 'flex', gap: 8 }} role="radiogroup" aria-label={t('modal.settings_cursor')}>
                <ActionButton interaction="pill"
                  type="button"
                  role="radio"
                  aria-checked={!systemCursors}
                  {...cursorKeys(false)}
                  style={pairTile(!systemCursors)}
                  onClick={() => pressCommand('settings.system_cursors', { on: false })}
               >
                  <span style={arrowBox}>{PAINTED_ARROW}</span>
                  <span style={pairName}>{t('modal.settings_cursor_painted')}</span>
                </ActionButton>
                <ActionButton interaction="pill"
                  type="button"
                  role="radio"
                  aria-checked={systemCursors}
                  {...cursorKeys(true)}
                  style={pairTile(systemCursors)}
                  onClick={() => pressCommand('settings.system_cursors', { on: true })}
               >
                  <span style={arrowBox}>{SYSTEM_ARROW}</span>
                  <span style={pairName}>{t('modal.settings_cursor_system')}</span>
                </ActionButton>
              </div>
            </div>}

            {/* The planet's level, which sets the farm plots a map may hold; it acts on the open map at once. */}
            <div {...helpTargetAttr('settings', 'settings-planet-level')} style={cellStyle}>
              <PlanetLevelChoice />
            </div>
          </div>
        </div>

        {/* The keyboard, painted: every keycap wears its command's category color from the live
            keymap, so a rebind or a preset switch repaints this picture. Clicking opens the full
            Keyboard Shortcuts window; Settings closes first so the board never opens behind it.
            It takes the meta rows' `row` interaction, so it presses like its neighbours. */}
        {/* Named by its words, the title and the hint, as a spoken command must (WCAG 2.5.3); the
            painted keys say nothing. */}
        {!touch && <ActionButton interaction="row"
          type="button"
          {...helpTargetAttr('shortcuts')}
          {...keyboardOnly}
          style={keyboardRowStyle}
          onClick={() => { onClose(); pressCommand('window.open', { window: 'keyboard' }); }}
       >
          <span aria-hidden><KeymapMiniature /></span>
          <span style={keyboardFootStyle}>
            <span style={{ ...roleFont('chip'), fontFamily: font.family, color: skin.plateInk }}>{t('modal.keyboard_title')}</span>
            <span style={{ marginLeft: 'auto', ...roleFont('chip'), fontFamily: font.family, color: skin.muted }}>{t('modal.settings_keyboard_hint')}</span>
          </span>
        </ActionButton>}

        <div style={metaStyle}>
          {/* Identity readout, the app and its build, drilling into About; it is named by what it shows (WCAG 2.5.3). */}
          <ActionButton interaction="row" {...helpTargetAttr('settings', 'settings-about')} type="button" style={readoutStyle} onClick={onAbout}>
            <span style={{ ...roleFont('label'), fontFamily: font.family, color: skin.ink }}><BrandName /></span>
            <span style={{ ...roleFont('chip'), fontFamily: font.family, color: skin.muted }}>{t('about.build_number', { build: BUILD_NUMBER })}</span>
            <span aria-hidden style={{ marginLeft: 'auto', display: 'flex', color: skin.muted }}><ChevronRightIcon size={16} /></span>
          </ActionButton>

          <div style={columns === 1 ? stackedPillsStyle : metaPillsStyle}>
            {fullscreen.available && (
              <ActionButton interaction="pill" {...helpTargetAttr('settings', 'settings-immersive')} type="button" style={metaPillStyle} onClick={() => pressCommand('view.fullscreen')}>
                {t(fullscreen.active ? 'modal.settings_immersive_exit' : 'modal.settings_immersive')}
              </ActionButton>
            )}

            {/* Replay the first-launch tour. A button, not a toggle: it performs an action rather
                than holding a setting. Closes Settings before starting the tour so the modal does
                not sit on top of the overlay it just launched. */}
            <ActionButton interaction="pill" {...helpTargetAttr('tour')} type="button" style={metaPillStyle} disabled={tourShut} onClick={() => { onClose(); pressCommand('tour.start'); }}>
              {t('modal.settings_tour')}
            </ActionButton>

            {/* Reset local data — asks in its own dialog below, so the pill stands whatever the
                answer and the card never changes shape under it. */}
            <ActionButton interaction="pill" {...helpTargetAttr('settings', 'settings-reset')} type="button" style={resetAlone ? { ...dangerPillStyle, ...wholeRow } : dangerPillStyle} onClick={onReset}>
              {t('modal.settings_reset_btn')}
            </ActionButton>
          </div>
        </div>
      </WindowBody>
    </>
  );
}
