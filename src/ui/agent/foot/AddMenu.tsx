/*
 * The field's one Add seat and its menu: what goes with the next order besides its words. A picture
 * and the view on screen are given only to a model that takes pictures and only while the order has
 * room for one more, so both rows stand dimmed under the reason otherwise; the region bounds what the
 * job may change on any model.
 */
import { useRef, useState, type CSSProperties, type FocusEvent } from 'react';
import { useT } from '../../../i18n/context';
import type { RegionBounds } from '../../../core/grid/rect';
import { focusByKeyboard } from '../../design/focus-source';
import { useTouchMode } from '../../design/input-mode';
import { ACTIVE, INK, rgbaOf } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { useFilePick } from '../../primitives/controls/use-file-pick';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { CameraIcon, PictureIcon, PlusIcon, RegionIcon } from '../../primitives/marks/line-glyphs';
import { FloatMenu, type FloatMenuItem } from '../../primitives/surface/FloatMenu';
import { SEAT_STYLE } from './metrics';

const SEAT_BASE: CSSProperties = { ...SEAT_STYLE, position: 'relative', color: INK, padding: 0 };

/** A menu row's mark and the plus on its seat, in px. */
const ROW_MARK = 20;
const SEAT_MARK = 18;

/** Giving pictures with the next order. */
interface AddPictures {
  /** Whether the connected model takes pictures. */
  reads: boolean;
  /** The file types the chooser offers. */
  accept: string;
  /** The most pictures one order takes, and the ones chosen so far. */
  max: number;
  chosen: readonly unknown[];
  onFiles(files: readonly File[]): void;
  /** Takes the view on screen as a picture of the order. */
  onView(): void;
}

/** The page's region as the menu's row starts and stops marking it. */
interface AddRegion {
  bounds: RegionBounds | null;
  marking: boolean;
  onPress(): void;
}

export function AddMenu({ pictures, region }: { pictures?: AddPictures; region?: AddRegion }) {
  const t = useT();
  const touch = useTouchMode();
  const seat = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = t('agent.add');
  // While the brush paints, the seat is the control that started it: named for the marking, pressed, with no menu.
  const marking = region?.marking === true;
  const seatName = marking ? t('agent.region_mark') : label;
  const name = useNameReveal(seatName);
  // The seat names itself to a key's focus alone: the focus a closed menu or a returning file chooser hands back
  // after a tap would stand the name over the row of what was just added.
  const reveal = name.bind.onFocus;
  const named = reveal ? { ...name.bind, onFocus: (e: FocusEvent<HTMLElement>) => { if (focusByKeyboard()) reveal(e); } } : name.bind;
  const chooser = useFilePick({ accept: pictures?.accept ?? '', onFiles: (files) => pictures?.onFiles(files) });
  const reason = pictures === undefined ? undefined
    : !pictures.reads ? t('agent.add_no_pictures')
      : pictures.chosen.length >= pictures.max ? t('agent.add_pictures_full', { n: pictures.max }) : undefined;
  const dimmed = reason !== undefined;
  // A dimmed row keeps its place among the keys and says the reason as its description; the heading shows it to the eye.
  const why = dimmed ? { unavailable: reason } : {};
  const items: FloatMenuItem[] = [
    ...(pictures ? [
      { id: 'picture', label: t('agent.add_picture'), icon: <PictureIcon size={ROW_MARK} />, ...why, ...(dimmed ? { heading: reason } : {}) },
      { id: 'view', label: t('agent.add_view'), icon: <CameraIcon size={ROW_MARK} />, ...why },
    ] : []),
    ...(region ? [{
      id: 'region', label: region.bounds ? t('agent.region_in', { n: region.bounds.count }) : t('agent.region_mark'),
      icon: <RegionIcon size={ROW_MARK} />, separated: dimmed,
    }] : []),
  ];
  const pick = (id: string): void => {
    if (dimmed && id !== 'region') return;
    if (id === 'picture') chooser.pick();
    else if (id === 'view') pictures?.onView();
    else region?.onPress();
  };
  return (
    <>
      <ActionButton
        ref={seat}
        data-testid="field-add"
        aria-label={seatName}
        {...(marking ? { 'aria-pressed': true } : { 'aria-haspopup': 'menu' as const, 'aria-expanded': open })}
        {...named}
        // A press, Enter and Space alike end the marking while the brush paints, and open the menu otherwise.
        onClick={() => (marking ? region?.onPress() : setOpen(!open))}
        fill={open || marking ? ACTIVE : rgbaOf(ACTIVE, 0)}
        hoverFill={ACTIVE}
        style={SEAT_BASE}
      >
        <PlusIcon size={SEAT_MARK} bold />
        {name.bubble}
      </ActionButton>
      {pictures ? <input {...chooser.input} data-testid="field-picture-input" /> : null}
      <FloatMenu
        row={null} items={items} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} onPick={pick}
        {...(region?.marking ? { activeId: 'region' } : {})}
        aria-label={label} data-testid="field-add-menu" trigger={{ ref: seat, align: 'end' }} touch={touch}
      />
    </>
  );
}
