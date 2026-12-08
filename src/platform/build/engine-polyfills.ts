/**
 * What a web host's oldest engine (`web-hosts.ts:WebHost.engine`, Chrome 89) lacks of the platform the
 * app relies on, supplied before anything else runs: the host build imports this first in the page entry
 * and in every worker (`scripts/web-host-build.mts:enginePolyfills`); the site's build never loads it.
 * Each part is feature-detected, so a newer engine keeps its own.
 */

// `AbortSignal.reason` (Chrome 98): a run stopped for a cause records that cause on its signal.
if (typeof AbortController !== 'undefined' && !('reason' in AbortSignal.prototype)) {
  const abort = AbortController.prototype.abort;
  Object.defineProperty(AbortSignal.prototype, 'reason', { configurable: true, get: () => undefined });
  AbortController.prototype.abort = function abortWithReason(this: AbortController, reason?: unknown) {
    if (!this.signal.aborted) {
      const cause = reason === undefined ? new DOMException('signal is aborted without reason', 'AbortError') : reason;
      Object.defineProperty(this.signal, 'reason', { configurable: true, value: cause });
    }
    abort.call(this);
  };
}

// The `inert` attribute (Chrome 102): an inert subtree takes no pointer and gives up any focus it gets,
// and the property reflects the attribute; assistive technology still reads the subtree.
if (typeof document !== 'undefined' && !('inert' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'inert', {
    configurable: true,
    enumerable: true,
    get(this: HTMLElement) { return this.hasAttribute('inert'); },
    set(this: HTMLElement, value: unknown) { this.toggleAttribute('inert', !!value); },
  });
  const style = document.createElement('style');
  style.textContent = '[inert],[inert] *{pointer-events:none!important;user-select:none!important}';
  document.head.appendChild(style);
  document.addEventListener('focusin', (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('[inert]')) target.blur();
  }, true);
}

export {};
