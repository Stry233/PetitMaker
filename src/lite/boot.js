/* Words the boot ground in the editor's language, then fetches the script files it names, the app's own last,
   and moves its bar and stands its map's tiles by the bytes arrived. A file that never arrives stops the
   load: the bar gives its place to the reason and to one action, which asks again for what is missing. */
(function () {
  var ground = document.getElementById('petit-boot');
  if (!ground) return;
  /* The app fits the body to the container's safe box as it starts, and a fixed child of the body moves
     with it; beside the body the ground keeps the whole screen until it leaves. */
  document.documentElement.appendChild(ground);
  var files = (ground.getAttribute('data-boot-files') || '').split(' ').map(function (item) {
    var at = item.lastIndexOf(':');
    return { name: item.slice(0, at), bytes: Number(item.slice(at + 1)) };
  });
  var setup = JSON.parse(ground.getAttribute('data-boot-setup') || 'null') || { labels: [] };
  var stored = function (key) { try { return localStorage.getItem(key); } catch (error) { return null; } };
  /* The editor's own answers: a stored language the package carries, else the browser's by prefix, else
     English; motion reduced where the preference says so, or leaves it to a device that asks for it. */
  var labelOf = function (fits) {
    for (var i = 0; i < setup.labels.length; i++) if (fits(setup.labels[i].locale)) return setup.labels[i];
    return null;
  };
  var language = stored(setup.localeKey);
  var browser = (navigator.language || '').toLowerCase();
  var label = labelOf(function (locale) { return locale === language; })
    || labelOf(function (locale) { return browser.indexOf(locale) === 0; })
    || labelOf(function (locale) { return locale === 'en'; });
  var words = ground.querySelector('[data-boot-label]');
  var pill = ground.querySelector('[data-boot-pill]');
  var failure = ground.querySelector('[data-boot-failure]');
  var reason = ground.querySelector('[data-boot-reason]');
  var retry = ground.querySelector('[data-boot-retry]');
  if (label && words) { words.textContent = label.text; ground.lang = label.tag; }
  if (label && reason && retry) { reason.textContent = label.failed; retry.textContent = label.retry; }
  var motion = stored(setup.motionKey);
  if (motion === 'reduced' || (motion !== 'full' && window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) ground.setAttribute('data-boot-still', '');
  var column = ground.querySelector('[data-boot-column]');
  /* The window height the column asks for: the setup's, and twice what the failure's words hang below the
     column, which stands in the middle of the window. */
  var room = setup.room;
  var fit = function () { if (column && room) column.style.zoom = Math.min(1, window.innerHeight / room); };
  var tall = function () { if (!column) return 0; column.style.zoom = 1; return column.scrollHeight; };
  fit();
  window.addEventListener('resize', fit);
  /* The hand-off calls this as the ground leaves, or the window would keep the listener and the column with it. */
  ground.bootRelease = function () { window.removeEventListener('resize', fit); };
  var tiles = ground.querySelectorAll('[data-boot-tile]');
  var fill = ground.querySelector('[data-boot-fill]');
  var count = ground.querySelector('[data-boot-count]');
  var total = files.reduce(function (sum, file) { return sum + file.bytes; }, 0);
  var arrived = 0;
  var show = function () {
    var share = Math.round(arrived / total * 100) + '%';
    var standing = Math.round(arrived / total * tiles.length);
    for (var i = 0; i < standing; i++) tiles[i].setAttribute('data-boot-tile', 'on');
    if (fill) fill.style.width = share;
    if (count) count.textContent = share;
  };
  /* The app's file until it has arrived, the files yet to ask for, a failed one first among them again,
     how many are in flight, and how many but the app's have yet to arrive. */
  var app = files.pop();
  var waiting = files;
  var flying = 0;
  var left = files.length;
  var stopped = false;
  var stop = function () {
    if (stopped) return;
    stopped = true;
    if (!pill || !failure) return;
    /* The fit is taken with the column at its own size, and puts the zoom back. */
    var before = tall();
    pill.hidden = true;
    failure.hidden = false;
    room = setup.room + 2 * Math.max(0, tall() - before);
    fit();
  };
  /* A file that fails is asked for twice more, and one that fails again stops the load. While it is stopped
     no file is asked for, one in flight that fails waits with the others, and one that arrives counts
     without moving the bar. */
  var load = function (file, tries) {
    var script = document.createElement('script');
    script.src = './' + file.name;
    script.onload = function () {
      flying--;
      if (file === app) app = null; else left--;
      arrived += file.bytes;
      if (!stopped) show();
      more();
    };
    script.onerror = function () {
      document.head.removeChild(script);
      if (tries < 2 && !stopped) { load(file, tries + 1); return; }
      flying--;
      waiting.unshift(file);
      stop();
    };
    document.head.appendChild(script);
  };
  /* The app reads what the other files hold as it starts, so it runs once they all have. A few load at
     once: one at a time costs a round trip each, and all at once would move the bar in a single step. */
  var more = function () {
    if (stopped) return;
    if (!left && app && !flying && !waiting.length) waiting.push(app);
    while (flying < 3 && waiting.length) { flying++; load(waiting.shift(), 0); }
  };
  if (retry && pill && failure) retry.onclick = function () {
    if (!stopped) return;
    stopped = false;
    failure.hidden = true;
    pill.hidden = false;
    room = setup.room;
    fit();
    show();
    more();
  };
  more();
})();
