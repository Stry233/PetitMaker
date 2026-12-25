/** The text check of one surface as a store: when a typed text is checked, what a stopped check
 *  leaves, and that an approval belongs to the exact text it was given for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ reviewText: vi.fn(), atCommit: false }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (load) => ({
  ...await load<typeof import('../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: mocks.reviewText,
}));
vi.mock('../../../editor/review/edition-review', async (load) => ({
  ...await load<typeof import('../../../editor/review/edition-review')>(),
  get textReviewAtCommit() { return mocks.atCommit; },
}));

import { createReviewedTextSession, createTextReviewSession } from '../../../editor/review/text-session';
import { TextReviewer, type ReviewResult, type TextPart } from '../../../editor/review/text-review';
import { ReviewTooLong } from '../../../pipelines/moderation';
import { REVIEW_TIME_LIMIT_MS } from '../../../pipelines/moderation/text-check';

const title = (text: string): TextPart[] => [{ field: 'title', text }];
const held = (text: string, more: { open?: boolean; composing?: boolean; committed?: boolean } = {}) => (
  { open: true, parts: title(text), composing: false, ...more }
);
/** Lets the review answer by hand: each call waits in `answers` for its verdict. */
function answeredByHand() {
  const answers: { signal: AbortSignal; say: (result: ReviewResult) => void; fail: (error: Error) => void }[] = [];
  mocks.reviewText.mockImplementation((_parts: TextPart[], signal: AbortSignal) => new Promise<ReviewResult>((say, fail) => {
    answers.push({ signal, say, fail });
  }));
  return answers;
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  mocks.atCommit = false;
  mocks.reviewText.mockReset().mockResolvedValue({ allowed: true });
});
afterEach(() => { vi.useRealTimers(); });

