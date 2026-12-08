/*
 * One item in the object shelf's row: a picture and a count, as the game's cards are. Footprint and turning
 * are the ghost's to show; the name comes up when the card is reached for (`useReveal`), drawn by the shelf
 * outside the clipping row, and in touch mode, which has no hover, stands over every card of the wide row
 * (`named`); the count comes from the map. A click arms the item and a click on the armed one puts it away; a held
 * press, or a mouse press that moves, carries it onto the map instead (`use-card-carry.ts`).
 */
import { tourTargetAttr } from '../../../chrome/tour/steps';
import { ActionButton } from '../../../primitives/ActionButton';
import { AnimatePresence, motion } from 'framer-motion';
import { useRef, useState, type RefObject } from 'react';
import type { RevealBind } from '../../../primitives/use-reveal';
import { tileNameType, useTileReach } from '../CardNameBubble';
import { useFrameReadableWeight } from '../../use-frame-zoom';
import { iconArt } from '../../../../assets/icon-urls';
import { IconImage, knownIconSize } from '../../../primitives/IconImage';
import type { CatalogItem } from '../../../../core/model/types';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { usePx } from '../../../design/scale';
import { btnReset, cursors } from '../../../design/styles';
import { ACTIVE, ON_DARK, PLATE } from '../../../design/tokens';
import { GlyphIcon } from '../../GlyphIcon';
import { CardCount, Plate } from '../bar-atoms';
import { CARD, ROW, cardIconSize } from './object-shelf';
import { SMART } from '../smart-menu';

import cardPlate from '../../../../assets/shell/shelf-object/roundrect-1.svg';
import { useTransition } from '../../../design/motion/use-motion';
import { MOTIONS } from '../../../design/motion/registry';
import { useCardCarry } from './use-card-carry';
import { useMorphPresence } from '../../../primitives/morph';

/** How much a carried card grows as it rises off the row: the registry's own amplitude. */
export const LIFT_SCALE = 1 + MOTIONS['item.carry.lift'].amplitude;

type Reach = (at: { name: string; centre: number } | null) => void;

/** The custom property a scroller of cards sets to the touch action its cards take (`pan-x` or
 *  `pan-y`), read by a card whose `pan` is `'scroller'`. */
export const CARD_PAN_VAR = '--card-pan';

interface Props {
  item: CatalogItem;
  placed: number;
  selected: boolean;
  /** A click: `multi` when Ctrl or Cmd was held, which adds the card to the armed ones (EDIT-70). */
  onToggle: (multi: boolean) => void;
  /** The card the pointer or keyboard is on and its centre in the row's scroll coordinates, or `null` on leave. */
  onReach: Reach;
  /** Whether a press can carry the item onto the map; a chooser's cards only answer clicks. */
  carries: boolean;
  /** The way the cards around it scroll under a finger: along the row, down the upright grid, or the
   *  way its scroller names in `CARD_PAN_VAR`, so a scroller turning between the two renders no card. */
  pan?: 'x' | 'y' | 'scroller';
  /** Told when the card leaves the row in the hand (true) and when that carry is over (false). */
  onCarry?: (carried: boolean) => void;
  /** A card in a long scrolling row fetches its art only once scrolled near. */
  lazyArt?: boolean;
  /** The name stands over the card at all times, in the room the wide row keeps above its cards. */
  named?: boolean;
}

/** Reports the card's name while it is reached for. `holds` false leaves a held press to the card
 *  (a touch carry), so in touch mode the shelf names every card instead; a key press would have
 *  switched to PC mode, so focus there is a tap's. */
function useCardName(name: string, ref: RefObject<HTMLElement | null>, onReach: Reach, holds: boolean): Partial<RevealBind> {
  const { touch, bind } = useTileReach(ref, (el) => onReach(el ? { name, centre: el.offsetLeft + el.offsetWidth / 2 } : null));
  return holds || !touch ? bind : {};
}

/** A card's name over it, `gap` css px clear of its top, in one line cut short with an ellipsis where it
 *  runs past the card; the card's own label names it to assistive technology. Only touch mode shows it,
 *  so an input-mode switch fades it in or out (`id` names its card). */
function StandingName({ id, name, gap }: { id: string; name: string; gap: number }) {
  const weightAt = useFrameReadableWeight();
  const presence = useMorphPresence(`card-name-${id}`);
  return (
    <span
      {...presence}
      data-testid="shell-card-name"
      aria-hidden
      style={{
        position: 'absolute', left: 0, right: 0, bottom: `calc(100% + ${gap}px)`,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'center',
        ...tileNameType(weightAt), pointerEvents: 'none',
      }}
    >
      {name}
    </span>
  );
}

