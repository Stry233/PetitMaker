/*
 * What goes with the next order besides its words, as one plate above the text that changes its form in
 * place. A picture alone and a region alone each stand as a sentence with the pill that takes it back.
 * More than one thing stands folded: a pile of the pictures, their count and the size of the region's box
 * in one row, which a press opens into the pictures at a size to tell them apart, each under the cross
 * that takes it off, and the region's sentence with the pill that clears it. Each picture is one element
 * through every form: it stands over a seat each form lays out for it and travels and grows from one seat
 * to the next, while the plate's height glides with what it holds and the words cross over in place.
 */
import { forwardRef, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import type { RegionBounds } from '../../../core/grid/rect';
import { focusByKeyboard } from '../../design/focus-source';
import { useTouchMode } from '../../design/input-mode';
import { INK, MUTED, PLATE, PLATE_INK, inkTint } from '../../design/tokens';
import { amplitude, cssMotion, framerMotion } from '../../design/motion';
import { UNAVAILABLE, visuallyHidden } from '../../design/styles';
import { effectiveZoom } from '../../design/visual-rect';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { Pill } from '../../primitives/controls/Pill';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';
import { useObservedSize } from '../../primitives/render/use-observed-size';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { ChevronIcon, CloseIcon, PictureIcon } from '../../primitives/marks/line-glyphs';
import { FloatMenu, type FloatMenuItem } from '../../primitives/surface/FloatMenu';
import { GESTURE_TIMING, travelledPast } from '../../../platform/input/gesture-timing';
import { Glyph } from '../glyphs/Glyph';
import { FIGURES, text } from '../parts/text';
import { ROW_GLYPH, ROW_PLATE } from './FieldRow';
import { PictureView } from '../parts/PictureView';

/** A picture chosen for the next order, as the field shows it. */
interface Chosen { from: 'file' | 'view'; src: string }

/** The side of one chosen picture's thumbnail in its row, of a picture in the folded pile and of one in the opened tray, in px. */
const THUMB = 26;
const PILE = 24;
const TRAY = 56;
/** The room between pictures in the tray, in px. */
const TRAY_GAP = 12;
/** The share of a pile picture's side the next one covers. */
const PILE_OVERLAP = 1 / 3;

/** The disc a tray picture's cross stands on, the cross itself and how far the disc overhangs the picture's corner, in px. */
const CROSS = 18;
const CROSS_MARK = 10;
const OVERHANG = 5;

/** The folded row's least height and the fold control's side once opened, in px. */
const FOLD_HEIGHT = 34;
/** The room the fold control keeps at the plate's right end, in px. */
const FOLD_ROOM = FOLD_HEIGHT;

/** The plate's forms: the region's sentence, one picture's sentence, several things folded, and opened. */
type Form = 'region' | 'single' | 'folded' | 'opened';

/** A name for each picture that holds while others come and go: its content's own, numbered where two are alike. */
function keysOf(pictures: readonly { src: string }[]): string[] {
  const seen = new Map<string, number>();
  return pictures.map(({ src }) => {
    const mark = `${src.length}.${src.slice(src.length >> 1, (src.length >> 1) + 12)}`;
    const nth = seen.get(mark) ?? 0;
    seen.set(mark, nth + 1);
    return `${mark}.${nth}`;
  });
}

const cut = (side: number): CSSProperties => ({ width: side, height: side, borderRadius: Math.round(side / 4.5), objectFit: 'cover', display: 'block' });
const radiusOf = (side: number): number => Math.round(side / 4.5);

/** The reason beside the folded pictures: one line, cut where the row has no more room, whole in its title. */
const REASON_STYLE: CSSProperties = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', color: MUTED };
const WORDS_STYLE: CSSProperties = { ...text.note, ...FIGURES, color: PLATE_INK, flex: 1, minWidth: 0, overflowWrap: 'anywhere' };
const GLYPH_STYLE: CSSProperties = { color: MUTED, display: 'grid', flex: 'none' };
/** A sentence row's room: the pill's own padding stands at the right. */
const SENTENCE_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 4px 4px 12px' };

/** The mark that a fold opens, turned over while it stands open. */
export function turned(open: boolean, reduced: boolean): CSSProperties {
  return { transform: open ? 'rotate(180deg)' : 'none', transition: cssMotion('panel.detail.unfold', ['transform'], reduced) };
}

/** How a picture that goes with no order now stands: dimmed as an unavailable control is, changing in place. */
function useDim(dimmed: boolean): CSSProperties {
  const reduced = useReducedMotionConfig() === true;
  return { opacity: dimmed ? UNAVAILABLE : 1, transition: cssMotion('panel.repaint', ['opacity'], reduced) };
}

/** A picture joins a row already in view by growing into its seat, and leaves it the way it came. */
function usePop(): { initial: { opacity: number; scale: number }; animate: { opacity: number; scale: number }; transition: ReturnType<typeof framerMotion> } {
  const reduced = useReducedMotionConfig() === true;
  const away = { opacity: 0, scale: amplitude('panel.step.pop') };
  return { initial: away, animate: { opacity: 1, scale: 1 }, transition: framerMotion('panel.step.pop', reduced) };
}

/** Pictures as a pile of small cuts, each overlapping the one before it, ringed in the colour they stand on. */
export function PicturePile({ pictures, ring, dimmed = false }: { pictures: readonly { src: string }[]; ring: string; dimmed?: boolean }) {
  const dim = useDim(dimmed);
  const pop = usePop();
  const keys = keysOf(pictures);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', flex: 'none', ...dim }}>
      <AnimatePresence initial={false}>
        {pictures.map((picture, nth) => (
          <motion.img
            key={keys[nth]} alt="" draggable={false} src={picture.src} {...pop} exit={pop.initial}
            style={{ ...cut(PILE), boxShadow: `0 0 0 2px ${ring}`, marginLeft: nth === 0 ? 0 : -PILE * PILE_OVERLAP }}
          />
        ))}
      </AnimatePresence>
    </span>
  );
}

