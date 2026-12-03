/* Runs in <head>, before the page is painted, so the saved (or system) theme
   is applied immediately and the page never flashes light before turning dark.
   The toggle button itself is wired in app.js. */
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem('theme');
  } catch (e) {
    // storage blocked: fall back to the system setting
  }
  if (theme !== 'dark' && theme !== 'light') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