export function ItemCard({ item, placed, selected, onToggle, onReach, carries, pan = 'x', onCarry, lazyArt = false, named = false }: Props) {
  const liftMotion = useTransition('item.carry.lift');
  const { px } = usePx();
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLButtonElement>(null);
  const name = localizedName(item.name, locale);
  const icon = item.icon ? iconArt(item.icon) : undefined;
  // The art's own shape and the item's footprint size it (`cardIconSize`), so the sprite shows once the shape is known.
  const [art, setArt] = useState<{ w: number; h: number } | null>(() => (icon ? knownIconSize(icon) ?? null : null));
  const sprite = art ? cardIconSize(art.w, art.h, Math.max(item.width, item.height)) : CARD.icon;

  // The name above the card stays behind on the row while the card is carried off it.
  const carry = useCardCarry(item.id, ref, {
    enabled: carries,
    onLift: () => { onReach(null); onCarry?.(true); },
    onLand: () => onCarry?.(false),
  });
  const reveal = useCardName(name, ref, onReach, !carries);
  // A card a re-arranged row brings into view, or puts out of it, fades in or out as the row travels.
  const presence = useMorphPresence(`card-${item.id}`);

  return (
    <ActionButton
      ref={ref}
      data-catalog-id={item.id}
      {...tourTargetAttr('shelf-card')}
      {...presence}
      interaction="action"
      // The name holds the count the card shows (WCAG 2.5.3).
      aria-label={placed > 0 ? t('shelf.card_placed', { name, n: placed }) : name}
      aria-pressed={selected}
      onClick={(e) => { if (!carry.takesClick()) onToggle(e.ctrlKey || e.metaKey); }}
      {...reveal}
      {...carry.handlers}
      // Both hear the press: the carry for a lift, the reveal for a chooser card's held name.
      onPointerDown={(e) => { reveal.onPointerDown?.(); carry.handlers.onPointerDown(e); }}
      onPointerUp={(e) => { reveal.onPointerUp?.(); carry.handlers.onPointerUp(e); }}
      onPointerCancel={(e) => { reveal.onPointerCancel?.(); carry.handlers.onPointerCancel(e); }}
      style={{
        ...btnReset, position: 'relative', flex: 'none',
        width: px(ROW.card), height: px(ROW.card),
        cursor: cursors.clickable, pointerEvents: 'auto',
        // The cards scroll under a finger; a lifted card keeps every finger move for the carry.
        touchAction: carry.lifted ? 'none' : pan === 'scroller' ? `var(${CARD_PAN_VAR}, pan-y)` : pan === 'x' ? 'pan-x' : 'pan-y',
      }}
    >
      <motion.span
        initial={false}
        animate={{ scale: carry.lifted ? LIFT_SCALE : 1 }}
        transition={liftMotion}
        // The card plate is a dark surface, so what draws in its ink (a picture still waiting) reads `ON_DARK`.
        style={{ position: 'absolute', inset: 0, display: 'block', pointerEvents: 'none', color: ON_DARK }}
      >
        <Plate src={cardPlate} style={{ inset: 0, width: '100%', height: '100%' }} />

        {icon ? (
          <IconImage
            art={icon}
            width={px(sprite.w)}
            height={px(sprite.h)}
            loading={lazyArt ? 'lazy' : 'eager'}
            decoding="async"
            onSize={setArt}
            style={{
              position: 'absolute', left: px((ROW.card - sprite.w) / 2), top: px((ROW.card - sprite.h) / 2),
              pointerEvents: 'none', ...(art ? {} : { visibility: 'hidden' }),
            }}
          />
        ) : item.color ? (
          <span
            style={{
              position: 'absolute', left: px(CARD.icon.x + CARD.icon.w / 2 - 60), top: px(CARD.icon.y + 24),
              width: px(120), height: px(120), borderRadius: px(20), background: item.color,
            }}
          />
        ) : null}

        {placed > 0 ? (
          <CardCount n={placed} label={t('shelf.placed', { n: placed })} height={px(CARD.badge.h)} pad={px(12)}
            right={px(CARD.badge.right)} top={px(CARD.badge.y)} />
        ) : null}

        <ArmedRing armed={selected} />
      </motion.span>
      {named ? <StandingName id={item.id} name={name} gap={px(ROW.pad)} /> : null}
    </ActionButton>
  );
}

