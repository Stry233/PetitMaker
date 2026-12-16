// @vitest-environment jsdom
/**
 * The seam handle a finger drags: a second finger landing on a held handle, or another pointer's
 * cancel, never takes the hold from the finger holding it, so lifting that finger always ends it; a
 * tap's own click never presses what the tap brought under the finger.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { SeamHandle } from '../../../../ui/primitives/controls/SeamHandle';

function mount() {
  const onDrag = vi.fn<(dy: number | null) => void>();
  const onRelease = vi.fn<(dy: number) => void>();
  render(<SeamHandle label="Resize" zoom={1} value={{ now: 0, min: 0, max: 100 }} clamp={(dy) => dy}
    onDrag={onDrag} onRelease={onRelease} onStep={() => {}} style={{}} />);
  return { handle: screen.getByRole('separator', { name: 'Resize' }), onDrag, onRelease };
}

/** jsdom has no PointerEvent; a MouseEvent of the pointer's type carries what the handle reads. */
function finger(el: Element, type: string, pointerId: number, y: number): void {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: y });
  Object.defineProperties(e, { pointerId: { value: pointerId }, pointerType: { value: 'touch' } });
  act(() => { el.dispatchEvent(e); });
}

afterEach(cleanup);

describe('the seam handle under two fingers', () => {
  it('ends the hold when the finger holding it lifts, whatever a second finger did', () => {
    const { handle, onDrag, onRelease } = mount();
    finger(handle, 'pointerdown', 1, 100);
    finger(handle, 'pointermove', 1, 150);
    finger(handle, 'pointerdown', 2, 300);
    finger(handle, 'pointermove', 2, 260);
    finger(handle, 'pointerup', 2, 260);
    finger(handle, 'pointerup', 1, 150);
    expect(onRelease.mock.calls.map((call) => call[0]), 'one release, of the first finger').toEqual([50]);
    expect(onDrag).toHaveBeenLastCalledWith(null);
  });

  it('keeps the hold through another pointer cancelled or losing capture', () => {
    const { handle, onDrag, onRelease } = mount();
    finger(handle, 'pointerdown', 1, 100);
    finger(handle, 'pointermove', 1, 140);
    finger(handle, 'pointercancel', 2, 0);
    finger(handle, 'lostpointercapture', 2, 0);
    expect(onDrag, 'the hold stands').not.toHaveBeenCalledWith(null);
    finger(handle, 'pointermove', 1, 160);
    finger(handle, 'pointerup', 1, 160);
    expect(onRelease.mock.calls.map((call) => call[0])).toEqual([60]);
    expect(onDrag).toHaveBeenLastCalledWith(null);
  });
});

describe('a tap on the seam handle', () => {
  it('keeps the click completing it from pressing what the tap brought under the finger', () => {
    const onTap = vi.fn();
    const pressed = vi.fn();
    render(<>
      <SeamHandle label="Resize" zoom={1} value={{ now: 0, min: 0, max: 100 }} clamp={(dy) => dy}
        onDrag={() => {}} onRelease={() => {}} onTap={onTap} onStep={() => {}} style={{}} />
      <button type="button" onClick={pressed}>Select</button>
    </>);
    const handle = screen.getByRole('separator', { name: 'Resize' });
    finger(handle, 'pointerdown', 1, 100);
    finger(handle, 'pointerup', 1, 100);
    expect(onTap).toHaveBeenCalledOnce();
    act(() => { screen.getByRole('button', { name: 'Select' }).click(); });
    expect(pressed, 'the click completing the tap').not.toHaveBeenCalled();
    act(() => { screen.getByRole('button', { name: 'Select' }).click(); });
    expect(pressed, 'a press of its own').toHaveBeenCalledOnce();
  });
});
