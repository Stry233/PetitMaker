// @vitest-environment jsdom
/** The determinate ring draws its reading, and only its reading. */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { ProgressRing, RING_TURN } from '../../../ui/primitives/ProgressRing';

/** The share of the ring the arc covers, its round caps included. */
function drawnShare(value: number): number {
  const { container } = render(<ProgressRing value={value} />);
  const circles = container.querySelectorAll('circle');
  if (circles.length < 2) return 0;
  const arc = circles[1]!;
  const dash = Number(arc.getAttribute('stroke-dasharray')!.split(' ')[0]);
  return (dash + Number(arc.getAttribute('stroke-width'))) / RING_TURN;
}

describe('ProgressRing', () => {
  it('draws no arc at nothing and the whole ring at full', () => {
    expect(drawnShare(0)).toBe(0);
    expect(drawnShare(1)).toBeCloseTo(1);
  });

  it('draws the share it is given, and never past either end', () => {
    expect(drawnShare(0.6)).toBeCloseTo(0.6);
    expect(drawnShare(1.4)).toBeCloseTo(1);
    expect(drawnShare(-0.2)).toBe(0);
  });

  it('stands still and hidden from assistive technology, which reads the wait from its owner', () => {
    const { container } = render(<ProgressRing value={0.5} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.classList.contains('pw-busy')).toBe(false);
  });
});
