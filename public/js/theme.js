// Runs before the page paints so dark mode doesn't flash.
(function () {
  try {
    var t = localStorage.getItem('sm_theme');
    t = t ? JSON.parse(t) : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
  } catch (e) {
    /* ignore */
  }
})();
