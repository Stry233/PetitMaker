/*
 * The working helpers' tags, each kept beside the area its helper was given: placed as the selection
 * card is, through the active view's projection, in the same turn the camera, the window or the view
 * changes, so a tag is drawn with the frame of the map it stands on and holds its side while the
 * camera moves. The areas themselves are drawn by the map (`useHelperZones`).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { host } from '../../../editor/host/host';
import { viewportSize } from '../../../platform/device/viewport/viewport-space';
import { getActiveView, onActiveViewChange } from '../../../view/active-view';
import { CARD_NAME_MAX, CARD_ROW, useCardLift } from '../../chrome/on-map/card-plate';
import { projectedBox } from '../../chrome/on-map/projected-box';
import { arrowAim, type CardSide } from '../../chrome/on-map/selection-card-layout';
import { framerMotion } from '../../design/motion';
import type { CalloutAim } from '../../primitives/callout/CalloutOutline';
import { clearMapArea } from '../../chrome/on-map/map-edge';
import { useObservedSize } from '../../primitives/render/use-observed-size';
import type { DockEdge } from '../../shell/dock/panel-frame';
import { helperColor } from '../glyphs/helper-forms';
import { HelperTag } from './HelperTag';
import { mapPart } from './map-part';
import { rectOf, type SiteHelper } from './site';
import { placeTag, type TagSize } from './tag-place';

/** A tag's parts the placement writes to, its row as last measured and the side it stands on. */
interface Seat {
  box: HTMLDivElement | null;
  aim: { current: ((aim: CalloutAim) => void) | null };
  size: TagSize | null;
  side?: CardSide;
}

/** Draws each working helper's area on the map as a plan zone in the helper's colour, under its name,
 *  for as long as the helper is among `helpers`. The zones are the view's own and enter no map. */
export function useHelperZones(helpers: readonly SiteHelper[]): void {
  const zones = useMemo(
    () => helpers.map((helper) => ({ id: helper.id, rect: rectOf(helper.box), color: helperColor(helper.ordinal), label: helper.label })),
    [helpers],
  );
  const asked = useRef(zones);
  asked.current = zones;
  const key = JSON.stringify(zones);
  useEffect(() => { host.place.zones(asked.current); }, [key]);
  // A view swapped in has been told nothing; the zones go with the layer.
  useEffect(() => {
    const off = onActiveViewChange(() => host.place.zones(asked.current));
    return () => { off(); host.place.zones([]); };
  }, []);
}

/** The tags of `helpers`, inside the marks' plane: a box drawn under the zoom `plane` whose corner
 *  stands at the corner of the map's part of the window. Each tag divides that zoom back out and
 *  draws at the card's own (`useCardLift`), so it is the size of a selection card in the same window.
 *  `cover` is the panel's box and `dock` its edge. */
export function HelperTags({ helpers, plane, cover, dock }: {
  helpers: readonly SiteHelper[];
  plane: number;
  cover?: RefObject<Element | null>;
  dock: DockEdge | null;
}) {
  const reduced = useReducedMotionConfig() === true;
  const { zoom, weights } = useCardLift();
  const seats = useRef(new Map<string, Seat>());
  const seatOf = (id: string): Seat => {
    let seat = seats.current.get(id);
    if (!seat) { seat = { box: null, aim: { current: null }, size: null }; seats.current.set(id, seat); }
    return seat;
  };
  const shown = useRef(helpers);
  shown.current = helpers;

  /** Reads each row at its name's natural width, so a fit never feeds on the one before. */
  const measure = useCallback(() => {
    for (const seat of seats.current.values()) {
      const row = seat.box?.querySelector<HTMLElement>('[data-tag-row]'), title = row?.querySelector<HTMLElement>('[data-card-title]');
      if (!seat.box || !row || !title) continue;
      seat.box.style.setProperty('--title-max', `${CARD_NAME_MAX}px`);
      seat.size = { title: title.offsetWidth * zoom, others: (row.offsetWidth - title.offsetWidth) * zoom, h: row.offsetHeight * zoom };
    }
  }, [zoom]);

  const place = useCallback(() => {
    const projection = getActiveView()?.projection;
    const viewport = viewportSize();
    const part = mapPart(cover?.current, dock);
    const clear = clearMapArea(viewport);
    const map = {
      left: Math.max(clear.left, part.left), top: clear.top, right: Math.min(clear.right, part.right), bottom: Math.min(clear.bottom, part.bottom),
    };
    const panel = dock === null ? part.over : null;
    for (const helper of shown.current) {
      const seat = seats.current.get(helper.id);
      if (!seat?.box || !seat.size) continue;
      const bounds = projection ? projectedBox(projection, rectOf(helper.box)) : null;
      const placed = bounds ? placeTag(bounds, seat.size, viewport, { map, panel, zoom, ...(seat.side ? { prefer: seat.side } : {}) }) : null;
      if (!placed) { seat.box.style.visibility = 'hidden'; delete seat.side; continue; }
      const { placement, titleCap } = placed;
      seat.side = placement.side;
      seat.box.style.visibility = '';
      seat.box.style.setProperty('--title-max', `${titleCap / zoom}px`);
      seat.box.style.transform = `translate(${(placement.left - part.left) / zoom}px, ${placement.top / zoom}px)`;
      const aimed = arrowAim(placement, zoom, CARD_ROW);
      seat.aim.current?.(aimed.aim);
      const card = seat.box.firstElementChild as HTMLElement | null;
      if (card) card.style.transformOrigin = aimed.origin;
    }
  }, [zoom, cover, dock]);

  // A row is read again only when its words change; every render places the tags, which reads no row.
  const said = helpers.map((helper) => `${helper.id}\n${helper.label}\n${helper.doing}`).join('\n');
  useLayoutEffect(measure, [said, measure]);
  useLayoutEffect(place);
  useLayoutEffect(() => host.place.watch(place), [place]);
  // A row's own size changes without a render where a face loads late.
  useObservedSize(
    () => [...seats.current.values()].map((seat) => seat.box?.querySelector<HTMLElement>('[data-tag-row]')),
    () => { measure(); place(); }, undefined, { immediate: false },
  );

  const keep = (id: string) => (el: HTMLDivElement | null): void => {
    if (el) seatOf(id).box = el;
    else seats.current.delete(id);
  };
  return (
    <AnimatePresence>
      {helpers.map((helper) => (
        <motion.div
          key={helper.id} ref={keep(helper.id)}
          exit={{ opacity: 0 }} transition={framerMotion('surface.leave', reduced)}
          style={{ position: 'absolute', left: 0, top: 0, width: 'max-content', zoom: zoom / plane, ...weights, visibility: 'hidden' }}
        >
          <HelperTag helper={helper} aimer={seatOf(helper.id).aim} />
        </motion.div>
      ))}
    </AnimatePresence>
  );
}
