// @vitest-environment jsdom
/** A scroll area that may hold no control is reached from the keyboard while it has somewhere to scroll. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ScrollArea } from '../../../../ui/primitives/scroll/ScrollArea';

/** Gives every element a content height and a box height, as a layout engine would. */
function layout(scrollHeight: number, clientHeight: number): void {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
}

const viewport = (container: HTMLElement): HTMLElement => container.querySelector<HTMLElement>('[data-scroll-viewport]')!;

afterEach(() => { vi.restoreAllMocks(); });

describe('ScrollArea keyboard reach', () => {
  it('is a tab stop while its content is taller than its box', () => {
    layout(300, 100);
    const { container } = render(<ScrollArea gutter="auto" keyboard><p>Text alone</p></ScrollArea>);
    expect(viewport(container).tabIndex).toBe(0);
  });

  it('is no tab stop while everything fits', () => {
    layout(100, 100);
    const { container } = render(<ScrollArea gutter="auto" keyboard><p>Text alone</p></ScrollArea>);
    expect(viewport(container).hasAttribute('tabindex')).toBe(false);
  });

  it('leaves the tab order alone where the caller did not ask', () => {
    layout(300, 100);
    const { container } = render(<ScrollArea gutter="auto"><p>Text alone</p></ScrollArea>);
    expect(viewport(container).hasAttribute('tabindex')).toBe(false);
  });
});
