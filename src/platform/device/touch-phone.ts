/** Whether the device is a phone used by touch, read from its primary pointer and its screen. */
import { initialInputMode, readInputEnv } from './input-mode';

/** What a device reports of itself: its primary pointer, its touch points and its screen in CSS px. */
export interface DeviceEnv {
  primaryCoarse: boolean;
  maxTouchPoints: number;
  screenWidth: number;
  screenHeight: number;
}

/** A screen's shorter side, in CSS px, from which the device is a tablet: Android's narrowest
 *  tablets report 600 and an iPad mini 744, while the widest phones stay under 500. */
const TABLET_SHORT_SIDE = 600;

/** The live device's `DeviceEnv`; `screen` reports the device's screen, whatever the window's size,
 *  and no screen at all outside a browser. */
function readDeviceEnv(): DeviceEnv {
  const size = typeof screen === 'undefined' ? null : screen;
  return { ...readInputEnv(), screenWidth: size?.width ?? 0, screenHeight: size?.height ?? 0 };
}

/** A phone used by touch: the device starts in touch mode (`initialInputMode`) and its screen's
 *  shorter side is a phone's. The shorter side is read because iOS reports the upright screen
 *  however the phone is held and Android the screen as held. */
export function isTouchPhone(env: DeviceEnv = readDeviceEnv()): boolean {
  const short = Math.min(env.screenWidth, env.screenHeight);
  return initialInputMode(env) === 'touch' && short > 0 && short < TABLET_SHORT_SIDE;
}
