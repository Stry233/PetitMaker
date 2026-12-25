// @vitest-environment jsdom
/**
 * The saved-session offer's one decline: Start fresh, the arrival notice's answers, a handed file and
 * the visitor setting to work all let the saved session go through it, with the assistant's session of
 * its map, and taking the offer to restore it is no decline.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { runCommand } from '../../../editor/commands/run';
import { host } from '../../../editor/host/host';
import { newMap } from '../../../editor/operations';
import { editorPort } from '../../../editor/live/context';
import { startPlanetEditing, stopPlanetEditing } from '../../../editor/planet/planet-editing';
import { __setRestoreOffer, acceptRestoreOffer, declineRestoreOffer, restoreOffer, subscribeRestoreOffer, whenRestoreBegins, whenRestoreDeclined } from '../../../editor/opening/restore';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { useEditorStore } from '../../../state/store';
import type { RestoredAutosave } from '../../../io/storage/stored-save';
import { createGridState } from '../../../core/model/planet/template';
import { getMapTemplate } from '../../../config/maps';

const SAVED: RestoredAutosave = { state: createGridState(getMapTemplate('hexia')) };

beforeEach(() => { __setRestoreOffer(null); });

describe('declining the saved-session offer', () => {
  it("lets the saved session go with the edition's own part, once", () => {
    const wipe = vi.fn();
    const off = whenRestoreDeclined(wipe);
    __setRestoreOffer(SAVED);
    declineRestoreOffer();
    expect(restoreOffer()).toBeNull();
    expect(wipe).toHaveBeenCalledTimes(1);
    declineRestoreOffer();
    expect(wipe, 'a decline with no offer standing falls on nothing').toHaveBeenCalledTimes(1);
    off();
  });

  it('is no decline when the offer is taken to restore it', () => {
    const wipe = vi.fn();
    const off = whenRestoreDeclined(wipe);
    __setRestoreOffer(SAVED);
    expect(acceptRestoreOffer()).toBe(true);
    expect(restoreOffer()).toBeNull();
    expect(acceptRestoreOffer()).toBe(false);
    declineRestoreOffer();
    expect(wipe).not.toHaveBeenCalled();
    off();
  });

  it('tells its readers each time the offer moves', () => {
    const heard = vi.fn();
    const off = subscribeRestoreOffer(heard);
    __setRestoreOffer(SAVED);
    declineRestoreOffer();
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });

  it('runs no part once the edition released it', () => {
    const wipe = vi.fn();
    whenRestoreDeclined(wipe)();
    __setRestoreOffer(SAVED);
    declineRestoreOffer();
    expect(wipe).not.toHaveBeenCalled();
  });
});

describe('the welcome-back offer by command', () => {
  const s = () => useEditorStore.getState();
  const saved = (): RestoredAutosave => ({ state: createGridState(getMapTemplate('tafa')) });
  const ran = async (id: string): Promise<void> => { expect(await runCommand(id), id).toMatchObject({ ok: true }); };
  const refused = async (id: string): Promise<void> => { expect(await runCommand(id), id).toMatchObject({ ok: false }); };

  beforeEach(() => {
    publishChosenSurfaces(false);
    newMap(editorPort, 'hexia');
    s().setTourRunning(false);
    s().setAssistantOpen(false);
  });
  afterEach(() => {
    __setRestoreOffer(null);
    stopPlanetEditing({ discard: true });
    host.camera.takeQueued();
  });

  it('session.restore resumes the saved session as Resume does, behind the cover the root registered', async () => {
    const offer = saved();
    const cover = vi.fn();
    const off = whenRestoreBegins(cover);
    __setRestoreOffer(offer);
    await ran('session.restore');
    off();
    expect(cover).toHaveBeenCalledTimes(1);
    expect(s().gridState).toBe(offer.state);
    expect(restoreOffer()).toBeNull();
  });

  it('session.restore restores nothing with no offer standing, behind the welcome tips or while a planet is edited', async () => {
    const open = s().gridState;
    await refused('session.restore');
    const offer = saved();
    __setRestoreOffer(offer);
    s().setTourRunning(true);
    await refused('session.restore');
    s().setTourRunning(false);
    expect(startPlanetEditing(null, false)).toBe(true);
    const canvas = s().gridState;
    await refused('session.restore');
    expect(s().gridState).toBe(canvas);
    stopPlanetEditing({ discard: true });
    expect(s().gridState).toBe(open);
    expect(restoreOffer(), 'a refusal leaves the offer standing').toBe(offer);
  });
});
