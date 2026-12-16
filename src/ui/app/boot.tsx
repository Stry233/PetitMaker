/**
 * Mounting an edition: the first map opens before the first render, so the views mount over a map
 * rather than installing one themselves. Both editions open a fresh map; a saved session is offered
 * by the shell from its own card and restored on request.
 */
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { prepareEditor } from '../../editor/session/install';
import { loadLocale } from '../../i18n/translations';
import { useEditorStore } from '../../state/store';
import { publishMotionVars } from '../design/motion/css-vars';

/** How long the first render waits for the saved locale's strings, in ms; past it the editor opens in
 *  English and redraws in the locale when its strings arrive. */
export const LOCALE_WAIT_MS = 4000;

/** Readies the editor (`editor/session/install.ts:prepareEditor`), then renders `app` into `root`
 *  once the saved locale's strings have arrived, or `LOCALE_WAIT_MS` has passed, and `ready` has
 *  settled; a failed load renders in English, the fallback of every string. */
export function mountApp(root: HTMLElement, app: ReactNode, ready?: Promise<unknown>): void {
  prepareEditor();
  publishMotionVars();
  const render = () => { createRoot(root).render(<StrictMode>{app}</StrictMode>); };
  const strings = Promise.race([loadLocale(useEditorStore.getState().locale), new Promise<void>((waited) => { setTimeout(waited, LOCALE_WAIT_MS); })]);
  void Promise.allSettled([strings, ready]).then(render);
}
