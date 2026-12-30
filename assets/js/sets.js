import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// ==========================================
// SUPABASE CONFIGURATION
// ==========================================
const SUPABASE_URL = 'https://exjpfmmaaienrxrgbgqf.supabase.co/';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV4anBmbW1hYWllbnJ4cmdiZ3FmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2ODM5NjIsImV4cCI6MjEwODI1OTk2Mn0.N3jdBZobPWBETNsx8uHZYfQIZsKn5gqov3K-JhSzuuc';
const BUCKET_NAME = 'dj-sets';
const ADMIN_HASH = 'f1c1592588411002af340cbaedd6fc33';
const FAVORITES_KEY = 'zb_set_favorites';
const SORT_KEY = 'zb_sets_sort';
const VALID_SORTS = new Set(['manual', 'newest', 'oldest', 'name-asc', 'name-desc', 'size-desc', 'size-asc']);

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// DOM Elements
const fileInput = document.getElementById('fileInput');
const setNameInput = document.getElementById('setNameInput');
const fileNameDisplay = document.getElementById('fileNameDisplay');
const dropzoneLabel = document.getElementById('dropzoneLabel');
const btnUpload = document.getElementById('btnUpload');
const btnDeleteAll = document.getElementById('btnDeleteAll');
const statusDiv = document.getElementById('status');
const listaSets = document.getElementById('listaSets');
const uploadCard = document.getElementById('uploadCard');
const btnAdminToggle = document.getElementById('btnAdminToggle');
const setSearch = document.getElementById('setSearch');
const setSort = document.getElementById('setSort');
const btnFavorites = document.getElementById('btnFavorites');
const favoritesCount = document.getElementById('favoritesCount');
const setsCount = document.getElementById('setsCount');
const fileList = document.getElementById('fileList');
const coverInput = document.getElementById('coverInput');

let currentFiles = [];
let isAdmin = false;
let deepLinkHandled = false;
let titles = {};
let coverVersions = {};
let manualOrder = [];
let favorites = readFavorites();
let sortMode = readSortMode();
let searchQuery = '';
let favoritesOnly = false;
let coverTarget = null;
let toggleLock = false;
let playerState = {
  key: null,
  title: '',
  sub: '',
  playing: false,
  open: false,
  expanded: false,
  queueOpen: false,
  hasNext: false,
  hasPrev: false,
};
let playerProgress = { key: null, ratio: 0 };

// ==========================================
// SMALL HELPERS
// ==========================================
function readFavorites() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter(value => typeof value === 'string') : []);
  } catch (error) {
    return new Set();
  }
}

function writeFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch (error) {
    // storage blocked: favorites are best-effort
  }
}

function readSortMode() {
  try {
    const value = localStorage.getItem(SORT_KEY);
    return VALID_SORTS.has(value) ? value : 'manual';
  } catch (error) {
    return 'manual';
  }
}

function writeSortMode() {
  try {
    localStorage.setItem(SORT_KEY, sortMode);
  } catch (error) {
    // ignore
  }
}

function fold(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getTitle(file) {
  const custom = titles[file.name];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return file.name.replace(/^\d{10,}--/, '').replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
}

function getSizeBytes(file) {
  return file.metadata && Number.isFinite(file.metadata.size) ? file.metadata.size : 0;
}

function buildSetShareUrl(fileName, time = null) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('set', fileName);
  if (Number.isFinite(time) && time > 0) url.searchParams.set('t', String(Math.floor(time)));
  return url.toString();
}

function getCoverUrl(fileName) {
  const version = coverVersions[fileName];
  if (!version) return '';
  const { data } = supabase.storage.from(BUCKET_NAME).getPublicUrl(`covers/${fileName}.jpg`);
  return `${data.publicUrl}?v=${encodeURIComponent(version)}`;
}

