/*
 * Holds Chromium's install offer from the page's first moment. The browser fires beforeinstallprompt
 * once, as soon as the page qualifies, which on a first visit comes before the app's module script
 * has run; the app takes the held offer when it starts listening (src/platform/device/install/app-install.ts).
 * An ES5 classic script, so it runs before the module and stays a file the page's script-src allows.
 */
(function () {
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    window.petitInstallOffer = event;
  });
  window.addEventListener('appinstalled', function () {
    window.petitInstallOffer = null;
  });
})();
