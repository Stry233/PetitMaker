/**
 * One card of the Maps window: a stored map's picture, its planet's mark on the picture's corner,
 * its name and one status line, with the map's verbs in a menu hung from its own button. The card's press opens the map; a map another tab
 * has open asks once before it is taken over, Delete always asks, and Rename asks for the title in a
 * name card under the text check. A preset's card shows the picture drawn of it, its name and its maker,
 * and has no menu: its press opens a copy, and nothing renames or deletes a preset.
 */
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, type MotionProps } from 'framer-motion';
import { presetPictureUrl } from '../../../../assets/map-preset-pictures';
import type { MapPreset } from '../../../../config/maps/presets';
import { NOTE_LIMITS } from '../../../../core/model/notes';
import { MAP_PICTURE_ASPECT, mapTitleTaken, type ShownMap } from '../../../../editor/opening/map-library';
import { pressCommand } from '../../../../editor/commands/run';
import { useLocale, useT } from '../../../../i18n/context';
import { savedMoment } from '../../../../i18n/locale-info';
import { useTouchMode } from '../../../design/input-mode';
import { concentricRadius, font, radii } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { DANGER_INK, SEA, clearOf } from '../../../design/tokens';
import { skin, windowIconButton, WINDOW_ICON_BUTTON } from '../../../design/window-skin';
import { ActionButton, PressGroup } from '../../../primitives/controls/ActionButton';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';
import { AlertIcon, DuplicateIcon, ExportFileIcon, ExternalLinkIcon, MoreIcon, OpenHereIcon, PlusIcon, RenameIcon, TrashIcon } from '../../../primitives/marks/line-glyphs';
import { LoadingDots } from '../../../primitives/marks/LoadingDots';
import { FloatMenu, type FloatMenuItem } from '../../../primitives/surface/FloatMenu';
import { ControlConfirm } from '../../../primitives/window/ControlConfirm';
import { NameCard } from '../review/NameCard';
import { PlanetMark, type PlanetShown } from '../planet/PlanetMark';

/** The Help page the window and its questions answer What's this with. */
export const MAPS_HELP = { page: 'save', anchor: 'save-maps' } as const;

/** The card's padding round its picture, in css px. */
const PAD = 6;
const CARD_RADIUS = radii.card;
const PICTURE_RADIUS = concentricRadius(CARD_RADIUS, PAD, radii.md);
/** The caption's height under the picture: the name's line and the status line. */
const CAPTION = 46;
const NAME_LINE = 18;
const STATUS_LINE = 16;
/** The alert's mark in the status line, in css px. */
const STATUS_MARK = 14;
/** The planet's mark in a well without a picture, where it stands for the picture, in css px. */
const WELL_MARK = 44;
/** The planet's badge on a picture's lower corner: its mark, the disc under it and the disc's inset, in css px. */
const BADGE_MARK = 26;
const BADGE_DISC = 32;
const BADGE_INSET = 6;
/** How far a picture recedes on the card of a map another tab has open. */
const HELD_PICTURE = 0.55;

const cardStyle: CSSProperties = {
  display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0, boxSizing: 'border-box', padding: PAD, border: 'none',
  borderRadius: CARD_RADIUS, background: skin.inset, color: skin.ink, fontFamily: font.family, textAlign: 'start',
  WebkitTapHighlightColor: 'transparent',
};
const pictureStyle: CSSProperties = {
  display: 'grid', placeItems: 'center', width: '100%', aspectRatio: String(MAP_PICTURE_ASPECT), borderRadius: PICTURE_RADIUS, background: SEA, overflow: 'hidden',
};
/** The caption takes what the card has under its picture, its lines centred there: a card stretched to
 *  the height of a neighbour whose status wrapped keeps its words where its menu button stands. */