function getTrackItem(file) {
  const { data } = supabase.storage.from(BUCKET_NAME).getPublicUrl(file.name, { download: true });
  const title = getTitle(file);
  const ext = file.name.split('.').pop().toLowerCase();
  const sizeBytes = getSizeBytes(file);
  const sizeMB = sizeBytes ? (sizeBytes / (1024 * 1024)).toFixed(2) : '0.00';
  return {
    key: file.name,
    url: data.publicUrl,
    title,
    sub: `${sizeMB} mb • ${ext}`,
    coverUrl: getCoverUrl(file.name),
    shareUrl: buildSetShareUrl(file.name),
    sizeBytes,
  };
}

function postToShell(payload) {
  const target = window.parent !== window ? window.parent : window;
  target.postMessage({ source: 'zarbig-sets', ...payload }, window.location.origin);
}

function updateCardStates() {
  const cards = listaSets.querySelectorAll('.set-card');
  cards.forEach(card => {
    const key = card.dataset.setKey;
    const isCurrent = Boolean(playerState.key && key === playerState.key);
    card.classList.toggle('is-current', isCurrent);
    const title = card.dataset.setTitle || '';
    const playing = isCurrent && playerState.playing;
    const iconName = playing ? 'pause' : 'play';
    const avatar = card.querySelector('.set-avatar');
    const avatarIcon = card.querySelector('.set-avatar-icon');
    if (avatar) avatar.setAttribute('aria-label', `${iconName} ${title}`);
    if (avatarIcon) avatarIcon.className = `ph ${playing ? 'ph-pause' : 'ph-play'} set-avatar-icon`;
    if (isCurrent) {
      const ratio = playerProgress.key === key ? playerProgress.ratio : 0;
      card.style.setProperty('--set-progress', `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`);
    } else {
      card.style.setProperty('--set-progress', '0%');
    }
  });
}

function applyPlayerProgress(progress) {
  playerProgress = {
    key: progress.key || null,
    ratio: Number.isFinite(progress.ratio) ? progress.ratio : 0,
  };
  if (!playerState.key || playerProgress.key !== playerState.key) return;
  const cards = listaSets.querySelectorAll('.set-card');
  cards.forEach(card => {
    if (card.dataset.setKey !== playerState.key) return;
    card.style.setProperty('--set-progress', `${Math.round(Math.max(0, Math.min(1, playerProgress.ratio)) * 100)}%`);
  });
}

// ==========================================
// DATA LOADING
// ==========================================
async function fetchJson(url) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    return null;
  }
}

async function listAllFiles() {
  const limit = 100;
  let offset = 0;
  const all = [];
  while (true) {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .list('', {
        limit,
        offset,
        sortBy: { column: 'created_at', order: 'desc' },
      });
    if (error) throw error;
    const page = data || [];
    all.push(...page);
    if (page.length < limit) break;
    offset += limit;
    if (offset > 10000) break;
  }
  return all;
}

async function loadMeta() {
  titles = {};
  manualOrder = [];
  const { data: metaFiles, error } = await supabase.storage
    .from(BUCKET_NAME)
    .list('_meta', { limit: 100 });
  if (error) return;
  const available = new Set((metaFiles || []).filter(item => item.id !== null).map(item => item.name));
  if (!available.size) return;
  const stamp = Date.now();
  const titlesUrl = supabase.storage.from(BUCKET_NAME).getPublicUrl('_meta/titles.json').data.publicUrl;
  const orderUrl = supabase.storage.from(BUCKET_NAME).getPublicUrl('_meta/order.json').data.publicUrl;
  const [titlesData, orderData] = await Promise.all([
    available.has('titles.json') ? fetchJson(`${titlesUrl}?v=${stamp}`) : null,
    available.has('order.json') ? fetchJson(`${orderUrl}?v=${stamp}`) : null,
  ]);
  titles = titlesData && typeof titlesData === 'object' && !Array.isArray(titlesData) ? titlesData : {};
  manualOrder = Array.isArray(orderData)
    ? orderData.filter(value => typeof value === 'string')
    : [];
}

async function loadCovers() {
  coverVersions = {};
  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .list('covers', { limit: 1000 });
    if (error) return;
    (data || []).forEach(item => {
      if (!item || item.id === null) return;
      if (!item.name.endsWith('.jpg')) return;
      coverVersions[item.name.slice(0, -4)] = item.updated_at || item.created_at || String(Date.now());
    });
  } catch (error) {
    coverVersions = {};
  }
}

