// @vitest-environment jsdom
/** The walking views' touch stick: it walks for the finger that holds it, and for no other. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { WalkStick } from '../../../ui/shell/controls/walk/WalkStick';
import { walkIntent } from '../../../view/interaction/walk-intent';

beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number;
    constructor(type: string, init?: PointerEventInit) { super(type, init); this.pointerId = init?.pointerId ?? 1; }
  });
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the touch stick', () => {
  spec('UI-117', 'the stick walks the way it is pushed while the finger that pushed it holds it, whatever another finger does', () => {
    render(<WalkStick left={0} bottom={0} label="stick" />);
    const stick = screen.getByRole('application', { name: 'stick' });
    expect(walkIntent()).toEqual({ x: 0, y: 0 });
    fireEvent.pointerDown(stick, { pointerId: 5, clientX: 400, clientY: 0 });
    expect(walkIntent().x).toBeGreaterThan(0.9);
    // A second finger looks round on the map and lifts over the stick.
    fireEvent.pointerUp(stick, { pointerId: 9 });
    fireEvent.pointerCancel(stick, { pointerId: 9 });
    expect(walkIntent().x).toBeGreaterThan(0.9);
    fireEvent.pointerUp(stick, { pointerId: 5 });
    expect(walkIntent()).toEqual({ x: 0, y: 0 });
  });
});
