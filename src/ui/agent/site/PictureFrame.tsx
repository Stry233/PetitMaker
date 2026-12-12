/*
 * The frame a picture as wide as the window stands in, and the two ways a picture fills it: a
 * picture of the map laid by its cells, and an image shown whole as the model was shown it.
 */
import type { CSSProperties } from 'react';
import type { CellFrame } from '../../../view/map2d/capture/thumbnail';
import { roleFont } from '../../design/text-weight';
import { INSET } from '../../design/tokens';
import { CELL_RADIUS, nest } from '../panel-skin';
import { placedIn, type CellPicture } from './site';
import { captionPlate } from './skin';

/** The frame's own drawing, for a caller whose root is a control. */
export const pictureFrame: CSSProperties = {
  position: 'relative', display: 'block', width: '100%', boxSizing: 'border-box', flex: 'none',
  borderRadius: CELL_RADIUS, overflow: 'hidden', background: INSET,
};

/** `picture` laid so that `frame`'s cells fill the box it stands in; what it shows past them is cut by that box. */
export function CellImage({ picture, frame, style }: { picture: CellPicture; frame: CellFrame; style?: CSSProperties }) {
  return <img alt="" draggable={false} src={picture.src} style={{ position: 'absolute', maxWidth: 'none', ...placedIn(picture.cells, frame), ...style }} />;
}

/** The caption on a picture the model was shown: its least height, its side padding and its distance from the picture's edges, in px. */
const SEEN = { height: 22, pad: 9, inset: 6 } as const;

/** The picture a look step carries, whole and at its own shape, under a caption that says what it is: `words`. */
export function SeenPicture({ src, words }: { src: string; words: string }) {
  return (
    <span style={{ ...pictureFrame, borderRadius: nest(CELL_RADIUS, 4) }}>
      <img data-testid="seen-picture" alt="" draggable={false} src={src} style={{ display: 'block', width: '100%', height: 'auto' }} />
      <span
        style={{
          ...captionPlate, ...roleFont('small'), position: 'absolute', left: SEEN.inset, bottom: SEEN.inset, maxWidth: `calc(100% - ${2 * SEEN.inset}px)`,
          minHeight: SEEN.height, padding: `2px ${SEEN.pad}px`, borderRadius: SEEN.height / 2,
        }}
      >
        {words}
      </span>
    </span>
  );
}