function mergeManualOrder() {
  const names = new Set(currentFiles.map(file => file.name));
  const previous = manualOrder.filter(name => names.has(name));
  const newNames = currentFiles.map(file => file.name).filter(name => !previous.includes(name));
  manualOrder = [...newNames, ...previous];
}

function fetchAllTracks(files) {
  return files.map(getTrackItem);
}

function getComparator() {
  if (sortMode === 'manual') {
    const index = new Map(manualOrder.map((name, position) => [name, position]));
    return (a, b) => {
      const positionA = index.has(a.name) ? index.get(a.name) : Number.MAX_SAFE_INTEGER;
      const positionB = index.has(b.name) ? index.get(b.name) : Number.MAX_SAFE_INTEGER;
      if (positionA !== positionB) return positionA - positionB;
      return (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0);
    };
  }
  if (sortMode === 'newest' || sortMode === 'oldest') {
    const direction = sortMode === 'newest' ? -1 : 1;
    return (a, b) => direction * ((Date.parse(a.created_at || '') || 0) - (Date.parse(b.created_at || '') || 0));
  }
  if (sortMode === 'name-asc' || sortMode === 'name-desc') {
    const direction = sortMode === 'name-asc' ? 1 : -1;
    return (a, b) => direction * fold(getTitle(a)).localeCompare(fold(getTitle(b)));
  }
  const direction = sortMode === 'size-desc' ? -1 : 1;
  return (a, b) => direction * (getSizeBytes(a) - getSizeBytes(b));
}

function getVisibleFiles() {
  const query = fold(searchQuery);
  const files = currentFiles.filter(file => {
    if (favoritesOnly && !favorites.has(file.name)) return false;
    if (!query) return true;
    return fold(getTitle(file)).includes(query) || fold(file.name).includes(query);
  });
  files.sort(getComparator());
  return files;
}

function clearFilters() {
  searchQuery = '';
  favoritesOnly = false;
  setSearch.value = '';
  renderSets();
}

function updateToolbarState(visibleFiles) {
  const total = currentFiles.length;
  if (!total) setsCount.textContent = '';
  else if (visibleFiles.length === total) setsCount.textContent = `${total} set${total === 1 ? '' : 's'}`;
  else setsCount.textContent = `${visibleFiles.length} of ${total} sets`;

  const favoriteTotal = currentFiles.reduce((count, file) => count + (favorites.has(file.name) ? 1 : 0), 0);
  favoritesCount.textContent = String(favoriteTotal);
  btnFavorites.setAttribute('aria-pressed', String(favoritesOnly));
  btnFavorites.classList.toggle('is-active', favoritesOnly);
  const icon = btnFavorites.querySelector('i');
  if (icon) icon.className = favoritesOnly ? 'ph-fill ph-star' : 'ph ph-star';
  setSort.value = sortMode;
}

// ==========================================
// RENDERING
// ==========================================
function renderEmpty(message, detail, withClearButton = false) {
  listaSets.innerHTML = `
    <div class="empty-state">
      <i class="ph ph-magnifying-glass empty-icon" aria-hidden="true"></i>
      <p>${window.escapeHtml(message)}</p>
      <span>${window.escapeHtml(detail)}</span>
      ${withClearButton ? '<button id="btnClearFilters" class="btn-sec" type="button">clear filters</button>' : ''}
    </div>
  `;
  if (withClearButton) {
    const button = document.getElementById('btnClearFilters');
    if (button) button.addEventListener('click', clearFilters);
  }
}

