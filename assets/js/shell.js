import { initPlayer } from './player.js';

const frame = document.getElementById('appFrame');
let lastRoute = null;

function routeFromHash() {
  const hash = window.location.hash;
  if (!hash.startsWith('#/')) return null;
  return hash.slice(2) || 'index.html';
}

function postToFrame(message) {
  if (!frame.contentWindow) return;
  try {
    frame.contentWindow.postMessage({ source: 'zarbig-shell', ...message }, window.location.origin);
  } catch (error) {
    // the iframe may still be on the initial about:blank document
  }
}

function postState(state) {
  postToFrame({ type: 'player-state', state });
}

const player = initPlayer({
  onStateChange: state => postState(state),
  onProgress: progress => postToFrame({ type: 'player-progress', ...progress }),
});

function syncHashWithFrame() {
  try {
    const frameUrl = new URL(frame.contentWindow.location.href);
    const basePath = new URL('.', window.location.href).pathname;
    if (!frameUrl.pathname.startsWith(basePath)) return;
    let route = frameUrl.pathname.slice(basePath.length) + frameUrl.search;
    if (!route || route.endsWith('/')) route += 'index.html';
    lastRoute = route;
    window.history.replaceState(null, '', '#/' + route);
  } catch (error) {
    // cross-origin or about:blank: keep the current hash
  }
}

function loadRoute(route) {
  const target = route || 'index.html';
  if (frame.getAttribute('src') === target) return;
  lastRoute = target;
  frame.src = target;
}

window.addEventListener('message', event => {
  if (event.origin !== window.location.origin) return;
  if (event.source !== frame.contentWindow) return;
  const data = event.data;
  if (!data || typeof data !== 'object' || data.source !== 'zarbig-sets') return;

  if (data.type === 'ready') {
    postState(player.getState());
  } else if (data.type === 'play' && data.track) {
    if (Array.isArray(data.queue)) player.setQueue(data.queue);
    player.playTrack(data.track, data.options || {});
  } else if (data.type === 'set-queue' && Array.isArray(data.queue)) {
    player.setQueue(data.queue);
  } else if (data.type === 'toggle') {
    player.togglePlayback();
  } else if (data.type === 'stop') {
    player.closePlayer();
  }
});

window.addEventListener('hashchange', () => {
  const route = routeFromHash();
  if (route && route !== lastRoute) loadRoute(route);
});

frame.addEventListener('load', () => {
  syncHashWithFrame();
  postState(player.getState());
});

loadRoute(routeFromHash());
