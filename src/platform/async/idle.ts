/** Resolves at the browser's next idle moment, or after `timeoutMs` however busy the page stays; on
 *  a zero timer where there is no idle callback (Safari before 18.4, jsdom). */
export function nextIdle(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: timeoutMs });
    else setTimeout(resolve, 0);
  });
}
