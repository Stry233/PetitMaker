// What the build hands nsfwjs for `buffer` (`vite.config.ts:imageCheckTf`): it decodes base64 weights
// with it only for a model passed as an object, and the image check loads its model by URL.
/** @public Reached from nsfwjs through `vite.config.ts:imageCheckTf`. */
export const Buffer = {
  from(): never {
    throw new Error('The image check decodes no inline weights');
  },
};