/** The room a picture stands over in one form: an empty box the form lays out, which the picture finds by its name. */
function Seat({ name, side, style }: { name: string; side: number; style?: CSSProperties }) {
  return <span aria-hidden data-seat={name} style={{ width: side, height: side, flex: 'none', display: 'block', ...style }} />;
}

/** Where a seat stands inside the plate, in the plate's own px, which the zoom around it does not change. */
interface SeatBox { left: number; top: number; side: number }

function seatBoxes(plate: HTMLElement): Map<string, SeatBox> {
  const out = new Map<string, SeatBox>();
  for (const seat of plate.querySelectorAll<HTMLElement>('[data-seat]')) {
    // A seat in words on their way out stands where they leave, which no picture goes to.
    if (seat.closest('[data-leaving-words]')) continue;
    let left = 0, top = 0;
    for (let at: HTMLElement | null = seat; at && at !== plate; at = at.offsetParent as HTMLElement | null) {
      left += at.offsetLeft;
      top += at.offsetTop;
    }
    out.set(seat.dataset.seat!, { left, top, side: seat.offsetWidth });
  }
  return out;
}

const sameSeats = (a: Map<string, SeatBox>, b: Map<string, SeatBox>): boolean =>
  a.size === b.size && [...a].every(([name, box]) => {
    const other = b.get(name);
    return other !== undefined && other.left === box.left && other.top === box.top && other.side === box.side;
  });

/** Words one form shows: they cross over in place as the form changes, and leave the plate's flow as they go. */
const Words = forwardRef<HTMLDivElement, { children: ReactNode; style?: CSSProperties }>(function Words({ children, style }, ref) {
  const reduced = useReducedMotionConfig() === true;
  const present = useIsPresent();
  const transition = framerMotion('panel.detail.unfold', reduced);
  // The old words are gone by the middle of the change, so the two never read over each other for long.
  const leave = { ...transition, duration: reduced ? 0 : Number(transition.duration ?? 0) / 2 };
  return (
    <motion.div
      ref={ref} {...(present ? {} : { 'data-leaving-words': '', inert: '', 'aria-hidden': true })}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: leave }}
      transition={transition} style={style}
    >
      {children}
    </motion.div>
  );
});

