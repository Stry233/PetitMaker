// The text check's door alone, for callers whose bundle must not reach the map check's worker (an edition
// without workers aliases `text/run/reviewer.ts` for one that runs here); `index.ts` is the door to every check.
export {
  type ReviewProgress, type ReviewResult, type TextPart,
} from './text/policy';
export { REVIEW_TIME_LIMIT_MS, ReviewTooLong, ReviewWorkerLease, reviewText } from './text/run/reviewer';
export { createBackgroundReview } from './text/run/background-review';