function renderSets() {
  const visibleFiles = getVisibleFiles();
  updateToolbarState(visibleFiles);
  btnDeleteAll.style.display = isAdmin && currentFiles.length > 0 ? 'inline-block' : 'none';

  if (currentFiles.length === 0) {
    listaSets.innerHTML = `
      <div class="empty-state">
        <i class="ph ph-disc empty-icon" aria-hidden="true"></i>
        <p>no sets published yet</p>
        <span>enable admin mode above to upload your first set.</span>
      </div>
    `;
    return;
  }

  if (visibleFiles.length === 0) {
    renderEmpty('no sets match', 'try another search or clear the filters.', true);
    return;
  }

  const visibleTracks = fetchAllTracks(visibleFiles);
  const trackByKey = new Map(visibleTracks.map(track => [track.key, track]));
  listaSets.replaceChildren();

  visibleFiles.forEach(file => {
    const track = trackByKey.get(file.name);
    const title = track.title;
    const escapedTitle = window.escapeHtml(title);
    const escapedUrl = window.escapeHtml(track.url);
    const escapedCover = track.coverUrl ? window.escapeHtml(track.coverUrl) : '';
    const ext = file.name.split('.').pop().toLowerCase();
    const isFavorite = favorites.has(file.name);
    const orderIndex = manualOrder.indexOf(file.name);
    const canMoveUp = orderIndex > 0;
    const canMoveDown = orderIndex !== -1 && orderIndex < manualOrder.length - 1;
    const downloadName = window.sanitizeFileName(title) || 'set';

    const li = document.createElement('li');
    li.className = 'set-card';
    li.dataset.setKey = file.name;
    li.dataset.setTitle = title;
    li.innerHTML = `
      <div class="set-left">
        <button class="set-avatar${escapedCover ? ' has-cover' : ''}" type="button" title="play set" aria-label="play ${escapedTitle}">
          ${escapedCover ? `<img class="set-avatar-cover" src="${escapedCover}" alt="" loading="lazy">` : ''}
          <i class="ph ph-play set-avatar-icon" aria-hidden="true"></i>
        </button>
        <div class="set-meta">
          <div class="set-name" title="${escapedTitle}">${escapedTitle}</div>
          <div class="set-details">${track.sub}</div>
        </div>
      </div>
      <div class="set-actions">
        <button class="btn-action-fav${isFavorite ? ' is-fav' : ''}" type="button" title="${isFavorite ? 'remove from favorites' : 'add to favorites'}" aria-label="${isFavorite ? 'remove from favorites' : 'add to favorites'}" aria-pressed="${isFavorite}"><i class="${isFavorite ? 'ph-fill' : 'ph'} ph-star" aria-hidden="true"></i></button>
        <details class="set-menu">
          <summary class="btn-action-more" title="more actions" aria-label="more actions for ${escapedTitle}"><i class="ph ph-dots-three-vertical" aria-hidden="true"></i></summary>
          <div class="set-menu-panel">
            <a class="set-menu-item" href="${escapedUrl}" target="_blank" rel="noopener" download="${window.escapeHtml(downloadName)}.${ext}"><i class="ph ph-download-simple" aria-hidden="true"></i> download</a>
            <button class="set-menu-item" type="button" data-menu-action="copy"><i class="ph ph-link" aria-hidden="true"></i> copy link</button>
            ${isAdmin ? '<button class="set-menu-item is-danger" type="button" data-menu-action="delete"><i class="ph ph-trash" aria-hidden="true"></i> delete</button>' : ''}
          </div>
        </details>
      </div>
      ${isAdmin ? `
        <div class="set-admin-row">
          <button class="btn-admin-action" data-admin-action="rename" type="button"><i class="ph ph-pencil-simple" aria-hidden="true"></i> rename</button>
          <button class="btn-admin-action" data-admin-action="cover" type="button"><i class="ph ph-image" aria-hidden="true"></i> cover</button>
          <button class="btn-admin-action" data-admin-action="up" type="button" ${canMoveUp ? '' : 'disabled'}><i class="ph ph-arrow-up" aria-hidden="true"></i> up</button>
          <button class="btn-admin-action" data-admin-action="down" type="button" ${canMoveDown ? '' : 'disabled'}><i class="ph ph-arrow-down" aria-hidden="true"></i> down</button>
        </div>
      ` : ''}
      <span class="set-progress" aria-hidden="true"></span>
    `;

    const playFromList = () => {
      postToShell({
        type: 'play',
        track,
        queue: visibleTracks,
        options: { toggleIfCurrent: true, autoplay: true, autoStart: false, expand: false },
      });
    };
    li.addEventListener('click', (event) => {
      if (event.target.closest('.set-menu') || event.target.closest('.set-admin-row')) return;
      const actionButton = event.target.closest('button, a');
      if (actionButton && !actionButton.classList.contains('set-avatar')) return;
      playFromList();
    });
    li.querySelector('.btn-action-fav').addEventListener('click', () => {
      if (favorites.has(file.name)) favorites.delete(file.name);
      else favorites.add(file.name);
      writeFavorites();
      renderSets();
    });
    const menu = li.querySelector('.set-menu');
    const closeMenu = () => {
      if (menu) menu.open = false;
    };
    if (menu) {
      menu.addEventListener('toggle', () => {
        if (!menu.open) {
          menu.classList.remove('open-up');
          return;
        }
        document.querySelectorAll('.set-menu[open]').forEach(other => {
          if (other !== menu) other.open = false;
        });
        requestAnimationFrame(() => {
          if (!menu.open) return;
          const rect = menu.getBoundingClientRect();
          const panel = menu.querySelector('.set-menu-panel');
          const panelHeight = panel ? panel.scrollHeight : 0;
          menu.classList.toggle('open-up', window.innerHeight - rect.bottom < panelHeight + 16);
        });
      });
      menu.querySelector('.set-menu-item[download]')?.addEventListener('click', () => {
        window.setTimeout(closeMenu, 0);
      });
      menu.querySelector('[data-menu-action="copy"]')?.addEventListener('click', () => {
        window.copyText(track.shareUrl, 'set link copied!');
        closeMenu();
      });
    }
    if (isAdmin) {
      menu?.querySelector('[data-menu-action="delete"]')?.addEventListener('click', () => {
        closeMenu();
        deleteSet(file.name, title);
      });
      li.querySelectorAll('.btn-admin-action').forEach(button => {
        button.addEventListener('click', () => {
          const action = button.dataset.adminAction;
          if (action === 'rename') renameSet(file.name);
          else if (action === 'cover') chooseCover(file.name);
          else if (action === 'up') moveSet(file.name, -1);
          else if (action === 'down') moveSet(file.name, 1);
        });
      });
    }
    listaSets.appendChild(li);
  });

  updateCardStates();
}

