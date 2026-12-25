/** The size of a stored picture, read from its data URL: what tells a picture kept at the size
 *  pictures are drawn at now from one an earlier build kept smaller. */
import { describe, expect, it } from 'vitest';
import { jpegOfSize } from '../../../_support/jpeg';
import { jpegLongSide } from '../../../../io/storage/maps/picture-size';

describe('the long side of a stored JPEG', () => {
  it('is the larger of the frame\'s width and height', () => {
    expect(jpegLongSide(jpegOfSize(1024, 848))).toBe(1024);
    expect(jpegLongSide(jpegOfSize(338, 280))).toBe(338);
    expect(jpegLongSide(jpegOfSize(280, 408))).toBe(408);
  });

  it('is unknown for a picture of another kind and for text that holds no frame', () => {
    expect(jpegLongSide('data:image/png;base64,iVBORw0KGgo=')).toBeNull();
    expect(jpegLongSide('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(jpegLongSide('data:image/jpeg;base64,not base64 at all')).toBeNull();
    expect(jpegLongSide('data:image/jpeg,plain')).toBeNull();
    expect(jpegLongSide('')).toBeNull();
  });
});
