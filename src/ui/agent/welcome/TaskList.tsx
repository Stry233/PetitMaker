import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useUiPreview } from '../../design/preview';
import { useEffectEvent } from '../../primitives/render/use-effect-event';
import { observeScrollGeometry } from '../../primitives/scroll/scroll-geometry';
import { CONTROL_CLEARANCE, scrollBleed } from '../../primitives/scroll/use-scroll-row';
import { useObservedSize } from '../../primitives/render/use-observed-size';
import { Arrive } from '../parts/Arrive';
import { PictureRow } from './PictureRow';
import { deal, dealtMoment, exchange } from './shuffle';

export interface TaskRow {
  id: string;
  testId: string;
  /** The URL of the row's picture. */
  picture: string;
  name: string;
  caption: string;
}

const ROW_GAP = 8;
/** The rows that stand where the room cannot be measured. */
const UNMEASURED_ROWS = 3;
/** How far whole-px heights put two readings of one room apart, a list that fits against one that runs past. */
const ROOM_ROUNDING = 1;
/** From this many rows up, a turn exchanges two of them. */
const TWO_SWAPS_FROM = 4;

/** The last row's entrance can extend the panel's scroll range. Clip its travel beyond the focus ring. */
const SEAT: CSSProperties = {
  position: 'relative', flex: '1 0 auto', display: 'flex', flexDirection: 'column',
  overflowY: 'clip',
  ...scrollBleed({ top: CONTROL_CLEARANCE, right: 0, bottom: CONTROL_CLEARANCE, left: 0 }),
};
const ROWS: CSSProperties = { flex: 'none', display: 'flex', flexDirection: 'column', gap: ROW_GAP };
/** Takes the height the body has over under the rows, and none of its own. */
const REST: CSSProperties = { flex: '1 1 0', minHeight: 0 };
/** Every member's row at the list's width, out of sight, for the height the tallest of them takes. */
const MEASURE: CSSProperties = { position: 'absolute', left: 0, right: 0, top: 0, height: 0, overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' };
/** The moment a picture of the list holds it at, in place of live draws and turns. */
let moment: { seed: number; turns: number } | null = null;

/** Holds every list at `moment` of one seed's run, for pictures that repeat; null returns it to live. */
export function __setTaskListMoment(next: { seed: number; turns: number } | null): void {
  moment = next;
}

/** Waits until `urls` are fetched and decoded, so a row never arrives ahead of its picture; null
 *  where pictures cannot be decoded ahead (no `decode`), which leaves nothing to wait for. */
function decoded(urls: readonly string[]): Promise<unknown> | null {
  if (urls.length === 0 || typeof Image === 'undefined' || typeof Image.prototype.decode !== 'function') return null;
  return Promise.all(urls.map((url) => {
    const image = new Image();
    image.src = url;
    // A picture that fails to load still lets its row in; the row then stands on its plain seat.
    return image.decode().catch(() => undefined);
  }));
}

/** A row fills its slot, whose height is the tallest row's. */
const SLOT: CSSProperties = { display: 'flex' };
const SLOT_ROW: CSSProperties = { flex: '1 1 auto', minWidth: 0, display: 'flex' };
const PICTURE: CSSProperties = { display: 'block', width: '100%', height: '100%', objectFit: 'cover' };

/**
 * The recommended tasks of a welcome: every row that starts inside the room the body has, so the
 * last may run on under the body's own scroll fade; the first `lead` of `rows` ahead of the rest,
 * the others drawn by `random`. Each new `beat` exchanges one or two rows for members not standing,
 * once their pictures are decoded, except while the pointer or the focus is on the list, and never
 * the row `chosen`. Every row takes the height of the pool's tallest, so an exchange moves nothing.
 * In a picture of the interface the rows are the first of `rows` and stand still.
 * With `onPick` a row is a control; without it the rows are inert samples.
 */
export function TaskList({ rows, lead = 0, beat, chosen = null, onPick, onPointerMove, random = Math.random }: {
  rows: readonly TaskRow[];
  lead?: number;
  /** A counter the host advances; a new value is one turn of the list. */
  beat: number;
  /** The id of the row that reads as chosen. */
  chosen?: string | null;
  onPick?(row: TaskRow): void;
  onPointerMove?(): void;
  random?(): number;
}) {
  const still = useUiPreview();
  const list = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  /** The height from the list's top to the end of what the body shows without scrolling. */
  const [room, setRoom] = useState(0);
  const readRoom = (): void => {
    if (!list.current || !rest.current) return;
    const viewport = list.current.closest<HTMLElement>('[data-scroll-viewport]');
    const content = list.current.closest<HTMLElement>('[data-scroll-content]');
    // What the body's content stands past its viewport is the list's own run past the room. The
    // content's box says so; the scroll height also counts the offset an arriving row starts at.
    const past = viewport && content ? Math.max(0, content.offsetHeight - viewport.clientHeight) : 0;
    const read = Math.max(0, list.current.offsetHeight + rest.current.offsetHeight - past);
    // The room must read the same however many rows stand, or a row it lets in would put itself out again.
    setRoom((was) => (Math.abs(read - was) <= ROOM_ROUNDING ? was : read));
  };
  // A view swap can mount the foot after the list, before the first paint. A resize notification
  // alone would leave one frame of rows measured without the foot.
  useLayoutEffect(readRoom);
  useObservedSize(() => [list.current, rest.current], readRoom, [], { immediate: false });
  useLayoutEffect(() => {
    const viewport = list.current?.closest<HTMLElement>('[data-scroll-viewport]');
    return viewport ? observeScrollGeometry(viewport, readRoom) : undefined;
  }, []);
  const measure = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState(0);
  useObservedSize(() => (measure.current ? [measure.current, ...measure.current.children] as HTMLElement[] : null), ([stack]) => {
    setSlot(Math.max(0, ...[...stack!.children].map((row) => (row as HTMLElement).offsetHeight)));
  }, [rows]);
  const fits = slot > 0 && room > 0 ? Math.max(1, Math.ceil(room / (slot + ROW_GAP))) : UNMEASURED_ROWS;
  const count = Math.min(rows.length, fits);

  const members = rows.map((row) => row.id);
  const key = `${count}|${lead}|${members.join(' ')}`;
  const [dealt, setDealt] = useState(() => ({ key, shown: deal([], members, lead, count, random) }));
  if (dealt.key !== key) setDealt({ key, shown: deal(dealt.shown, members, lead, count, random) });

  const swaps = count >= TWO_SWAPS_FROM ? 2 : 1;
  /** Whether the pointer or the focus is on the list, which holds its rows where they are. */
  const held = useRef({ pointer: false, focus: false });
  const turned = useRef(beat);
  const steady = (): boolean => !still && !held.current.pointer && !held.current.focus;
  const turn = useEffectEvent(() => {
    if (!steady()) return;
    const from = dealt;
    const shown = exchange(from.shown, members, swaps, chosen, random);
    // The rows give way only if the list still stands as it did when the pictures were asked for.
    const land = (): void => { if (steady()) setDealt((was) => (was === from ? { key: from.key, shown } : was)); };
    const urls = shown.filter((id) => !from.shown.includes(id)).map((id) => rows.find((row) => row.id === id)?.picture ?? '').filter(Boolean);
    const ready = decoded(urls);
    if (ready) void ready.then(land); else land();
  });
  useEffect(() => {
    if (turned.current === beat) return;
    turned.current = beat;
    turn();
  }, [beat]);

  const posed = still ? members.slice(0, count) : null;
  const shown = posed ?? (moment ? dealtMoment(members, lead, count, swaps, moment) : dealt.shown);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (
    <div data-testid="welcome-tasks" style={SEAT}>
      <div
        ref={list}
        style={ROWS}
        onPointerEnter={() => { held.current.pointer = true; }}
        onPointerLeave={() => { held.current.pointer = false; }}
        onFocus={() => { held.current.focus = true; }}
        onBlur={() => { held.current.focus = false; }}
        onPointerMove={onPointerMove}
      >
        {shown.map((id, i) => {
          const row = byId.get(id);
          if (!row) return null;
          return (
            <div key={i} style={slot > 0 ? { ...SLOT, height: slot } : SLOT}>
              <AnimatePresence mode="wait">
                <Arrive key={id} index={i} style={SLOT_ROW}>
                  <PictureRow
                    testId={row.testId}
                    picture={<img src={row.picture} alt="" style={PICTURE} />}
                    name={row.name}
                    caption={row.caption}
                    {...(onPick ? { chosen: chosen === id, onPick: () => onPick(row) } : {})}
                  />
                </Arrive>
              </AnimatePresence>
            </div>
          );
        })}
      </div>
      <div ref={rest} style={REST} />
      <div aria-hidden="true" style={MEASURE}>
        <div ref={measure}>
          {rows.map((row) => <PictureRow key={row.id} testId="welcome-task-measure" picture={<span />} name={row.name} caption={row.caption} />)}
        </div>
      </div>
    </div>
  );
}
