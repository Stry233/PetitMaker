/* Xiaohongshu's album write, outside the minified app so that it stands in the body of the tap's own
   listener as the container's upload check reads it (JS-MEDIA-001). `host-bridge-xhs.ts` calls it with the
   button the player taps; the returned function calls the save off before the tap. */
(function () {
  window.petitAlbumTap = function (button, filePath, done, fail) {
    var live = true;
    button.addEventListener('click', function () {
      if (!live) return;
      live = false;
      if (!window.xhs || !window.xhs.miniTool || typeof window.xhs.miniTool.saveImageToPhotosAlbum !== 'function') {
        fail(new Error('XHS image API unavailable'));
        return;
      }
      try {
        window.xhs.miniTool.saveImageToPhotosAlbum({ filePath: filePath }).then(function () { done(); }, fail);
      } catch (error) {
        fail(error);
      }
    });
    return function () { live = false; };
  };
})();
