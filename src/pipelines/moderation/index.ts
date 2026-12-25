// The content checks' door: callers outside the pipeline import from here, from `text-check.ts` or from
// `facts.ts`. Each check runs in its own lazily started worker, so nothing here loads a matcher or a model.
export { type TextField, type TextPart } from './text/policy';
export { ReviewTooLong, ReviewWorkerLease, reviewText } from './text/run/reviewer';
export { reviewLongText, reviewWindowRanges } from './text/run/review-windows';
export { refusedSentences } from './text/run/refused-sentences';
export { reviewMap, type MapRaster, type MapReview } from './map/reviewer';