/** What a press held on a picture does: a finger's hold opens its menu, as a right press does. */
interface Hold {
  onPointerDown(e: PointerEvent<HTMLElement>): void;
  onPointerMove(e: PointerEvent<HTMLElement>): void;
  onPointerUp(): void;
  onPointerCancel(): void;
  held: () => boolean;
}

function useHold(onHold: (x: number, y: number) => void): Hold {
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const end = (): void => { if (hold.current) clearTimeout(hold.current.timer); hold.current = null; };
  useLayoutEffect(() => end, []);
  return {
    onPointerDown(e) {
      fired.current = false;
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      const { clientX: x, clientY: y } = e;
      end();
      hold.current = { x, y, timer: setTimeout(() => { hold.current = null; fired.current = true; onHold(x, y); }, GESTURE_TIMING.touch.holdMs) };
    },
    onPointerMove(e) {
      const h = hold.current;
      if (h && travelledPast(e.clientX - h.x, e.clientY - h.y, GESTURE_TIMING.touch.dragThreshold)) end();
    },
    onPointerUp: end,
    onPointerCancel: end,
    // The click a hold's release makes is the hold's own, which opened the menu.
    held: () => { const was = fired.current; fired.current = false; return was; },
  };
}

/**
 * One chosen picture standing over its seat: a press shows it large, a right press or a finger's hold
 * opens its menu, Delete or Backspace takes it off, and opened it wears the cross that takes it off.
 * Folded it is part of the fold's face and takes no input.
 */
