import { describe, expect, it } from 'vitest';

import { CALIBRATED_FRAMING } from '../../../pipelines/planet-scan/frame/framing';
import { hudLayout, readHud } from '../../../pipelines/planet-scan/frame/hud';
import { ScanGate } from '../../../pipelines/planet-scan/frame/scan-gate';
import { SCAN_PROFILE } from '../../../pipelines/planet-scan/model/profile';
import { BOLD_GLYPHS, CALIBRATED_GLYPHS, drawZoomButtons, hudFrame } from './synthetic';

const { width: FW, height: FH } = SCAN_PROFILE.frame;

// The HUD inset inside the window as the calibrated recordings show it, and as recordings whose
// bottom bar reaches the window's edges show it.
const layouts = { inset: hudLayout(CALIBRATED_FRAMING), edge: hudLayout({ ...CALIBRATED_FRAMING, hudInset: 0.3 }) };

describe('the map view\'s HUD', () => {
  for (const [glyphName, glyphs] of [['as calibrated', CALIBRATED_GLYPHS], ['larger and bolder', BOLD_GLYPHS]] as const) {
    for (const [layoutName, layout] of Object.entries(layouts)) {
      it(`starts the scan on a frame at maximum zoom whose zoom buttons' glyphs are drawn ${glyphName} (${layoutName})`, () => {
        const data = hudFrame(SCAN_PROFILE.hud.zoom.knobCentre, null, layout);
        drawZoomButtons(data, layout, glyphs);
        const hud = readHud({ width: FW, height: FH, data }, layout);
        expect(hud.whole).toBe(true);
        expect(new ScanGate().admit(hud, 0)).toBe(true);
      });
    }
  }
});
