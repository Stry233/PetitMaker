import { useRef, useState } from 'react';
import { cursors } from '../../design/styles';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { CELL_RADIUS, nest, recede } from '../panel-skin';
import { pictureFrame, SeenPicture } from '../site/PictureFrame';
import { PictureView } from './PictureView';

/** The picture's width at rest, in px, and the side of one that stands among several in a row. */
const SAW_W = 148;
const SAW_SMALL = 56;
/** The corner of the picture's frame, in px. */
const SAW_RADIUS = nest(CELL_RADIUS, 4);

/** A picture the model was shown, alone under the caption `words`: the map as it stood when the model
 *  looked at it, or a picture the user gave with an order. A press shows it large over the window, as a
 *  picture in the field is shown. `small` is one of several in a row, a square cut of it. */
export function Saw({ src, words, testId, taken = false, small = false }: { src: string; words: string; testId: string; taken?: boolean; small?: boolean }) {
  const [shown, setShown] = useState(false);
  const face = useRef<HTMLButtonElement>(null);
  const rest = small ? SAW_SMALL : SAW_W;
  return (
    <>
      <ActionButton
        ref={face} interaction="row" data-testid={testId} aria-label={words} onClick={() => setShown(true)}
        style={{ position: 'relative', display: 'block', flex: 'none', width: rest, border: 'none', padding: 0, background: 'none', cursor: cursors.clickable, opacity: taken ? recede.apart : 1 }}
      >
        {small ? (
          <span style={{ ...pictureFrame, height: rest, borderRadius: SAW_RADIUS }}>
            <img alt="" draggable={false} src={src} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
          </span>
        ) : <SeenPicture src={src} words={words} />}
      </ActionButton>
      <PictureView shown={shown ? { src, label: words, from: () => face.current, radius: SAW_RADIUS } : null} onClose={() => setShown(false)} />
    </>
  );
}