function Picture({ picture, name: key, seat, form, dimmed, onView, onMenu, onRemove }: {
  picture: Chosen; name: string; seat: SeatBox; form: Form; dimmed: boolean;
  onView(): void; onMenu(el: HTMLElement, at: { x: number; y: number }): void; onRemove(): void;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const present = useIsPresent();
  const dim = useDim(dimmed);
  const pop = usePop();
  const kind = useId();
  const face = useRef<HTMLButtonElement>(null);
  const live = present && form !== 'folded';
  const opened = form === 'opened';
  const remove = t('agent.picture_remove');
  const name = useNameReveal(remove);
  const hold = useHold((x, y) => { if (face.current) onMenu(face.current, { x, y }); });
  const travel = framerMotion('panel.detail.unfold', reduced);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault();
    e.stopPropagation();
    onRemove();
  };
  return (
    <motion.div
      data-given-picture={key} {...(live ? {} : { inert: '', 'aria-hidden': true })}
      initial={{ ...pop.initial, left: seat.left, top: seat.top, width: seat.side, height: seat.side }}
      animate={{ ...pop.animate, left: seat.left, top: seat.top, width: seat.side, height: seat.side }}
      exit={pop.initial}
      // It grows into its seat on the travel its neighbours make room on, so neither lands before the other.
      transition={travel}
      style={{ position: 'absolute', zIndex: 2, pointerEvents: live ? 'auto' : 'none' }}
    >
      <ActionButton
        ref={face} interaction="tile" data-testid="field-picture-cell" data-from={picture.from} {...(live ? { 'data-picture': key } : {})}
        aria-label={t('agent.picture_view')} aria-describedby={kind}
        onClick={() => { if (!hold.held()) onView(); }}
        onContextMenu={(e) => { e.preventDefault(); if (face.current) onMenu(face.current, { x: e.clientX, y: e.clientY }); }}
        onPointerDown={hold.onPointerDown} onPointerMove={hold.onPointerMove} onPointerUp={hold.onPointerUp} onPointerCancel={hold.onPointerCancel}
        onKeyDown={onKeyDown}
        style={{
          width: '100%', height: '100%', padding: 0, border: 'none', background: 'none', boxShadow: 'none', display: 'block',
          WebkitTouchCallout: 'none', userSelect: 'none',
        }}
      >
        <motion.img
          alt="" draggable={false} src={picture.src}
          initial={false}
          animate={{ borderRadius: radiusOf(seat.side), boxShadow: `0 0 0 ${form === 'folded' ? 2 : 0}px ${PLATE}` }}
          transition={travel}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', ...dim }}
        />
        <span id={kind} aria-hidden style={visuallyHidden}>{t(picture.from === 'view' ? 'agent.add_view' : 'agent.add_picture')}</span>
      </ActionButton>
      <AnimatePresence initial={false}>
        {opened ? (
          <motion.span key="cross" {...pop} exit={pop.initial} style={{ position: 'absolute', top: -OVERHANG, right: -OVERHANG, display: 'grid' }}>
            <ActionButton
              interaction="badge" data-testid="field-picture-cross" aria-label={remove} {...name.bind} onClick={onRemove}
              style={{
                width: CROSS, height: CROSS, padding: 0, border: 'none', borderRadius: CROSS / 2, boxShadow: 'none',
                background: INK, color: PLATE, display: 'grid', placeItems: 'center',
              }}
            >
              <CloseIcon size={CROSS_MARK} bold />
              {name.bubble}
            </ActionButton>
          </motion.span>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}

/** The region's sentence and the pill that clears it, `away` while the region may not be cleared. */
function RegionWords({ bounds, away, onClear }: { bounds: RegionBounds; away: boolean; onClear(): void }) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  return (
    <>
      <span style={GLYPH_STYLE}><Glyph id="region-scope" size={ROW_GLYPH} /></span>
      <span style={WORDS_STYLE}>{t('agent.region_scope', { w: bounds.x2 - bounds.x1 + 1, h: bounds.y2 - bounds.y1 + 1 })}</span>
      {/* Framer carries the fade: the field's morph holds every CSS transition inside it still while it measures. */}
      <motion.span aria-hidden={away || undefined} style={{ display: 'inline-flex', flex: 'none', pointerEvents: away ? 'none' : 'auto' }}
        initial={false} animate={{ opacity: away ? 0 : 1 }} transition={framerMotion('panel.repaint', reduced)}>
        <Pill on="plate" data-testid="region-chip-clear" {...(away ? { tabIndex: -1 } : {})} onClick={() => { if (!away) onClear(); }}>{t('agent.region_clear')}</Pill>
      </motion.span>
    </>
  );
}

const FORM_TESTID: Record<Form, string> = { region: 'field-region-chip', single: 'field-picture-row', folded: 'field-given-row', opened: 'field-given-row' };

/**
 * The plate for what the next order carries. `open` is whether the folded form stands opened, which its
 * owner holds, so the plate folds again once one thing alone is left. A region's `away` holds its clearing
 * back while a job in hand keeps the region; no picture stands then, since a picture goes with a new order alone.
 */
export function GivenRow({ pictures, onRemove, region, unsent, open = false, onToggle }: {
  pictures: readonly Chosen[];
  /** Takes the picture at `nth` off the order. */
  onRemove(nth: number): void;
  region?: { bounds: RegionBounds; away: boolean; onClear(): void };
  /** Why the pictures go with no order now, where they do not: they stand dimmed under it, each still taken off. */
  unsent?: string;
  open?: boolean;
  onToggle?(): void;
}) {
  const t = useT();
  const touch = useTouchMode();
  // The fold's name says what a press does; what it shows, the count and the region's size, is its description.
  const countId = useId();
  const sizeId = useId();
  const reasonId = useId();
  const reduced = useReducedMotionConfig() === true;
  const keys = keysOf(pictures);
  const form: Form = pictures.length === 0 ? 'region' : pictures.length === 1 && !region ? 'single' : open ? 'opened' : 'folded';
  const size = region ? { w: region.bounds.x2 - region.bounds.x1 + 1, h: region.bounds.y2 - region.bounds.y1 + 1 } : null;
  // The plate glides to the height each arrangement lays out, on the motion its pictures travel on.
  const arrangement = `${form} ${keys.join(' ')} ${region ? 'region' : ''} ${unsent ?? ''}`;
  const { ref: plate, gliding } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.detail.unfold', change: arrangement });
  const [seats, setSeats] = useState<Map<string, SeatBox>>(() => new Map());
  const [width, setWidth] = useState(0);
  // Every commit of a new arrangement reads the seats it laid out, before the frame paints, and sends each
  // picture to its own; the second commit finds them as they were and stops there.
  useLayoutEffect(() => {
    const el = plate.current;
    if (!el) return;
    const next = seatBoxes(el);
    if (!sameSeats(next, seats)) setSeats(next);
    if (el.offsetWidth !== width) setWidth(el.offsetWidth);
  }, [plate, seats, width, arrangement]);
  // A plate laid out at a new width can wrap its words, which moves the seats beside them.
  useObservedSize(() => plate.current, ([el]) => {
    if (!el || el.offsetWidth === width) return;
    setWidth(el.offsetWidth);
    setSeats(seatBoxes(el));
  }, [plate, width]);

  // The picture shown large, and the picture whose menu stands open, by name.
  const [viewed, setViewed] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number; zoom: number } | null>(null);
  /** The place in the plate a key's press took a picture from, until the focus it held has a new home. */
  const left = useRef<number | null>(null);
  const remove = (nth: number): void => {
    // A pointer's press leaves the focus where the engine puts it; a key's would drop to the page.
    left.current = focusByKeyboard() && plate.current?.contains(document.activeElement) ? nth : null;
    setMenu(null);
    onRemove(nth);
  };
  // The commit after the press holds the plate as the removal left it: the picture that took the place, else the form's own control.
  useLayoutEffect(() => {
    const nth = left.current;
    if (nth === null) return;
    const next = keys[Math.min(nth, keys.length - 1)];
    const home = (next === undefined ? null : plate.current?.querySelector<HTMLElement>(`[data-picture="${next}"]`))
      ?? plate.current?.querySelector<HTMLElement>('[data-testid="field-picture-remove"], [data-testid="region-chip-clear"]');
    if (!home && next !== undefined) return;
    left.current = null;
    home?.focus();
  });

  const shownNth = viewed === null ? -1 : keys.indexOf(viewed);
  const shown = shownNth >= 0 ? pictures[shownNth]! : null;
  const menuNth = menu ? keys.indexOf(menu.key) : -1;
  const view = (key: string): void => { setMenu(null); setViewed(key); };
  const items: FloatMenuItem[] = [
    { id: 'view', label: t('agent.picture_view'), icon: <PictureIcon size={20} /> },
    { id: 'remove', label: t('agent.picture_remove'), icon: <CloseIcon size={20} />, danger: true },
  ];

  const pill = (
    <Pill on="plate" data-testid="field-picture-remove" onClick={() => remove(0)}>{t('agent.picture_remove')}</Pill>
  );
  const folds = form === 'folded' || form === 'opened';
  return (
    <div
      ref={plate} data-testid={FORM_TESTID[form]} data-from={pictures.length === 1 ? pictures[0]!.from : undefined}
      style={{ ...ROW_PLATE, position: 'relative', display: 'block', overflow: gliding ? 'hidden' : 'visible' }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {form === 'single' ? (
          <Words key="single" style={SENTENCE_ROW}>
            <Seat name={keys[0]!} side={THUMB} style={{ marginLeft: -6 }} />
            <span style={WORDS_STYLE}>{unsent ?? t(pictures[0]!.from === 'view' ? 'agent.picture_row_view' : 'agent.picture_row_file')}</span>
            {pill}
          </Words>
        ) : null}
        {form === 'folded' ? (
          <Words key="folded" style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: `5px ${FOLD_ROOM}px 5px 8px`, minHeight: FOLD_HEIGHT, boxSizing: 'border-box',
            ...text.note, ...FIGURES, color: PLATE_INK,
          }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', flex: 'none' }}>
              {keys.map((key, nth) => <Seat key={key} name={key} side={PILE} style={nth === 0 ? undefined : { marginLeft: -PILE * PILE_OVERLAP }} />)}
            </span>
            <span id={countId}>{pictures.length}</span>
            {unsent === undefined ? null : <span id={reasonId} title={unsent} style={REASON_STYLE}>{unsent}</span>}
            {size ? (
              <span id={sizeId} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={GLYPH_STYLE}><Glyph id="region-scope" size={ROW_GLYPH} /></span>
                {t('selection.band_size', size)}
              </span>
            ) : null}
          </Words>
        ) : null}
        {form === 'opened' ? (
          <Words key="tray" style={{ display: 'flex', flexWrap: 'wrap', gap: TRAY_GAP, padding: `10px ${FOLD_ROOM}px ${region ? 4 : 8}px 8px` }}>
            {keys.map((key) => <Seat key={key} name={key} side={TRAY} />)}
          </Words>
        ) : null}
        {region && (form === 'region' || form === 'opened') ? (
          <Words key="region" style={SENTENCE_ROW}>
            <RegionWords bounds={region.bounds} away={region.away} onClear={region.onClear} />
          </Words>
        ) : null}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {folds ? (
          // Folded, the whole row opens; opened, only the mark at its top right end folds it again.
          <motion.div key="fold" style={{ position: 'absolute', top: 0, right: 0, height: FOLD_HEIGHT, zIndex: 1, display: 'flex' }}
            initial={{ opacity: 0, width: form === 'opened' ? FOLD_ROOM : width }} animate={{ opacity: 1, width: form === 'opened' ? FOLD_ROOM : Math.max(width, FOLD_ROOM) }}
            exit={{ opacity: 0 }} transition={framerMotion('panel.detail.unfold', reduced)}>
            <ActionButton
              interaction="row" data-testid="field-given-fold" aria-expanded={open} aria-label={t('agent.given_show')}
              {...(form === 'folded' ? { 'aria-describedby': [countId, ...(unsent === undefined ? [] : [reasonId]), ...(size ? [sizeId] : [])].join(' ') } : {})}
              onClick={() => onToggle?.()} fill={inkTint(0)} hoverFill={inkTint(0.05)}
              style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', border: 'none', boxShadow: 'none',
                padding: `0 ${(FOLD_ROOM - 16) / 2}px`, borderRadius: ROW_PLATE.borderRadius, color: MUTED,
              }}
            >
              <span style={{ display: 'grid', ...turned(open, reduced) }}><ChevronIcon size={16} /></span>
            </ActionButton>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {pictures.map((picture, nth) => {
          const seat = seats.get(keys[nth]!);
          return seat ? (
            <Picture
              key={keys[nth]} name={keys[nth]!} picture={picture} seat={seat} form={form} dimmed={unsent !== undefined}
              onView={() => view(keys[nth]!)}
              onMenu={(el, at) => { setMenu({ key: keys[nth]!, ...at, zoom: effectiveZoom(el) }); }}
              onRemove={() => remove(nth)}
            />
          ) : null;
        })}
      </AnimatePresence>
      <FloatMenu
        row={null} items={items} open={menuNth >= 0} onOpen={() => {}} onClose={() => setMenu(null)} touch={touch}
        point={{ x: menu?.x ?? 0, y: menu?.y ?? 0, zoom: menu?.zoom ?? 1, overlap: touch }} data-testid="field-picture-menu"
        {...(menuNth >= 0 ? { 'aria-label': t(pictures[menuNth]!.from === 'view' ? 'agent.add_view' : 'agent.add_picture') } : {})}
        onPick={(id) => {
          const nth = menuNth;
          setMenu(null);
          if (nth < 0) return;
          if (id === 'remove') { remove(nth); return; }
          view(keys[nth]!);
        }}
      />
      <PictureView
        shown={shown && viewed !== null ? {
          src: shown.src, label: t(shown.from === 'view' ? 'agent.add_view' : 'agent.add_picture'),
          from: () => plate.current?.querySelector<HTMLElement>(`[data-given-picture="${viewed}"]`) ?? null,
        } : null}
        onClose={() => setViewed(null)}
      />
    </div>
  );
}
