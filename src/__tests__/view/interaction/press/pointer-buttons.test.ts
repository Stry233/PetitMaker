/** Which mouse buttons navigate the camera, and what a mask of held buttons says. */
import { describe, it, expect } from 'vitest';
import { holdsNoButton, holdsPrimary, isNavButton } from '../../../../view/interaction/press/pointer-buttons';

describe('pointer buttons', () => {
  it('treats middle and right as navigation', () => {
    expect(isNavButton(1)).toBe(true);
    expect(isNavButton(2)).toBe(true);
  });

  it('leaves the primary and the extra buttons alone', () => {
    expect(isNavButton(0)).toBe(false);
    expect(isNavButton(3)).toBe(false);
    expect(isNavButton(4)).toBe(false);
  });

  it('reads the primary button held from a buttons mask, alone or with others', () => {
    expect(holdsPrimary(1)).toBe(true);
    expect(holdsPrimary(1 | 2 | 4)).toBe(true);
    expect(holdsPrimary(2 | 4)).toBe(false);
    expect(holdsPrimary(0)).toBe(false);
  });

  it('reads no button held only from an empty mask', () => {
    expect(holdsNoButton(0)).toBe(true);
    expect(holdsNoButton(1)).toBe(false);
    expect(holdsNoButton(4)).toBe(false);
  });
});
