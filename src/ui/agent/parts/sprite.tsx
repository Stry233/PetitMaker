/*
 * Monochrome SVG sprite for the assistant panel, generated from the project's design source. Do not
 * hand-edit path data. Every visible fill and stroke uses `currentColor`; internal masks and even-odd
 * paths create knockouts without introducing a second paint color. The marks the interface's one set
 * already draws (`SET_MARKS`) come from `primitives/marks/line-glyphs.tsx` instead.
 */

import type { ComponentType } from 'react';
import { MASK_CUT, MASK_KEEP } from '../../design/drawing-palette';
import { CheckIcon, CloseIcon, ExternalLinkIcon, GearIcon } from '../../primitives/marks/line-glyphs';

const SYMBOLS = `
  <symbol id="pw-terrain-raise" viewBox="0 0 24 24"><g transform="translate(1.162 1.093) scale(0.907)"><path d="M 4 19.6 L 9.4 10.6 L 14.8 19.6 Z" fill="currentColor" stroke="currentColor" stroke-width="4.6" stroke-linejoin="round"/><path d="M 15.2 9 L 22 9 L 18.6 2.9 Z" fill="currentColor" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M 18.6 8.4 L 18.6 8.4 Q 20.4 8.4 20.4 10.2 L 20.4 13.4 Q 20.4 15.2 18.6 15.2 L 18.6 15.2 Q 16.8 15.2 16.8 13.4 L 16.8 10.2 Q 16.8 8.4 18.6 8.4 Z" fill="currentColor"/></g></symbol>
  <symbol id="pw-object-place" viewBox="0 0 24 24"><path d="M 4.4 10.5 L 19.6 10.5 L 12 3.7 Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M 7 10.5 L 17 10.5 Q 19.5 10.5 19.5 13 L 19.5 18 Q 19.5 20.5 17 20.5 L 7 20.5 Q 4.5 20.5 4.5 18 L 4.5 13 Q 4.5 10.5 7 10.5 Z M 11.8 15.2 L 12.2 15.2 Q 14 15.2 14 17 L 14 18.7 Q 14 20.5 12.2 20.5 L 11.8 20.5 Q 10 20.5 10 18.7 L 10 17 Q 10 15.2 11.8 15.2 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  <symbol id="pw-object-remove" viewBox="0 0 24 24"><g transform="translate(1.104 1.096) scale(0.912)"><mask id="pw-m-remove-r8"><rect width="24" height="24" fill="${MASK_KEEP}"/><circle cx="17.6" cy="16.6" r="7.2" fill="${MASK_CUT}"/></mask><g mask="url(#pw-m-remove-r8)"><path d="M 3.2 10.6 L 16.8 10.6 L 10 4 Z" fill="currentColor" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/><path d="M 6.2 10.2 L 13.8 10.2 Q 16 10.2 16 12.4 L 16 16.6 Q 16 18.8 13.8 18.8 L 6.2 18.8 Q 4 18.8 4 16.6 L 4 12.4 Q 4 10.2 6.2 10.2 Z" fill="currentColor"/></g><path d="M 11.9 16.6 A 5.7 5.7 0 1 1 23.3 16.6 A 5.7 5.7 0 1 1 11.9 16.6 Z M 15.8 15.3 Q 14.5 15.3 14.5 16.6 Q 14.5 17.9 15.8 17.9 L 19.4 17.9 Q 20.7 17.9 20.7 16.6 Q 20.7 15.3 19.4 15.3 Z" fill="currentColor" fill-rule="evenodd"/></g></symbol>
  <symbol id="pw-rotate" viewBox="0 0 24 24"><path d="M 20.27 11.14 A 8.4 8.4 0 1 1 14.32 4.53 L 13.21 8.37 A 4.4 4.4 0 1 0 16.33 11.84 Z" fill="currentColor"/><path d="M 12.22 9.65 L 14.15 2.92 L 18.19 7.72 Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></symbol>
  <symbol id="pw-trim-corner" viewBox="0 0 24 24"><path d="M 4 7 L 11 7 L 18.5 14.5 L 18.5 19.5 L 4 19.5 Z" fill="currentColor" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/><path d="M 13.6 3.2 L 20.8 3.2 L 20.8 10.4 Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></symbol>
  <symbol id="pw-clear" viewBox="0 0 24 24"><path d="M 11.3 2.6 L 12.7 2.6 Q 14.3 2.6 14.3 4.2 L 14.3 4.2 Q 14.3 5.8 12.7 5.8 L 11.3 5.8 Q 9.7 5.8 9.7 4.2 L 9.7 4.2 Q 9.7 2.6 11.3 2.6 Z" fill="currentColor"/><path d="M 5.8 4.8 L 18.2 4.8 Q 19.8 4.8 19.8 6.4 L 19.8 6.4 Q 19.8 8 18.2 8 L 5.8 8 Q 4.2 8 4.2 6.4 L 4.2 6.4 Q 4.2 4.8 5.8 4.8 Z" fill="currentColor"/><path d="M 6.2 9.8 L 17.8 9.8 L 17 19 Q 16.8 21.2 14.6 21.2 L 9.4 21.2 Q 7.2 21.2 7 19 Z M 10.35 12 L 10.35 12 Q 11.3 12 11.3 12.95 L 11.3 17.25 Q 11.3 18.2 10.35 18.2 L 10.35 18.2 Q 9.4 18.2 9.4 17.25 L 9.4 12.95 Q 9.4 12 10.35 12 Z M 13.65 12 L 13.65 12 Q 14.6 12 14.6 12.95 L 14.6 17.25 Q 14.6 18.2 13.65 18.2 L 13.65 18.2 Q 12.7 18.2 12.7 17.25 L 12.7 12.95 Q 12.7 12 13.65 12 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  <symbol id="pw-skill" viewBox="0 0 24 24"><g transform="translate(0.72 0.726) scale(0.94)"><circle cx="12" cy="10.8" r="4.9" fill="currentColor"/><path d="M 12.0 4.2 L 12.0 2.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M 17.05 6.25 L 18.24 5.18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M 6.95 6.25 L 5.76 5.18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M 10.6 16.6 L 13.4 16.6 Q 14.8 16.6 14.8 18 L 14.8 18.3 Q 14.8 19.7 13.4 19.7 L 10.6 19.7 Q 9.2 19.7 9.2 18.3 L 9.2 18 Q 9.2 16.6 10.6 16.6 Z" fill="currentColor"/><path d="M 11.15 20 L 12.85 20 Q 14.1 20 14.1 21.25 L 14.1 21.25 Q 14.1 22.5 12.85 22.5 L 11.15 22.5 Q 9.9 22.5 9.9 21.25 L 9.9 21.25 Q 9.9 20 11.15 20 Z" fill="currentColor"/></g></symbol>
  <symbol id="pw-plan" viewBox="0 0 24 24"><path d="M 7 2.8 L 17 2.8 Q 20.6 2.8 20.6 6.4 L 20.6 17.6 Q 20.6 21.2 17 21.2 L 7 21.2 Q 3.4 21.2 3.4 17.6 L 3.4 6.4 Q 3.4 2.8 7 2.8 Z M 6.35 8.2 A 1.55 1.55 0 1 0 9.45 8.2 A 1.55 1.55 0 1 0 6.35 8.2 Z M 11.9 7.1 L 16.7 7.1 Q 17.8 7.1 17.8 8.2 L 17.8 8.2 Q 17.8 9.3 16.7 9.3 L 11.9 9.3 Q 10.8 9.3 10.8 8.2 L 10.8 8.2 Q 10.8 7.1 11.9 7.1 Z M 6.35 13 A 1.55 1.55 0 1 0 9.45 13 A 1.55 1.55 0 1 0 6.35 13 Z M 11.9 11.9 L 16.7 11.9 Q 17.8 11.9 17.8 13 L 17.8 13 Q 17.8 14.1 16.7 14.1 L 11.9 14.1 Q 10.8 14.1 10.8 13 L 10.8 13 Q 10.8 11.9 11.9 11.9 Z M 6.35 17.8 A 1.55 1.55 0 1 0 9.45 17.8 A 1.55 1.55 0 1 0 6.35 17.8 Z M 11.9 16.7 L 14.5 16.7 Q 15.6 16.7 15.6 17.8 L 15.6 17.8 Q 15.6 18.9 14.5 18.9 L 11.9 18.9 Q 10.8 18.9 10.8 17.8 L 10.8 17.8 Q 10.8 16.7 11.9 16.7 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  <symbol id="pw-subagent" viewBox="0 0 24 24"><path d="M 3.9 7.6 A 4.7 4.7 0 1 1 13.3 7.6 A 4.7 4.7 0 1 1 3.9 7.6 Z" fill="currentColor"/><path d="M 7.5 13 L 9.7 13 Q 13.6 13 13.6 16.9 L 13.6 16.9 Q 13.6 20.8 9.7 20.8 L 7.5 20.8 Q 3.6 20.8 3.6 16.9 L 3.6 16.9 Q 3.6 13 7.5 13 Z" fill="currentColor"/><circle cx="18.1" cy="10.8" r="2.9" fill="currentColor"/><path d="M 17.7 14.9 L 18.5 14.9 Q 21.4 14.9 21.4 17.85 Q 21.4 20.8 18.5 20.8 L 17.7 20.8 Q 14.8 20.8 14.8 17.85 Q 14.8 14.9 17.7 14.9 Z" fill="currentColor"/></symbol>
  <symbol id="pw-snapshot" viewBox="0 0 24 24"><path d="M 10.4 4.2 L 13.6 4.2 Q 15.6 4.2 15.6 6.2 L 15.6 6.6 Q 15.6 8.6 13.6 8.6 L 10.4 8.6 Q 8.4 8.6 8.4 6.6 L 8.4 6.2 Q 8.4 4.2 10.4 4.2 Z" fill="currentColor"/><path d="M 6.6 7.2 L 17.4 7.2 Q 21 7.2 21 10.8 L 21 16.8 Q 21 20.4 17.4 20.4 L 6.6 20.4 Q 3 20.4 3 16.8 L 3 10.8 Q 3 7.2 6.6 7.2 Z M 7.5 13.6 A 4.5 4.5 0 1 0 16.5 13.6 A 4.5 4.5 0 1 0 7.5 13.6 Z M 16.4 10.2 A 1.9 1.9 0 1 0 20.2 10.2 A 1.9 1.9 0 1 0 16.4 10.2 Z" fill="currentColor" fill-rule="evenodd"/><path d="M 9.8 13.6 A 2.2 2.2 0 1 1 14.2 13.6 A 2.2 2.2 0 1 1 9.8 13.6 Z" fill="currentColor"/></symbol>
  <symbol id="pw-history" viewBox="0 0 24 24"><path d="M 2.6 12 A 9.4 9.4 0 1 1 21.4 12 A 9.4 9.4 0 1 1 2.6 12 Z M 5.7 12 A 6.3 6.3 0 1 0 18.3 12 A 6.3 6.3 0 1 0 5.7 12 Z" fill="currentColor" fill-rule="evenodd"/><path d="M 12 8.3 L 12 12.5 L 15.2 14.3" fill="none" stroke="currentColor" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="pw-key" viewBox="0 0 24 24"><g transform="rotate(-38 12 12)"><path d="M 1.6 12 A 5 5 0 1 1 11.6 12 A 5 5 0 1 1 1.6 12 Z M 4.3 12 A 2.3 2.3 0 1 0 8.9 12 A 2.3 2.3 0 1 0 4.3 12 Z" fill="currentColor" fill-rule="evenodd"/><path d="M 11.9 10.6 L 19.7 10.6 Q 21.2 10.6 21.2 12.1 L 21.2 12.1 Q 21.2 13.6 19.7 13.6 L 11.9 13.6 Q 10.4 13.6 10.4 12.1 L 10.4 12.1 Q 10.4 10.6 11.9 10.6 Z" fill="currentColor"/><path d="M 15 12.6 L 15 12.6 Q 16.4 12.6 16.4 14 L 16.4 16 Q 16.4 17.4 15 17.4 L 15 17.4 Q 13.6 17.4 13.6 16 L 13.6 14 Q 13.6 12.6 15 12.6 Z" fill="currentColor"/><path d="M 19.6 12.6 L 19.8 12.6 Q 21.2 12.6 21.2 14 L 21.2 16.8 Q 21.2 18.2 19.8 18.2 L 19.6 18.2 Q 18.2 18.2 18.2 16.8 L 18.2 14 Q 18.2 12.6 19.6 12.6 Z" fill="currentColor"/></g></symbol>
  <symbol id="pw-resume" viewBox="0 0 24 24"><path d="M 7.2 5 L 19.6 12 L 7.2 19 Z" fill="currentColor" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/></symbol>
  <symbol id="pw-retry-clock" viewBox="0 0 24 24"><g transform="translate(0.82 0.767) scale(0.929)"><path d="M 5.6 13.2 A 6.4 6.4 0 1 1 18.4 13.2 A 6.4 6.4 0 1 1 5.6 13.2 Z M 12 9 L 12 9 Q 12.95 9 12.95 9.95 L 12.95 13.25 Q 12.95 14.2 12 14.2 L 12 14.2 Q 11.05 14.2 11.05 13.25 L 11.05 9.95 Q 11.05 9 12 9 Z M 12 12.35 L 14.5 12.35 Q 15.45 12.35 15.45 13.3 L 15.45 13.3 Q 15.45 14.25 14.5 14.25 L 12 14.25 Q 11.05 14.25 11.05 13.3 L 11.05 13.3 Q 11.05 12.35 12 12.35 Z" fill="currentColor" fill-rule="evenodd"/><path d="M 1.17 15.11 A 11 11 0 0 1 17.5 3.67 L 16.3 5.75 A 8.6 8.6 0 0 0 3.53 14.69 Z" fill="currentColor"/><path d="M 19.41 3.01 L 21.07 7.62 L 16 7.7 Z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></g></symbol>
  <symbol id="pw-plug" viewBox="0 0 24 24"><path d="M 9.65 3.2 L 9.65 3.2 Q 11.1 3.2 11.1 4.65 L 11.1 8.15 Q 11.1 9.6 9.65 9.6 L 9.65 9.6 Q 8.2 9.6 8.2 8.15 L 8.2 4.65 Q 8.2 3.2 9.65 3.2 Z" fill="currentColor"/><path d="M 14.35 3.2 L 14.35 3.2 Q 15.8 3.2 15.8 4.65 L 15.8 8.15 Q 15.8 9.6 14.35 9.6 L 14.35 9.6 Q 12.9 9.6 12.9 8.15 L 12.9 4.65 Q 12.9 3.2 14.35 3.2 Z" fill="currentColor"/><path d="M 9.6 9 L 14.4 9 Q 17.6 9 17.6 12.2 L 17.6 13.4 Q 17.6 16.6 14.4 16.6 L 9.6 16.6 Q 6.4 16.6 6.4 13.4 L 6.4 12.2 Q 6.4 9 9.6 9 Z" fill="currentColor"/><path d="M 12 16 L 12 16 Q 13.4 16 13.4 17.4 L 13.4 19.4 Q 13.4 20.8 12 20.8 L 12 20.8 Q 10.6 20.8 10.6 19.4 L 10.6 17.4 Q 10.6 16 12 16 Z" fill="currentColor"/></symbol>
  <symbol id="pw-send" viewBox="0 0 24 24"><g transform="translate(0.804 0.811) scale(0.933)"><path d="M 2.8 11.4 L 21.2 3 L 15.6 21.2 L 11 14.4 Z" fill="currentColor" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/></g></symbol>
  <symbol id="pw-stop" viewBox="0 0 24 24"><path d="M 9.2 4.6 L 14.8 4.6 Q 19.4 4.6 19.4 9.2 L 19.4 14.8 Q 19.4 19.4 14.8 19.4 L 9.2 19.4 Q 4.6 19.4 4.6 14.8 L 4.6 9.2 Q 4.6 4.6 9.2 4.6 Z" fill="currentColor"/></symbol>
  <symbol id="pw-pause" viewBox="0 0 24 24"><path d="M 8.1 4.4 L 8.1 4.4 Q 10.4 4.4 10.4 6.7 L 10.4 17.3 Q 10.4 19.6 8.1 19.6 L 8.1 19.6 Q 5.8 19.6 5.8 17.3 L 5.8 6.7 Q 5.8 4.4 8.1 4.4 Z" fill="currentColor"/><path d="M 15.9 4.4 L 15.9 4.4 Q 18.2 4.4 18.2 6.7 L 18.2 17.3 Q 18.2 19.6 15.9 19.6 L 15.9 19.6 Q 13.6 19.6 13.6 17.3 L 13.6 6.7 Q 13.6 4.4 15.9 4.4 Z" fill="currentColor"/></symbol>
  <symbol id="pw-undo-arrow" viewBox="0 0 24 24"><path d="M 3.59 10.61 A 8.6 8.6 0 1 1 18.78 17.69 L 15.47 15.11 A 4.4 4.4 0 1 0 7.7 11.49 Z" fill="currentColor"/><path d="M 1.76 10.59 L 4.97 17.09 L 9.44 11.95 Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></symbol>
  <symbol id="pw-rewind" viewBox="0 0 24 24"><path d="M 12.4 6.2 L 3.6 12 L 12.4 17.8 Z" fill="currentColor" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/><path d="M 21.2 6.2 L 12.4 12 L 21.2 17.8 Z" fill="currentColor" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/></symbol>
  <symbol id="pw-compress" viewBox="0 0 24 24"><path d="M 7.8 5.2 L 16.2 5.2 L 12 9 Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M 12 2.2 L 12 2.2 Q 13.7 2.2 13.7 3.9 L 13.7 4.1 Q 13.7 5.8 12 5.8 L 12 5.8 Q 10.3 5.8 10.3 4.1 L 10.3 3.9 Q 10.3 2.2 12 2.2 Z" fill="currentColor"/><path d="M 7.8 18.8 L 16.2 18.8 L 12 15 Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M 12 18.2 L 12 18.2 Q 13.7 18.2 13.7 19.9 L 13.7 20.1 Q 13.7 21.8 12 21.8 L 12 21.8 Q 10.3 21.8 10.3 20.1 L 10.3 19.9 Q 10.3 18.2 12 18.2 Z" fill="currentColor"/><path d="M 5.5 10.9 L 18.5 10.9 Q 19.6 10.9 19.6 12 L 19.6 12 Q 19.6 13.1 18.5 13.1 L 5.5 13.1 Q 4.4 13.1 4.4 12 L 4.4 12 Q 4.4 10.9 5.5 10.9 Z" fill="currentColor"/></symbol>
  <symbol id="pw-dock-left" viewBox="0 0 24 24"><path d="M 6 4 L 18 4 Q 21 4 21 7 L 21 17 Q 21 20 18 20 L 6 20 Q 3 20 3 17 L 3 7 Q 3 4 6 4 Z M 11 6.4 L 11 17.6 L 17.7 17.6 Q 18.6 17.6 18.6 16.7 L 18.6 7.3 Q 18.6 6.4 17.7 6.4 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  {/* The same drawing with the solid half at the other end: one glyph per side, so a control can show
      either the end the dock is at or the end a press would put it at. */}
  <symbol id="pw-dock-right" viewBox="0 0 24 24"><path d="M 6 4 L 18 4 Q 21 4 21 7 L 21 17 Q 21 20 18 20 L 6 20 Q 3 20 3 17 L 3 7 Q 3 4 6 4 Z M 13 6.4 L 13 17.6 L 6.3 17.6 Q 5.4 17.6 5.4 16.7 L 5.4 7.3 Q 5.4 6.4 6.3 6.4 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  <symbol id="pw-reply-bubble" viewBox="0 0 24 24"><mask id="pw-m-reply-r8"><rect width="24" height="24" fill="${MASK_KEEP}"/><path d="M 6.6 9.7 L 11.4 6.1 L 11.4 13.3 Z" fill="${MASK_CUT}" stroke="${MASK_CUT}" stroke-width="1.4" stroke-linejoin="round"/><path d="M 10.8 9.7 C 14.8 9.7 16.7 11 16.7 14.1" fill="none" stroke="${MASK_CUT}" stroke-width="3.1" stroke-linecap="round"/></mask><g mask="url(#pw-m-reply-r8)"><path d="M 8 3.2 L 16 3.2 Q 21 3.2 21 8.2 L 21 12.2 Q 21 17.2 16 17.2 L 8 17.2 Q 3 17.2 3 12.2 L 3 8.2 Q 3 3.2 8 3.2 Z" fill="currentColor"/><path d="M 7 16.8 L 7 21.6 L 12.8 16.8 Z" fill="currentColor"/></g></symbol>
  <symbol id="pw-note" viewBox="0 0 24 24"><path d="M 6 3.4 L 14.4 3.4 L 20.6 9.6 L 20.6 18 Q 20.6 20.6 18 20.6 L 6 20.6 Q 3.4 20.6 3.4 18 Q 3.4 20.6 3.4 18 L 3.4 6 Q 3.4 3.4 6 3.4 Z M 14.4 3.4 L 14.4 8.5 Q 14.4 9.6 15.5 9.6 L 20.6 9.6 Z M 8.5 12.2 L 13.9 12.2 Q 15 12.2 15 13.3 L 15 13.3 Q 15 14.4 13.9 14.4 L 8.5 14.4 Q 7.4 14.4 7.4 13.3 L 7.4 13.3 Q 7.4 12.2 8.5 12.2 Z M 8.5 15.9 L 11.9 15.9 Q 13 15.9 13 17 L 13 17 Q 13 18.1 11.9 18.1 L 8.5 18.1 Q 7.4 18.1 7.4 17 L 7.4 17 Q 7.4 15.9 8.5 15.9 Z" fill="currentColor" fill-rule="evenodd"/></symbol>
  <symbol id="pw-badge-spark" viewBox="0 0 24 24"><path d="M 11 3.6 L 12.98 10.42 L 19.8 12.4 L 12.98 14.38 L 11 21.2 L 9.02 14.38 L 2.2 12.4 L 9.02 10.42 Z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M 19.2 1.5 L 20.05 3.95 L 22.5 4.8 L 20.05 5.65 L 19.2 8.1 L 18.35 5.65 L 15.9 4.8 L 18.35 3.95 Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></symbol>`;

