import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { isTouchPhone, type DeviceEnv } from '../../../platform/device/touch-phone';

const finger = { primaryCoarse: true, maxTouchPoints: 5 };
const device = (env: Partial<DeviceEnv>): DeviceEnv => ({ ...finger, screenWidth: 390, screenHeight: 844, ...env });

describe('a touch phone', () => {
  spec('UI-125', 'a phone is one held upright or sideways', () => {
    expect(isTouchPhone(device({}))).toBe(true);
    expect(isTouchPhone(device({ screenWidth: 844, screenHeight: 390 }))).toBe(true);
    expect(isTouchPhone(device({ screenWidth: 440, screenHeight: 956 }))).toBe(true);
  });

  spec('UI-125', 'a tablet is not a phone, however it is held', () => {
    expect(isTouchPhone(device({ screenWidth: 600, screenHeight: 960 }))).toBe(false);
    expect(isTouchPhone(device({ screenWidth: 744, screenHeight: 1133 }))).toBe(false);
    expect(isTouchPhone(device({ screenWidth: 1133, screenHeight: 744 }))).toBe(false);
  });

  spec('UI-125', 'a device whose main pointer is not a finger is not a phone', () => {
    expect(isTouchPhone(device({ primaryCoarse: false }))).toBe(false);
    expect(isTouchPhone(device({ maxTouchPoints: 0 }))).toBe(false);
    expect(isTouchPhone(device({ primaryCoarse: false, maxTouchPoints: 0, screenWidth: 1440, screenHeight: 900 }))).toBe(false);
  });

  spec('UI-125', 'a device that reports no screen is not a phone', () => {
    expect(isTouchPhone(device({ screenWidth: 0, screenHeight: 0 }))).toBe(false);
  });
});