describe('a text review session', () => {
  it('checks a typed text once it has stood still, and never a composition', async () => {
    const session = createTextReviewSession();
    session.watch(held('Gar'));
    await vi.advanceTimersByTimeAsync(300);
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.reviewText, 'the wait starts again with each change').not.toHaveBeenCalled();
    expect(session.snapshot()).toMatchObject({ allowed: false, pending: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.reviewText).toHaveBeenCalledOnce();
    expect(mocks.reviewText.mock.calls[0]![0]).toEqual(title('Garden'));
    expect(session.snapshot()).toMatchObject({ allowed: true, ready: true, pending: false, issue: null });

    session.watch(held('山下', { composing: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.reviewText, 'a still candidate').toHaveBeenCalledOnce();
    expect(session.snapshot().allowed).toBe(false);
    session.watch(held('山下'));
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.reviewText).toHaveBeenCalledTimes(2);
    expect(session.snapshot().allowed).toBe(true);
  });

  it('[UI-17] shares the run on its way with an export, and its result afterwards', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    const exporting = session.check(title('Garden'));
    expect(mocks.reviewText).toHaveBeenCalledOnce();
    answers[0]!.say({ allowed: true });
    await expect(exporting).resolves.toEqual({ allowed: true });
    expect(session.snapshot().allowed).toBe(true);
    await expect(session.check(title('Garden'))).resolves.toEqual({ allowed: true });
    expect(mocks.reviewText).toHaveBeenCalledOnce();
  });

  it('starts an export\'s check at once, in place of the wait', async () => {
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await expect(session.check(title('Garden'))).resolves.toEqual({ allowed: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.reviewText).toHaveBeenCalledOnce();
  });

  it('[UI-17] never lets a late answer approve a newer text', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    session.watch(held('River'));
    expect(answers[0]!.signal.aborted).toBe(true);
    expect(session.snapshot().allowed, 'revoked with the edit').toBe(false);
    answers[0]!.say({ allowed: true });
    await settle();
    expect(session.snapshot()).toMatchObject({ allowed: false, pending: true });
    expect(session.snapshot(held('Garden')).allowed, 'nor the text it was stopped for').toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    answers[1]!.say({ allowed: true });
    await settle();
    expect(session.snapshot().allowed).toBe(true);
    expect(session.snapshot(held('Mountain')).allowed, 'a text a reader holds ahead of the store').toBe(false);
  });

  it('[UI-17] keeps a refusal and a check that could not run closed', async () => {
    const refusal: ReviewResult = { allowed: false, reason: 'content', fields: ['title'] };
    mocks.reviewText.mockResolvedValueOnce(refusal).mockRejectedValueOnce(new Error('no worker'));
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    expect(session.snapshot()).toMatchObject({ allowed: false, ready: false, pending: false, issue: refusal });
    session.watch(held('River'));
    await vi.advanceTimersByTimeAsync(400);
    expect(session.snapshot()).toMatchObject({ allowed: false, pending: false, issue: 'unavailable' });
  });

  it('[UI-17] pauses a stopped check, takes no late answer for it, and checks again on retry', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    session.cancel();
    expect(answers[0]!.signal.aborted).toBe(true);
    answers[0]!.say({ allowed: true });
    await settle();
    expect(session.snapshot()).toMatchObject({ allowed: false, paused: true, pending: false });
    session.retry();
    expect(session.snapshot()).toMatchObject({ paused: false, pending: true });
    answers[1]!.say({ allowed: true });
    await settle();
    expect(session.snapshot()).toMatchObject({ allowed: true, paused: false });
  });

  it('checks the watched text after a check of other words took the place of its wait', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch({ open: true, parts: [...title('Garden'), { field: 'footer', text: 'by the sea' }], composing: false });
    const other = session.check(title('Garden'));
    await settle();
    expect(answers).toHaveLength(1);
    answers[0]!.say({ allowed: true });
    await other;
    await vi.advanceTimersByTimeAsync(2000);
    expect(answers).toHaveLength(2);
    expect(session.snapshot().pending).toBe(true);
    answers[1]!.say({ allowed: true });
    await settle();
    expect(session.snapshot()).toMatchObject({ pending: false, allowed: true });
  });

  it('runs a check of other words after the one on its way, where neither changes a field the other holds', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    const window = [...title('a garden'), { field: 'footer' as const, text: 'by me' }];
    session.watch({ open: true, parts: window, composing: false });
    const link = session.check(title('a garden'));
    await settle();
    session.retry();
    const file = session.check(window);
    await settle();
    expect(answers).toHaveLength(1);
    expect(answers[0]!.signal.aborted).toBe(false);
    answers[0]!.say({ allowed: true });
    await expect(link).resolves.toEqual({ allowed: true });
    await settle();
    expect(answers).toHaveLength(2);
    answers[1]!.say({ allowed: true });
    await expect(file).resolves.toEqual({ allowed: true });
    await settle();
    expect(session.snapshot()).toMatchObject({ pending: false, allowed: true });
  });

  it('starts a check of other words once the one on its way has had the check\'s time limit', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession(4);
    void session.check(title('a garden')).catch(() => undefined);
    const file = session.check([...title('a garden'), { field: 'footer', text: 'by me' }]);
    await settle();
    expect(answers).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(REVIEW_TIME_LIMIT_MS - 1);
    expect(answers).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(answers).toHaveLength(2);
    answers[1]!.say({ allowed: true });
    await expect(file).resolves.toEqual({ allowed: true });
  });

  it('times each check ahead from when it began, so a third check never starts while the second runs within its limit', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession(4);
    void session.check(title('a garden')).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(5_000);
    void session.check([...title('a garden'), { field: 'footer', text: 'by me' }]).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(5_000);
    void session.check([...title('a garden'), { field: 'description', text: 'by the sea' }]).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(REVIEW_TIME_LIMIT_MS - 10_000);
    expect(answers).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(REVIEW_TIME_LIMIT_MS - 1);
    expect(answers).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(answers).toHaveLength(3);
    session.release();
  });

  it('lets go of a check waiting behind another as soon as the surface stops its checks', async () => {
    answeredByHand();
    const session = createTextReviewSession(4);
    void session.check(title('a garden')).catch(() => undefined);
    const file = session.check([...title('a garden'), { field: 'footer', text: 'by me' }]).then(() => 'answered', () => 'stopped');
    await settle();
    session.cancel();
    await settle();
    await expect(file).resolves.toBe('stopped');
  });

  it('keeps one result where a surface checks one set of words, so going back to a refused text checks it again', async () => {
    mocks.reviewText.mockImplementation(async (parts: TextPart[]) => (
      parts[0]!.text === 'bad' ? { allowed: false, reason: 'content', fields: ['title'] } : { allowed: true }));
    const session = createTextReviewSession();
    for (const text of ['bad', 'good', 'bad']) await session.check(title(text));
    expect(mocks.reviewText).toHaveBeenCalledTimes(3);
    const several = createTextReviewSession(4);
    for (const text of ['bad', 'good', 'bad']) await several.check(title(text));
    expect(mocks.reviewText).toHaveBeenCalledTimes(5);
  });

  it('stops a check on its way for a newer check of the same field', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    const older = session.check(title('a garden'));
    await settle();
    void session.check(title('a garden by the sea'));
    await settle();
    expect(answers[0]!.signal.aborted).toBe(true);
    expect(answers).toHaveLength(2);
    void older;
  });

  it('pauses a text whose wait was stopped before its check began', async () => {
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    session.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.reviewText).not.toHaveBeenCalled();
    expect(session.snapshot()).toMatchObject({ allowed: false, paused: true, pending: false });
  });

  it('allows a surface with no text at once and forgets approvals when it closes', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    session.watch({ open: true, parts: [], composing: false });
    expect(answers[0]!.signal.aborted).toBe(true);
    expect(session.snapshot().allowed).toBe(true);

    mocks.reviewText.mockReset().mockResolvedValue({ allowed: true });
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    expect(session.snapshot().allowed).toBe(true);
    session.watch(held('Garden', { open: false }));
    expect(session.snapshot().allowed).toBe(false);
    session.watch(held('Garden'));
    expect(session.snapshot()).toMatchObject({ allowed: false, pending: true });
  });

  it('stops for good when its surface goes away', async () => {
    const answers = answeredByHand();
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(400);
    session.watch(held('River'));
    session.release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(answers).toHaveLength(1);
    expect(answers[0]!.signal.aborted).toBe(true);
  });

  it('leaves a typed text unchecked until its commit where the edition checks text once committed', async () => {
    mocks.atCommit = true;
    const session = createTextReviewSession();
    session.watch(held('Garden'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.reviewText).not.toHaveBeenCalled();
    expect(session.snapshot()).toMatchObject({ allowed: false, ready: true, pending: false });
    await session.check(title('Garden'));
    expect(session.snapshot()).toMatchObject({ allowed: true, ready: true });

    session.watch(held('River', { committed: true }));
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.reviewText, 'a committed text is checked as it stands').toHaveBeenCalledTimes(2);
  });
});

