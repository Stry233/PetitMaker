/*
 * The pictures chosen for the next order, held by the column while the panel is mounted: in the order
 * they were chosen, up to the most an order takes, made in the page and never stored. A file that
 * gives no picture is told in a toast, as a file the import cannot read is, and so is one the order
 * has no room for. They stay through a model that takes no pictures and a connection that drops,
 * and go with an order once a model that takes them is connected.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAgentSession } from '../../../agent/boot';
import type { OrderPicture, OrderPictureFault } from '../../../agent/panel';
import type { Translate } from '../../../i18n/keys';
import { showToast } from '../../../platform/channels/toast-bus';
import type { PanelAttachProps } from '../panel-shell-props';

/** How the page makes an order's picture, handed in by the column, the one place that runs the harness. */
export interface PictureMaker {
  /** The file types the chooser offers. */
  accept: string;
  /** The largest file read as a picture, in MB. */
  maxMb: number;
  /** The most pictures one order takes. */
  max: number;
  fromFile(file: Blob): Promise<{ picture: OrderPicture } | { fault: OrderPictureFault }>;
  ofView(): Promise<OrderPicture | null>;
}

function faultText(fault: OrderPictureFault, maxMb: number, t: Translate): string {
  switch (fault) {
    case 'type': return t('agent.picture_unsupported');
    case 'size': return t('agent.picture_too_large', { size: maxMb });
    case 'unreadable': return t('agent.picture_unreadable');
  }
}

const NONE: readonly OrderPicture[] = [];

/** `reads` is whether the connected model takes pictures: where it takes none, none is added and none goes with an order. */
export function useOrderPicture(reads: boolean, make: PictureMaker, t: Translate): {
  attach: PanelAttachProps;
  /** The chosen pictures, as an order being sent takes them. */
  held: readonly OrderPicture[] | undefined;
  /** Takes the pictures out of the field once an order went with them. */
  clear(): void;
} {
  const [chosen, setChosen] = useState(NONE);
  /** The same list as it stands now, which a reading that lands later asks for its room. */
  const list = useRef(NONE);
  const put = useCallback((next: readonly OrderPicture[]) => {
    list.current = next;
    setChosen(next);
  }, []);
  /** Counts the times the field was emptied, so a slow reading never lands in a later order's row. */
  const emptied = useRef(0);
  /** The readings under way, which have their place in the order kept, and whether there is one, which a send waits on. */
  const reading = useRef(0);
  const [busy, setBusy] = useState(false);
  const readings = useCallback((more: number) => {
    reading.current += more;
    setBusy(reading.current > 0);
  }, []);

  const full = useCallback(() => showToast(t('agent.pictures_full_toast', { n: make.max }), 'error'), [make, t]);
  /** How many of `asked` more pictures the order still takes; the rest are told off in a toast. */
  const room = useCallback((asked: number): number => {
    const left = Math.max(0, make.max - list.current.length - reading.current);
    if (asked > left) full();
    return Math.min(asked, left);
  }, [make, full]);
  /** A picture read lands here: pictures that came back meanwhile may have left it no room, which is said then. */
  const add = useCallback((picture: OrderPicture) => {
    if (list.current.length >= make.max) full();
    else put([...list.current, picture]);
  }, [make, put, full]);

  const onFiles = useCallback((files: readonly File[]) => {
    const taken = files.slice(0, room(files.length));
    const mine = emptied.current;
    readings(taken.length);
    void (async () => {
      // One after another, so the pictures stand in the order their files were chosen.
      for (const file of taken) {
        const read = await make.fromFile(file);
        if (mine !== emptied.current) return;
        readings(-1);
        if ('fault' in read) showToast(faultText(read.fault, make.maxMb, t), 'error');
        else add(read.picture);
      }
    })();
  }, [make, room, readings, add, t]);
  const onView = useCallback(() => {
    if (room(1) === 0) return;
    const mine = emptied.current;
    readings(1);
    void make.ofView().then((picture) => {
      if (mine !== emptied.current) return;
      readings(-1);
      if (picture === null) showToast(t('agent.add_view_failed'), 'error');
      else add(picture);
    });
  }, [make, room, readings, add, t]);
  const onRemove = useCallback((nth: number) => put(list.current.filter((_, at) => at !== nth)), [put]);
  const clear = useCallback(() => {
    emptied.current++;
    reading.current = 0;
    setBusy(false);
    put(NONE);
  }, [put]);

  // An order refused for its words comes back with its pictures: they stand ahead of any chosen since, which stay
  // as far as an order has room, and the limit is said of what does not fit. A file still being read is not
  // counted here: it says for itself what became of it once it is read.
  const returned = useAgentSession((s) => s.returnedPictures);
  const takeReturned = useAgentSession((s) => s.takeReturnedPictures);
  useEffect(() => {
    if (returned === null) return;
    const back = takeReturned() ?? [];
    if (back.length + list.current.length > make.max) full();
    put([...back, ...list.current].slice(0, make.max));
  }, [returned, takeReturned, make, put, full]);

  const held = useMemo(() => (reads && chosen.length > 0 ? chosen : undefined), [reads, chosen]);
  const attach = useMemo((): PanelAttachProps => ({
    reads, reading: busy, accept: make.accept, max: make.max, onFiles, onView, onRemove,
    chosen: chosen.flatMap((picture) => (picture.image !== undefined ? [{ from: picture.from, src: picture.image }] : [])),
  }), [reads, busy, make, chosen, onFiles, onView, onRemove]);
  return { attach, held, clear };
}
