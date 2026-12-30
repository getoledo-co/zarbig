// Every top-level page opens inside shell.html. shell.html keeps the audio
// element alive while the content page (this page) navigates inside the iframe.
(() => {
  if (window.self !== window.top) return; // already running inside the shell

  const path = window.location.pathname;
  if (path.endsWith('/shell.html')) return;

  const pagesIndex = path.indexOf('/pages/');
  let route = null;
  if (pagesIndex !== -1) {
    route = 'pages/' + path.slice(pagesIndex + 7);
  } else if (path.endsWith('/index.html') || path.endsWith('/')) {
    route = 'index.html';
  }
  if (!route) return;

  const shell = pagesIndex !== -1 ? '../shell.html' : 'shell.html';
  const target = new URL(shell, window.location.href);
  target.hash = '#/' + route + window.location.search;
  window.location.replace(target.toString());
})();