// ==========================================
// LIST LOADING
// ==========================================
async function loadSets() {
  listaSets.innerHTML = `
    <div class="empty-state">
      <i class="ph ph-spinner empty-icon" aria-hidden="true"></i>
      <p>fetching your sets from cloud...</p>
    </div>
  `;

  let files = [];
  try {
    const [listed] = await Promise.all([listAllFiles(), loadMeta(), loadCovers()]);
    files = listed;
  } catch (error) {
    currentFiles = [];
    btnDeleteAll.style.display = 'none';
    listaSets.innerHTML = `
      <div class="empty-state">
        <i class="ph ph-warning empty-icon" aria-hidden="true"></i>
        <p>error loading list</p>
        <span>${window.escapeHtml(error.message)}</span>
      </div>
    `;
    return;
  }

  currentFiles = files.filter(file => file.name !== '.emptyFolderPlaceholder' && file.id !== null);
  mergeManualOrder();

  const params = new URLSearchParams(window.location.search);
  const requestedSet = deepLinkHandled ? null : params.get('set');
  const timeRaw = deepLinkHandled ? null : params.get('t');
  let requestedTime = null;
  if (requestedSet) {
    searchQuery = '';
    setSearch.value = '';
    favoritesOnly = false;
    if (timeRaw !== null && timeRaw !== '' && Number.isFinite(Number(timeRaw)) && Number(timeRaw) >= 0) {
      requestedTime = Number(timeRaw);
    }
  }

  renderSets();

  if (requestedSet) {
    deepLinkHandled = true;
    const targetFile = currentFiles.find(file => file.name === requestedSet);
    if (!targetFile) {
      mostrarToast('set not found');
      return;
    }
    const card = Array.from(listaSets.children).find(element => element.dataset && element.dataset.setKey === requestedSet);
    if (card) {
      card.classList.add('set-card-target');
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const track = getTrackItem(targetFile);
    postToShell({
      type: 'play',
      track,
      queue: fetchAllTracks(getVisibleFiles()),
      options: {
        toggleIfCurrent: false,
        autoplay: true,
        autoStart: true,
        startAt: requestedTime,
        expand: true,
        ignoreResume: true,
      },
    });
  }
}

// ==========================================
// ADMIN MODE TOGGLE
// ==========================================
window.toggleAdminMode = async function() {
  if (toggleLock) return;
  toggleLock = true;
  try {
    if (isAdmin) {
      isAdmin = false;
      if (window.setAdminBgWidget) window.setAdminBgWidget(false);
      uploadCard.style.display = 'none';
      btnAdminToggle.setAttribute('aria-expanded', 'false');
      btnAdminToggle.innerHTML = '<i class="ph ph-lock" aria-hidden="true"></i> admin mode';
      mostrarToast('admin mode disabled');
      loadSets();
      return;
    }

    const pass = await showCustomModal({
      title: 'admin access',
      message: 'enter admin password to proceed:',
      isPrompt: true,
      placeholder: 'password...',
    });
    if (pass === null) return;

    if (md5(pass.trim()) === ADMIN_HASH) {
      isAdmin = true;
      if (window.setAdminBgWidget) window.setAdminBgWidget(true);
      uploadCard.style.display = 'block';
      btnAdminToggle.setAttribute('aria-expanded', 'true');
      btnAdminToggle.innerHTML = '<i class="ph ph-lock-open" aria-hidden="true"></i> exit admin mode';
      mostrarToast('login successful');
      loadSets();
    } else {
      mostrarToast('invalid password');
    }
  } finally {
    toggleLock = false;
  }
};

// ==========================================
// FILE INPUT / BATCH UPLOAD
// ==========================================
fileInput.addEventListener('change', () => {
  const files = Array.from(fileInput.files);
  if (!files.length) {
    resetDropzone();
    return;
  }
  fileNameDisplay.innerText = files.length === 1 ? files[0].name : `${files.length} audio files selected`;
  dropzoneLabel.classList.add('has-file');
  setNameInput.disabled = files.length > 1;
  if (files.length === 1) {
    if (!setNameInput.value.trim()) setNameInput.value = files[0].name.replace(/\.[^/.]+$/, '');
  } else {
    setNameInput.value = '';
  }
  fileList.replaceChildren();
  files.slice(0, 6).forEach(file => {
    const item = document.createElement('div');
    item.className = 'file-pick-item';
    item.textContent = file.name;
    fileList.appendChild(item);
  });
  if (files.length > 6) {
    const more = document.createElement('div');
    more.className = 'file-pick-more';
    more.textContent = `+ ${files.length - 6} more`;
    fileList.appendChild(more);
  }
});

function resetDropzone() {
  fileInput.value = '';
  setNameInput.value = '';
  setNameInput.disabled = false;
  fileNameDisplay.innerText = 'click to select audio files';
  dropzoneLabel.classList.remove('has-file');
  fileList.replaceChildren();
}

function safeSetName(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .replace(/\s+/g, '_');
}

btnUpload.addEventListener('click', async () => {
  if (!isAdmin) {
    mostrarToast('unauthorized!');
    return;
  }
  const files = Array.from(fileInput.files);
  if (!files.length) {
    mostrarToast('select an audio file first!');
    return;
  }

  btnUpload.disabled = true;
  const uploaded = [];
  const failed = [];
  const customName = setNameInput.value.trim();

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const ext = file.name.split('.').pop().toLowerCase();
    const baseName = file.name.replace(/\.[^/.]+$/, '');
    const rawCustomName = files.length === 1 && customName ? customName : baseName;
    const safeName = safeSetName(rawCustomName);
    const finalFileName = `${Date.now() + index}--${safeName || 'set'}.${ext}`;
    statusDiv.innerText = `uploading ${index + 1}/${files.length}: ${rawCustomName}...`;
    try {
      const { error } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(finalFileName, file, {
          cacheControl: '3600',
          upsert: false,
        });
      if (error) throw error;
      uploaded.push(finalFileName);
    } catch (error) {
      failed.push({ name: file.name, message: error.message });
    }
  }

  btnUpload.disabled = false;
  resetDropzone();

  if (failed.length) {
    statusDiv.innerText = `${uploaded.length} uploaded, ${failed.length} failed: ${failed.map(item => item.name).join(', ')}`;
    mostrarToast(`${uploaded.length} uploaded, ${failed.length} failed`);
  } else {
    statusDiv.innerText = '';
    mostrarToast(`${uploaded.length} set${uploaded.length === 1 ? '' : 's'} uploaded!`);
  }
  if (uploaded.length) loadSets();
});

