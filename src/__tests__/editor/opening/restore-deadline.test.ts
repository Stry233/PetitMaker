// @vitest-environment jsdom
/**
 * What ends the saved-session offer besides its two answers: the visitor setting to work declines
 * it, and the offer standing on screen for its whole wait resumes the session by itself. Resuming
 * covers the map first, then reports the restore and announces the arrival.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMapTemplate } from '../../../config/maps';
import { CommandType, TerrainType } from '../../../core/model/types';
import { createGridState } from '../../../core/model/planet/template';
import { newMap } from '../../../editor/operations';
import { __resetArrivals, subscribeArrival } from '../../../editor/opening/arrival';
import { editorPort } from '../../../editor/live/context';
import { RESTORE_AFTER_MS } from '../../../editor/opening/restore-clock';
import { __setRestoreOffer, acceptRestoreOffer, onSessionRestored, restoreDeadline, restoreOffer, showRestoreDeadline, whenRestoreBegins, whenRestoreDeclined } from '../../../editor/opening/restore';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import type { RestoredAutosave } from '../../../io/storage/stored-save';
import { useEditorStore } from '../../../state/store';

const s = () => useEditorStore.getState();
const saved = (): RestoredAutosave => ({ state: createGridState(getMapTemplate('tafa')) });

beforeEach(() => {
  vi.useFakeTimers();
  __resetArrivals();
  publishChosenSurfaces(false);
  __setRestoreOffer(null);
  newMap(editorPort, 'hexia');
});
afterEach(() => {
  __setRestoreOffer(null);
  publishChosenSurfaces(false);
  vi.useRealTimers();
});

describe('the visitor setting to work', () => {
  it('declines the offer once a surface they chose stands open', () => {
    const wipe = vi.fn();
    const off = whenRestoreDeclined(wipe);
    __setRestoreOffer(saved());
    publishChosenSurfaces(true);
    expect(restoreOffer()).toBeNull();
    expect(wipe).toHaveBeenCalledTimes(1);
    off();
  });

  it('declines at once an offer stood while such a surface is open', () => {
    publishChosenSurfaces(true);
    __setRestoreOffer(saved());
    expect(restoreOffer()).toBeNull();
  });

  it('declines the offer at their first edit, and not at a map merely opening', () => {
    __setRestoreOffer(saved());
    newMap(editorPort, 'hexia');
    expect(restoreOffer()).not.toBeNull();
    s().commandExecutor!.execute({ type: CommandType.PaintTerrain, cells: [{ x: 80, y: 40 }], terrainType: TerrainType.Mountain, elevation: 1 });
    expect(restoreOffer()).toBeNull();
  });
});

describe('the offer on screen', () => {
  it('resumes the saved session by itself once it has stood there for the whole wait', () => {
    const offer = saved();
    __setRestoreOffer(offer);
    vi.advanceTimersByTime(2 * RESTORE_AFTER_MS);
    expect(restoreOffer(), 'an offer not on screen waits').toBe(offer);
    const leave = showRestoreDeadline();
    expect(restoreDeadline()).toEqual({ spentMs: 0, running: true, stopped: false });
    vi.advanceTimersByTime(RESTORE_AFTER_MS - 1);
    expect(restoreOffer()).toBe(offer);
    vi.advanceTimersByTime(1);
    expect(restoreOffer()).toBeNull();
    expect(s().gridState).toBe(offer.state);
    expect(restoreDeadline().running).toBe(false);
    leave();
  });

});

describe('resuming the saved session', () => {
  it('covers the map before the restore lands, then reports the restore and announces the arrival', () => {
    const offer = saved();
    const order: string[] = [];
    const wipe = vi.fn();
    const stops = [
      whenRestoreBegins(() => { order.push(s().gridState === offer.state ? 'covered late' : 'covered'); }),
      onSessionRestored(() => { order.push(s().gridState === offer.state ? 'restored' : 'restored early'); }),
      subscribeArrival((arrival) => { order.push(`arrival ${arrival.kind}`); }),
      whenRestoreDeclined(wipe),
    ];
    expect(acceptRestoreOffer(), 'with no offer standing').toBe(false);
    __setRestoreOffer(offer);
    expect(acceptRestoreOffer()).toBe(true);
    expect(order).toEqual(['covered', 'restored', 'arrival restored']);
    expect(restoreOffer()).toBeNull();
    expect(wipe, 'resuming is no decline').not.toHaveBeenCalled();
    for (const stop of stops) stop();
  });
});