/** The marks the sprite itself draws, in source order. */
export type SpriteId =
  | 'pw-terrain-raise'
  | 'pw-object-place'
  | 'pw-object-remove'
  | 'pw-rotate'
  | 'pw-trim-corner'
  | 'pw-clear'
  | 'pw-skill'
  | 'pw-plan'
  | 'pw-subagent'
  | 'pw-snapshot'
  | 'pw-history'
  | 'pw-key'
  | 'pw-resume'
  | 'pw-retry-clock'
  | 'pw-plug'
  | 'pw-send'
  | 'pw-stop'
  | 'pw-pause'
  | 'pw-undo-arrow'
  | 'pw-rewind'
  | 'pw-compress'
  | 'pw-dock-left'
  | 'pw-dock-right'
  | 'pw-reply-bubble'
  | 'pw-note'
  | 'pw-badge-spark';

/** The markup inside one of the sprite's symbols, its mask ids moved under `maskHead`, for a set that
 *  draws the same picture in the same document with its parts named. */
export function symbolMarkup(id: SpriteId, maskHead: string): string {
  const inner = new RegExp(`<symbol id="${id}"[^>]*>(.*?)</symbol>`).exec(SYMBOLS)![1]!;
  return inner.split('pw-m-').join(maskHead);
}

/** Mounts the hidden sprite sheet; document-level `<use>` elements can still resolve its symbols. */
export function IconSprite() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'none' }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: SYMBOLS }}
    />
  );
}

/** The panel's names for marks the interface's one set draws. */
const SET_MARKS = {
  'pw-check': CheckIcon,
  'pw-cross': CloseIcon,
  'pw-link-out': ExternalLinkIcon,
  'pw-settings': GearIcon,
} satisfies Record<string, ComponentType<{ size?: number }>>;

type SetMarkId = keyof typeof SET_MARKS;
export type IconId = SpriteId | SetMarkId;

const isSetMark = (id: IconId): id is SetMarkId => id in SET_MARKS;

/** One glyph: a set mark drawn by `primitives/marks/line-glyphs.tsx`, else the mounted sprite's symbol by id.
 *  Colour comes from the caller's `color`, never a prop here. */
export function Icon({ id, size = 15 }: { id: IconId; size?: number }) {
  if (isSetMark(id)) {
    const Mark = SET_MARKS[id];
    return <Mark size={size} />;
  }
  return (
    <svg className="i" width={size} height={size} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}