// ==========================================
// METADATA / COVERS / ADMIN ACTIONS
// ==========================================
async function uploadJson(path, data) {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const { error } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(path, blob, { upsert: true, cacheControl: '60', contentType: 'application/json' });
  if (error) throw error;
}

async function removeCover(fileName) {
  if (!coverVersions[fileName]) return;
  try {
    await supabase.storage.from(BUCKET_NAME).remove([`covers/${fileName}.jpg`]);
  } catch (error) {
    // orphan cover is harmless
  }
}

async function renameSet(fileName) {
  const file = currentFiles.find(item => item.name === fileName);
  if (!file) return;
  const currentTitle = getTitle(file);
  const result = await showCustomModal({
    title: 'rename set',
    message: 'enter the new title:',
    isPrompt: true,
    inputType: 'text',
    placeholder: 'set title',
    value: currentTitle,
  });
  if (result === null) return;
  const nextTitle = String(result).trim().slice(0, 120);
  if (!nextTitle) {
    mostrarToast('title cannot be empty');
    return;
  }
  const previous = titles[fileName];
  titles[fileName] = nextTitle;
  try {
    await uploadJson('_meta/titles.json', titles);
  } catch (error) {
    if (previous === undefined) delete titles[fileName];
    else titles[fileName] = previous;
    mostrarToast(`error saving title: ${error.message}`);
    return;
  }
  mostrarToast('title updated');
  renderSets();
  if (playerState.key === fileName) {
    postToShell({ type: 'set-queue', queue: fetchAllTracks(getVisibleFiles()) });
  }
}