describe('a reviewed text session', () => {
  const field = (text: string, known = '') => ({ open: true, text, known, field: 'planet' as const, composing: false });

  it('needs no check for the text the thing already carries, and none for an empty one to refuse it', async () => {
    const session = createReviewedTextSession();
    session.watch(field(' Bay ', 'Bay'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.reviewText).not.toHaveBeenCalled();
    expect(session.snapshot()).toMatchObject({ approved: true, approvedText: null });
    session.watch(field('  ', 'Bay'));
    expect(session.snapshot().approved).toBe(false);
  });

  it('approves the exact trimmed text once checked and commits it at once', async () => {
    const session = createReviewedTextSession();
    session.watch(field('Cove '));
    expect(session.snapshot()).toMatchObject({ approved: false, approvedText: null });
    await vi.advanceTimersByTimeAsync(400);
    expect(session.snapshot()).toMatchObject({ approved: true, approvedText: 'Cove' });
    const then = vi.fn();
    session.commit(then);
    expect(then).toHaveBeenCalledOnce();
    expect(session.snapshot(field('Coves')), 'a text a reader holds ahead of the store').toMatchObject({ approved: false, approvedText: null });
  });

  it('commits nothing while the text is unchecked or refused', async () => {
    mocks.reviewText.mockResolvedValue({ allowed: false, reason: 'content', fields: ['planet'] });
    const session = createReviewedTextSession();
    const then = vi.fn();
    session.watch(field('Cove'));
    session.commit(then);
    await vi.advanceTimersByTimeAsync(400);
    session.commit(then);
    expect(then).not.toHaveBeenCalled();
    expect(session.snapshot().approved).toBe(false);
  });

  it('runs the check as the text is committed where the edition checks text once committed', async () => {
    mocks.atCommit = true;
    const answers = answeredByHand();
    const session = createReviewedTextSession();
    const then = vi.fn();
    session.watch(field('Cove'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(session.snapshot().approved, 'waiting for its commit').toBe(true);
    session.commit(then);
    expect(then).not.toHaveBeenCalled();
    answers[0]!.say({ allowed: true });
    await settle();
    expect(then).toHaveBeenCalledOnce();

    session.watch(field('Reef'));
    session.commit(then);
    answers[1]!.say({ allowed: false, reason: 'content', fields: ['planet'] });
    await settle();
    expect(then, 'a refused text').toHaveBeenCalledOnce();
    expect(session.snapshot().approved).toBe(false);
  });
});

describe('the text reviewer', () => {
  it('reports text past the budget as too long', async () => {
    mocks.reviewText.mockRejectedValue(new ReviewTooLong());
    const heard = { progress: vi.fn(), settled: vi.fn(), failed: vi.fn() };
    await expect(new TextReviewer().check(title('Bay'), heard)).rejects.toBeInstanceOf(ReviewTooLong);
    expect(heard.failed).toHaveBeenCalledWith('too-long');
  });
});
