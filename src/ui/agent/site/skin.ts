/* The site's own dress over the panel's skin and text roles: captions and tags on a picture or on the map. */
import type { CSSProperties } from 'react';
import { radii } from '../../design/styles';
import { INK, PLATE } from '../../design/tokens';
import { text } from '../parts/text';

/** A caption or a tag standing on a picture or on the map: a pill of the window's plate. */
export const tagPlate: CSSProperties = { ...text.note, color: INK, background: PLATE, borderRadius: radii.pill, whiteSpace: 'nowrap' };

/** A caption's least height, its side padding and its distance from the picture's edges, in px. */
export const CAPTION = { height: 28, pad: 12, inset: 8 } as const;

/** A caption on a picture: one line where it fits, and wrapped inside the picture where it does not,
 *  its corners staying a line's half height. */
export const captionPlate: CSSProperties = {
  ...tagPlate, whiteSpace: 'normal', textAlign: 'start', boxSizing: 'border-box',
  minHeight: CAPTION.height, padding: `5px ${CAPTION.pad}px`, borderRadius: CAPTION.height / 2,
  display: 'flex', alignItems: 'center', pointerEvents: 'none',
};