function squareJpeg(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const canvas = document.createElement('canvas');
        const size = 800;
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('canvas unavailable');
        const side = Math.min(image.width, image.height);
        const sx = (image.width - side) / 2;
        const sy = (image.height - side) / 2;
        context.drawImage(image, sx, sy, side, side, 0, 0, size, size);
        canvas.toBlob(blob => {
          if (blob) resolve(blob);
          else reject(new Error('could not encode image'));
        }, 'image/jpeg', 0.9);
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('invalid image'));
    };
    image.src = objectUrl;
  });
}

function chooseCover(fileName) {
  coverTarget = fileName;
  coverInput.value = '';
  coverInput.click();
}

coverInput.addEventListener('change', async () => {
  const file = coverInput.files[0];
  if (!file || !coverTarget) return;
  const target = coverTarget;
  coverTarget = null;
  if (!file.type.startsWith('image/')) {
    mostrarToast('select an image file');
    coverInput.value = '';
    return;
  }
  try {
    mostrarToast('preparing cover...');
    const blob = await squareJpeg(file);
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(`covers/${target}.jpg`, blob, {
        upsert: true,
        cacheControl: '3600',
        contentType: 'image/jpeg',
      });
    if (error) throw error;
    coverVersions[target] = String(Date.now());
    mostrarToast('cover updated');
    renderSets();
    if (playerState.key === target) {
      postToShell({ type: 'set-queue', queue: fetchAllTracks(getVisibleFiles()) });
    }
  } catch (error) {
    mostrarToast(`cover error: ${error.message}`);
  } finally {
    coverInput.value = '';
  }
});

async function moveSet(fileName, direction) {
  const index = manualOrder.indexOf(fileName);
  const targetIndex = index + direction;
  if (index === -1 || targetIndex < 0 || targetIndex >= manualOrder.length) return;
  const previousOrder = manualOrder.slice();
  const previousSort = sortMode;
  [manualOrder[index], manualOrder[targetIndex]] = [manualOrder[targetIndex], manualOrder[index]];
  sortMode = 'manual';
  try {
    await uploadJson('_meta/order.json', manualOrder);
    writeSortMode();
    mostrarToast('order updated');
  } catch (error) {
    manualOrder = previousOrder;
    sortMode = previousSort;
    mostrarToast(`error saving order: ${error.message}`);
  }
  renderSets();
}