/** An item's picture as its card draws it, the plate and the drawing, `side` css px square and
 *  pressing nothing: a details row's picture, which the grid's card travels to and from. */
export function ItemPicture({ item, side }: { item: CatalogItem; side: number }) {
  const icon = item.icon ? iconArt(item.icon) : undefined;
  const [art, setArt] = useState<{ w: number; h: number } | null>(() => (icon ? knownIconSize(icon) ?? null : null));
  const scale = side / ROW.card;
  const sprite = art ? cardIconSize(art.w, art.h, Math.max(item.width, item.height)) : CARD.icon;
  return (
    <span aria-hidden style={{ position: 'relative', display: 'block', width: side, height: side, flex: 'none', pointerEvents: 'none', color: ON_DARK }}>
      <Plate src={cardPlate} style={{ inset: 0, width: '100%', height: '100%' }} />
      {icon ? (
        <IconImage art={icon} width={sprite.w * scale} height={sprite.h * scale} onSize={setArt} decoding="async"
          style={{ position: 'absolute', left: ((ROW.card - sprite.w) / 2) * scale, top: ((ROW.card - sprite.h) / 2) * scale, pointerEvents: 'none', ...(art ? {} : { visibility: 'hidden' }) }} />
      ) : item.color ? (
        <span style={{ position: 'absolute', left: '25%', top: '25%', width: '50%', height: '50%', borderRadius: side / 8, background: item.color }} />
      ) : null}
    </span>
  );
}

/** The ring an armed card wears: it rises as the card is armed and fades as it is disarmed. */
function ArmedRing({ armed }: { armed: boolean }) {
  const motionOf = useTransition('item.armed');
  const { px } = usePx();
  return (
    <AnimatePresence>
      {armed ? (
        <motion.span
          key="ring"
          data-testid="armed-ring"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={motionOf}
          style={{
            position: 'absolute', inset: 0, borderRadius: px(CARD.radius),
            border: `${px(CARD.ring)}px solid ${ACTIVE}`, pointerEvents: 'none',
          }}
        />
      ) : null}
    </AnimatePresence>
  );
}

/** The planting card's picture as its card draws it, `side` css px square and pressing nothing. */
export function SmartCardPicture({ side }: { side: number }) {
  const scale = side / ROW.card;
  return (
    <span aria-hidden style={{ position: 'relative', display: 'block', width: side, height: side, flex: 'none', pointerEvents: 'none' }}>
      <Plate src={cardPlate} style={{ inset: 0, width: '100%', height: '100%' }} />
      <span style={{
        position: 'absolute', left: CARD.icon.x * scale, top: CARD.icon.y * scale, width: CARD.icon.w * scale, height: CARD.icon.h * scale,
        borderRadius: CARD.radius * scale, background: PLATE, display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <GlyphIcon glyph={SMART.cellGlyph} size={CARD.icon.w * scale * 0.52} />
      </span>
    </span>
  );
}

/** The planting card: armed and aimed like an item, wearing the item card's plate and ring with the smart-build star. */
export function SmartCard({ selected, onToggle, onReach, named = false }: {
  selected: boolean;
  onToggle: () => void;
  onReach: Reach;
  /** As an item card's `named`. */
  named?: boolean;
}) {
  const { px } = usePx();
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const name = t('smart.patch');

  const reveal = useCardName(name, ref, onReach, true);

  return (
    <ActionButton
      ref={ref}
      interaction="action"
      aria-label={name}
      aria-pressed={selected}
      data-testid="shell-smart-card"
      onClick={onToggle}
      {...reveal}
      style={{
        ...btnReset, position: 'relative', flex: 'none',
        width: px(ROW.card), height: px(ROW.card),
        cursor: cursors.clickable, pointerEvents: 'auto',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Plate src={cardPlate} style={{ inset: 0, width: '100%', height: '100%' }} />
      {/* The star is dark ink, so it stands on the cream thumb where an item's sprite stands —
          on the card's own dark plate it would read as an empty tile. */}
      <span
        style={{
          position: 'absolute', left: px(CARD.icon.x), top: px(CARD.icon.y),
          width: px(CARD.icon.w), height: px(CARD.icon.h),
          borderRadius: px(CARD.radius), background: PLATE,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        <GlyphIcon glyph={SMART.cellGlyph} size={px(CARD.icon.w) * 0.52} />
      </span>
      <ArmedRing armed={selected} />
      {named ? <StandingName id="patch" name={name} gap={px(ROW.pad)} /> : null}
    </ActionButton>
  );
}
