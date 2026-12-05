// A failed load of the entry reaches the boot guard (public/boot-guard.js).
void import('./main').catch(() => {
  window.dispatchEvent(new Event('petit:boot-failed'));
});