const captionStyle: CSSProperties = {
  display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, minWidth: 0, boxSizing: 'border-box', minHeight: CAPTION,
  flex: '1 1 auto', paddingBlock: '7px 3px', paddingInlineStart: 6,
};
const nameStyle: CSSProperties = {
  ...roleFont('label'), lineHeight: `${NAME_LINE}px`, color: skin.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
};
const statusStyle: CSSProperties = {
  ...roleFont('caption'), lineHeight: `${STATUS_LINE}px`, color: skin.muted, display: 'flex', alignItems: 'center', gap: 5, minWidth: 0,
  whiteSpace: 'nowrap', overflow: 'hidden',
};
const statusWords: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' };
/** A status that says how the map stands (open elsewhere, unreadable) is never cut: it wraps, and the card grows with it. */
const standingStyle: CSSProperties = { ...statusStyle, whiteSpace: 'normal', overflow: 'visible', alignItems: 'flex-start' };
const standingWords: CSSProperties = { minWidth: 0, overflowWrap: 'anywhere' };
/** The card's menu button stands in a layer laid out as the card's face is, the picture's room over the
 *  caption's, so it stays level with the caption's middle however tall the caption grows. */
const moreLayer: CSSProperties = { position: 'absolute', inset: PAD, display: 'flex', flexDirection: 'column', pointerEvents: 'none' };
const morePictureRoom: CSSProperties = { width: '100%', aspectRatio: String(MAP_PICTURE_ASPECT), flex: 'none' };
/** The card and the layer over it, which grow and press as one. */
const faceRoom: CSSProperties = { position: 'relative', display: 'flex', width: '100%', minWidth: 0 };
/** The picture with its badge over it. */
const pictureRoom: CSSProperties = { position: 'relative', display: 'block', width: '100%', flex: 'none' };
/** The badge stands beside the picture rather than in it, so a held card's receding picture leaves it whole. */
const badgeStyle: CSSProperties = {
  position: 'absolute', insetInlineStart: BADGE_INSET, bottom: BADGE_INSET, width: BADGE_DISC, height: BADGE_DISC, borderRadius: '50%',
  background: skin.plate, display: 'grid', placeItems: 'center',
};
const moreCaptionRoom: CSSProperties = { flex: '1 1 auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' };
const hereDot: CSSProperties = { width: 8, height: 8, borderRadius: '50%', background: skin.ink, flex: 'none' };

/** The card's press and drawing: a picture with the planet's badge over a caption, on the fill its state
 *  gives it, and `over` it the card's menu button. The card and its menu grow and press as one, as the
 *  picture cards elsewhere do; a press on the menu button is the button's own. */
function CardFace({ picture, badge, name, status, fill, outlined = false, current = false, over, onPress, testId }: {
  picture: ReactNode; badge?: ReactNode; name: ReactNode; status?: ReactNode; fill: string; outlined?: boolean; current?: boolean;
  /** The card's menu button, in a layer over the card; the caption keeps clear of it. */
  over?: ReactNode;
  /** Absent for a card whose press does nothing. */
  onPress?: () => void;
  testId?: string;
}) {
  const style: CSSProperties = { ...cardStyle, background: fill, ...(outlined ? { boxShadow: `inset 0 0 0 1.5px ${skin.line}` } : {}) };
  const face = (
    <>
      <span style={pictureRoom}>
        {picture}
        {badge && <span style={badgeStyle}>{badge}</span>}
      </span>
      <span style={{ ...captionStyle, paddingInlineEnd: over ? WINDOW_ICON_BUTTON + 4 : 6 }}>
        {name}
        {status}
      </span>
    </>
  );
  return onPress ? (
    <PressGroup style={faceRoom}>
      <ActionButton interaction="still" group data-testid={testId} aria-current={current ? 'true' : undefined} onClick={onPress} style={style}>{face}</ActionButton>
      {over}
    </PressGroup>
  ) : (
    <div style={faceRoom}>
      <div data-testid={testId} style={style}>{face}</div>
      {over}
    </div>
  );
}

/** The first card: a new map. */
export function NewMapCard({ onPress }: { onPress: () => void }) {
  const t = useT();
  return (
    <div role="listitem" style={{ minWidth: 0, display: 'flex' }}>
      <CardFace testId="maps-new" fill={skin.inset} onPress={onPress}
        picture={<span style={{ ...pictureStyle, background: skin.plate, color: skin.muted }}><PlusIcon /></span>}
        name={<span style={nameStyle}>{t('maps.new')}</span>} />
    </div>
  );
}