// ==========================================
// DELETE
// ==========================================
async function deleteSet(fileName, displayName) {
  if (!isAdmin) {
    mostrarToast('unauthorized!');
    return;
  }
  const confirmed = await showCustomModal({
    title: 'delete set',
    message: `are you sure you want to delete "${displayName}"?`,
  });
  if (!confirmed) return;

  mostrarToast('removing set...');
  try {
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .remove([fileName]);
    if (error) throw error;
  } catch (error) {
    mostrarToast(`error deleting: ${error.message}`);
    return;
  }

  await removeCover(fileName);
  const wasFavorite = favorites.delete(fileName);
  if (wasFavorite) writeFavorites();
  if (Object.prototype.hasOwnProperty.call(titles, fileName)) {
    delete titles[fileName];
    uploadJson('_meta/titles.json', titles).catch(() => {});
  }
  const orderIndex = manualOrder.indexOf(fileName);
  if (orderIndex !== -1) {
    manualOrder.splice(orderIndex, 1);
    uploadJson('_meta/order.json', manualOrder).catch(() => {});
  }
  if (playerState.key === fileName) postToShell({ type: 'stop' });
  mostrarToast('set removed!');
  await loadSets();
  postToShell({ type: 'set-queue', queue: fetchAllTracks(getVisibleFiles()) });
}

btnDeleteAll.addEventListener('click', async () => {
  if (!isAdmin || currentFiles.length === 0) return;
  const confirmed = await showCustomModal({
    title: 'delete all sets',
    message: `warning: delete all ${currentFiles.length} sets? this cannot be undone.`,
  });
  if (!confirmed) return;

  btnDeleteAll.disabled = true;
  mostrarToast('deleting all sets...');
  const names = currentFiles.map(file => file.name);
  try {
    const { error } = await supabase.storage.from(BUCKET_NAME).remove(names);
    if (error) throw error;
    const coverNames = names
      .filter(name => coverVersions[name])
      .map(name => `covers/${name}.jpg`);
    if (coverNames.length) {
      await supabase.storage.from(BUCKET_NAME).remove(coverNames);
    }
    await supabase.storage.from(BUCKET_NAME).remove(['_meta/titles.json', '_meta/order.json']).catch(() => {});
  } catch (error) {
    btnDeleteAll.disabled = false;
    mostrarToast(`error clearing bucket: ${error.message}`);
    return;
  }

  titles = {};
  manualOrder = [];
  names.forEach(name => favorites.delete(name));
  writeFavorites();
  btnDeleteAll.disabled = false;
  postToShell({ type: 'stop' });
  mostrarToast('all sets deleted!');
  loadSets();
});

// ==========================================
// SHELL CONNECTION
// ==========================================
window.addEventListener('message', event => {
  if (event.origin !== window.location.origin) return;
  if (window.parent !== window && event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.source !== 'zarbig-shell') return;
  if (data.type === 'player-state') {
    playerState = { ...playerState, ...(data.state || {}) };
    updateCardStates();
  } else if (data.type === 'player-progress') {
    applyPlayerProgress(data);
  }
});

setSearch.addEventListener('input', () => {
  searchQuery = setSearch.value;
  renderSets();
});

setSort.addEventListener('change', () => {
  sortMode = VALID_SORTS.has(setSort.value) ? setSort.value : 'manual';
  writeSortMode();
  renderSets();
});

btnFavorites.addEventListener('click', () => {
  favoritesOnly = !favoritesOnly;
  renderSets();
});

document.addEventListener('click', event => {
  if (event.target.closest('.set-menu')) return;
  document.querySelectorAll('.set-menu[open]').forEach(menu => { menu.open = false; });
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  document.querySelectorAll('.set-menu[open]').forEach(menu => { menu.open = false; });
});

setSort.value = sortMode;
postToShell({ type: 'ready' });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadSets);
else loadSets();
