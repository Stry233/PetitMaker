/** A word's ink carried between arrangements: its colour, its stroke and the plate it stands on. */
import { lerpBox, under, type Travel } from './geometry';

/** A word's ink: its colour and its stroke's colour, width and paint order, as computed. */
export interface Ink { color: string; stroke: string; width: string; order: string }

export const inkOf = (style: CSSStyleDeclaration): Ink => ({
  color: style.color, stroke: style.getPropertyValue('-webkit-text-stroke-color'),
  width: style.getPropertyValue('-webkit-text-stroke-width'), order: style.getPropertyValue('paint-order'),
});

/** How many steps the plate's outline over a travelling word is sampled in: the two boxes travel on
 *  one curve, and the plate's share of the word is a ratio of their lerps. */
const INK_STEPS = 12;

/** A copy of the word `bare` laid over `el`, the copy it travels by, at its box, drawn in `style`. */
function inkLayer(el: HTMLElement, bare: HTMLElement, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const layer = bare.cloneNode(true) as HTMLElement;
  layer.removeAttribute('style');
  Object.assign(layer.style, { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%', margin: '0px', ...style });
  const worn = getComputedStyle(el);
  for (const prop of ['overflow', 'text-overflow', 'white-space', 'display']) layer.style.setProperty(prop, worn.getPropertyValue(prop));
  el.appendChild(layer);
  return layer;
}

/**
 * Inks the copy `el` a word travels by from `was` to `now` (`MORPH_INK_ATTR`): a stroke only one
 * arrangement wears is drawn by a copy of the word under its fill, fading out or in over the travel
 * (Chromium animates no `-webkit-text-stroke-color` keyframe), and its colour runs between the two.
 * Travelling on `plate`, its colour is that of the arrangement where it stands more off the plate, and
 * a copy over it in the other arrangement's colour shows only inside the plate's box on each frame.
 */
export function inkTravel(
  el: HTMLElement, { was, now }: { was: Ink; now: Ink }, { word, plate }: { word: Travel; plate: Travel | null }, timing: { duration: number; easing: string },
): Animation[] {
  const bare = el.cloneNode(true) as HTMLElement;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  const anims: Animation[] = [];
  const stroked = (ink: Ink) => parseFloat(ink.width) > 0;
  if (stroked(was) !== stroked(now)) {
    const ink = stroked(was) ? was : now;
    el.style.setProperty('-webkit-text-stroke-width', '0px');
    // Its own stacking context keeps the stroke's copy over the copy's ground and under its letters.
    el.style.isolation = 'isolate';
    const edge = inkLayer(el, bare, { color: 'transparent', zIndex: '-1' });
    edge.style.setProperty('-webkit-text-stroke', `${ink.width} ${ink.stroke}`);
    edge.style.setProperty('paint-order', ink.order);
    const shown: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
    anims.push(edge.animate(stroked(was) ? shown : [...shown].reverse(), { ...timing, fill: 'forwards' }));
  }
  const onPlate = plate ? [under(word.from, plate.from), under(word.to, plate.to)] as const : null;
  if (!plate || !onPlate || Math.max(...onPlate) < 0.01) {
    anims.push(el.animate([{ color: was.color }, { color: now.color }], timing));
    return anims;
  }
  // The arrangement standing it on the plate gives the ink inside, the other the ink everywhere else.
  const [off, on] = onPlate[0] > onPlate[1] ? [now, was] : [was, now];
  el.style.color = off.color;
  const inside = inkLayer(el, bare, { color: on.color });
  inside.style.setProperty('-webkit-text-stroke-width', '0px');
  const frames: Keyframe[] = [];
  for (let i = 0; i <= INK_STEPS; i++) {
    const p = i / INK_STEPS;
    const w = lerpBox(word, p), b = lerpBox(plate, p);
    const x = (v: number) => `${(((v - w.left) / w.width) * 100).toFixed(3)}%`;
    const y = (v: number) => `${(((v - w.top) / w.height) * 100).toFixed(3)}%`;
    const [l, r, t, d] = [x(b.left), x(b.left + b.width), y(b.top), y(b.top + b.height)];
    frames.push({ offset: p, clipPath: `polygon(${l} ${t}, ${r} ${t}, ${r} ${d}, ${l} ${d})` });
  }
  anims.push(inside.animate(frames, { ...timing, fill: 'forwards' }));
  return anims;
}