/** A preset's card. `opening` holds its press while a copy of it is being read. */
export function PresetCard({ preset, planet, opening, onPress }: {
  preset: MapPreset;
  planet: PlanetShown | null;
  opening: boolean;
  onPress: () => void;
}) {
  const t = useT();
  const name = t(preset.nameKey);
  const picture = presetPictureUrl(preset.id);
  return (
    <div data-testid="maps-preset" data-preset={preset.id} aria-busy={opening || undefined} style={{ minWidth: 0, display: 'flex' }}>
      <CardFace fill={skin.inset} onPress={opening ? () => {} : onPress}
        badge={planet && picture && <PlanetMark planet={planet} size={BADGE_MARK} />}
        picture={(
          <span style={pictureStyle}>
            {picture
              ? <img src={picture} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              : planet && <PlanetMark planet={planet} size={WELL_MARK} />}
          </span>
        )}
        name={<span title={name} style={nameStyle}>{name}</span>}
        status={opening
          ? <span style={statusStyle}><LoadingDots color={skin.muted} /></span>
          : <span style={statusStyle}><span title={preset.maker} style={statusWords}>{preset.maker}</span></span>} />
    </div>
  );
}

type Asking = 'rename' | 'delete' | 'take-over' | null;

export function MapCard({ map, own, held, several, tabs, downloads, unopened, onDownload, planet, arrival, onClose }: {
  map: ShownMap;
  /** This tab edits the map. */
  own: boolean;
  /** Another tab has the map open, this tab's own map once another tab took it over included. */
  held: boolean;
  /** The browser keeps each map on its own, so a copy is another map. */
  several: boolean;
  /** This page can open a map in another tab. */
  tabs: boolean;
  /** This page can download an unreadable map's stored text. */
  downloads: boolean;
  /** This page also downloads a map it can read, as a map file, without opening it. */
  unopened: boolean;
  /** Downloads the map without opening it, through the export notice its window shows. */
  onDownload: () => void;
  planet: PlanetShown | null;
  /** How the card joins and leaves the grid, under the window's `AnimatePresence`. */
  arrival: Pick<MotionProps, 'initial' | 'animate' | 'exit' | 'transition'>;
  /** Closes the window. */
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const touch = useTouchMode();
  const more = useRef<HTMLButtonElement>(null);
  const moreName = useNameReveal(t('blueprint.more'));
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  // A record this build cannot read may hold no title it can show: its card names it as what it is, a stored map.
  const name = map.title ?? t(map.unreadable ? 'maps.unreadable_name' : 'maps.untitled');

  const open = () => {
    if (own) onClose();
    else if (held) setAsking('take-over');
    else pressCommand('maps.open', { map: map.id });
  };

  const items: FloatMenuItem[] = map.unreadable ? [
    ...(downloads ? [{ id: 'download', label: t('maps.download'), icon: <ExportFileIcon size={20} /> }] : []),
    { id: 'delete', label: t('maps.delete'), icon: <TrashIcon size={20} />, danger: true, separated: downloads },
  ] : [
    { id: 'open', label: t('maps.open'), icon: <OpenHereIcon size={20} /> },
    // Another tab for a map no tab has open: this tab's own and a held one are open already.
    ...(tabs && !own && !held ? [{ id: 'open-tab', label: t('maps.open_in_tab'), icon: <ExternalLinkIcon size={20} /> }] : []),
    ...(held ? [] : [{ id: 'rename', label: t('maps.rename'), icon: <RenameIcon size={20} /> }]),
    ...(several ? [{ id: 'duplicate', label: t('maps.duplicate'), icon: <DuplicateIcon size={20} /> }] : []),
    // Without opening it, on a page whose visits ended without a leave.
    ...(unopened ? [{ id: 'download', label: t('maps.download'), icon: <ExportFileIcon size={20} /> }] : []),
    ...(own || held ? [] : [{ id: 'delete', label: t('maps.delete'), icon: <TrashIcon size={20} />, danger: true, separated: true }]),
  ];

  const rename = (title: string) => {
    setAsking(null);
    pressCommand('maps.rename', { map: map.id, title });
  };

  const pick = (id: string) => {
    if (id === 'open') open();
    else if (id === 'open-tab') pressCommand('maps.open_in_tab', { map: map.id });
    else if (id === 'rename') setAsking('rename');
    else if (id === 'duplicate') pressCommand('maps.duplicate', { map: map.id });
    else if (id === 'download') onDownload();
    else if (id === 'delete') setAsking('delete');
  };

  const fill = own ? skin.active : held ? skin.plate : skin.inset;
  // The menu button's disc is one step off the fill its card stands on.
  const moreFill = held ? skin.inset : skin.plate;
  const status = map.unreadable ? (
    <span style={{ ...standingStyle, color: DANGER_INK }}><AlertIcon size={STATUS_MARK} /><span style={standingWords}>{t('maps.unreadable')}</span></span>
  ) : held ? (
    // In the ink, as Editing is: the caution ink is a mark's, and too pale for words this small on the plate.
    <span style={{ ...standingStyle, ...roleFont('small'), color: skin.ink }}><span style={standingWords}>{t('maps.held')}</span></span>
  ) : own ? (
    <span style={{ ...statusStyle, ...roleFont('small'), color: skin.ink }}><span aria-hidden style={hereDot} /><span title={t('maps.editing')} style={statusWords}>{t('maps.editing')}</span></span>
  ) : (
    <span style={statusStyle}><span style={statusWords}>{savedMoment(locale, map.changedAt)}</span></span>
  );

  return (
    <motion.div role="listitem" data-testid="maps-card" data-map={map.id} style={{ minWidth: 0, display: 'flex' }} {...arrival}
      onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
      <CardFace fill={fill} outlined={held} current={own} {...(map.unreadable ? {} : { onPress: open })}
        // A card without a picture shows the planet's mark in its well, and no second one beside it.
        badge={planet && map.thumb && <PlanetMark planet={planet} size={BADGE_MARK} />}
        over={(
          <span style={moreLayer}>
            <span style={morePictureRoom} />
            <span style={moreCaptionRoom}>
              <ActionButton ref={more} interaction="tile" aria-label={t('blueprint.more')} aria-haspopup="menu" aria-expanded={menu}
                {...moreName.bind} propagate={{ tap: false }}
                fill={menu ? moreFill : clearOf(moreFill)} hoverFill={moreFill} onClick={() => setMenu((was) => !was)}
                style={{ ...windowIconButton, pointerEvents: 'auto' }}>
                <MoreIcon size={18} />
                {moreName.bubble}
              </ActionButton>
            </span>
          </span>
        )}
        picture={(
          <span style={{ ...pictureStyle, ...(held ? { opacity: HELD_PICTURE } : {}) }}>
            {map.thumb
              ? <img src={map.thumb} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              : planet && <PlanetMark planet={planet} size={WELL_MARK} />}
          </span>
        )}
        name={<span title={name} style={nameStyle}>{name}</span>}
        status={status} />
      <FloatMenu row={null} items={items} open={menu} onOpen={() => {}} onClose={() => setMenu(false)} onPick={pick}
        aria-label={name} trigger={{ ref: more, align: 'end' }} touch={touch} helpTarget={MAPS_HELP} />
      <AnimatePresence>
        {asking === 'rename' && (
          <NameCard key="rename" anchor={more} helpTarget={MAPS_HELP} title={t('maps.rename')} confirmLabel={t('maps.rename')}
            // The field opens on the title the card shows: one the check has not passed is not shown here either.
            label={t('maps.title_field')} field="title" maxLength={NOTE_LIMITS.title} known={map.title ?? ''}
            refusedText={t('maps.title_refused')} unavailableText={t('maps.title_unavailable')}
            // A title an imported picture holds takes no name: the card says so in place of taking one.
            problem={map.titleHeld ? () => t('export.attribution_locked')
              : (title) => (title !== map.rawTitle && mapTitleTaken(map.id, title) ? t('maps.title_taken') : null)}
            onCancel={() => setAsking(null)} onConfirm={rename} />
        )}
        {asking === 'delete' && (
          <ControlConfirm key="delete" anchor={more} floor={false} helpTarget={MAPS_HELP}
            title={t('maps.delete_title', { name })} message={t('maps.delete_note')}
            cancelLabel={t('delete.cancel')} confirmLabel={t('maps.delete')}
            onCancel={() => setAsking(null)} onConfirm={() => { setAsking(null); pressCommand('maps.delete', { map: map.id }); }} />
        )}
        {asking === 'take-over' && (
          <ControlConfirm key="take-over" anchor={more} floor={false} helpTarget={MAPS_HELP}
            title={t('maps.take_over_title', { name })} message={t('maps.take_over_note')}
            cancelLabel={t('delete.cancel')} confirmLabel={t('maps.take_over')}
            onCancel={() => setAsking(null)} onConfirm={() => { setAsking(null); pressCommand('maps.take_over', { map: map.id }); }} />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
