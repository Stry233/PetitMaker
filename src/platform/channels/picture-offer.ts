/**
 * A picture file the page was handed that holds no map, offered to the surface that takes plain
 * pictures: the assistant's field, while it can take one with an order. One taker stands at a time,
 * and with none the offer is declined, so the file's own surface says what it found.
 */
type PictureTaker = (file: File) => void;

let taker: PictureTaker | null = null;

/** Hands `file` to the standing taker; false with none. */
export function offerPicture(file: File): boolean {
  if (!taker) return false;
  taker(file);
  return true;
}

/** Registers the taker for as long as it can take a picture; returns its unregister. */
export function setPictureTaker(next: PictureTaker): () => void {
  taker = next;
  return () => { if (taker === next) taker = null; };
}
