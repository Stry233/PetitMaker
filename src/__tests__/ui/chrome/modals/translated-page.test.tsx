// @vitest-environment jsdom
/**
 * A page the browser has translated: its translator replaces each text node with its own elements, as
 * Chrome's does, and the press that follows (Export image turning busy, a file chosen in Import) must
 * redraw its control without touching a text node it no longer holds, which would fail the window.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider } from '../../../../i18n/context';
import { ActionButton } from '../../../../ui/primitives/controls/ActionButton';
import { ImportDropZone } from '../../../../ui/chrome/modals/import/ImportDropZone';

/** Replaces every text node under `root` with `<font><font>text</font></font>`, as a page translator does. */
function translate(root: Element): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue?.trim()) texts.push(node as Text);
  for (const text of texts) {
    const outer = document.createElement('font');
    const inner = outer.appendChild(document.createElement('font'));
    inner.textContent = text.nodeValue;
    text.parentNode!.replaceChild(outer, text);
  }
}

const shown = (children: React.ReactNode) => <MotionConfig reducedMotion="always"><I18nProvider>{children}</I18nProvider></MotionConfig>;

afterEach(cleanup);

describe('a translated page', () => {
  it('lets a button turn busy and back, as Export image does when pressed', () => {
    const view = render(shown(<ActionButton busy={false}>Export image</ActionButton>));
    translate(view.container);
    view.rerender(shown(<ActionButton busy>Export image</ActionButton>));
    expect(screen.getByRole('button').getAttribute('aria-busy')).toBe('true');
    view.rerender(shown(<ActionButton busy={false}>Export image</ActionButton>));
    expect(screen.getByRole('button').getAttribute('aria-busy')).not.toBe('true');
  });

  it('lets Import show its busy line once a file is chosen', () => {
    const view = render(shown(<ImportDropZone busy={false} onClick={() => {}} />));
    translate(view.container);
    act(() => view.rerender(shown(<ImportDropZone busy onClick={() => {}} />)));
    expect(screen.getByTestId('import-drop-zone')).toBeTruthy();
  });
});
