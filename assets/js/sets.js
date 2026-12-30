import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// ==========================================
// SUPABASE CONFIGURATION
// ==========================================
const SUPABASE_URL = 'https://exjpfmmaaienrxrgbgqf.supabase.co/';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV4anBmbW1hYWllbnJ4cmdiZ3FmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2ODM5NjIsImV4cCI6MjEwODI1OTk2Mn0.N3jdBZobPWBETNsx8uHZYfQIZsKn5gqov3K-JhSzuuc';
const BUCKET_NAME = 'dj-sets';
const ADMIN_HASH = 'f1c1592588411002af340cbaedd6fc33';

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
const audioPlayerCard = document.getElementById('audioPlayerCard');
const audioPlayer = document.getElementById('audioPlayer');
const uploadCard = document.getElementById('uploadCard');
const btnAdminToggle = document.getElementById('btnAdminToggle');
const btnSkipBack = document.getElementById('btnSkipBack');
const btnSkipForward = document.getElementById('btnSkipForward');
const playerMiniPlay = document.getElementById('playerMiniPlay');
const playerMini = document.getElementById('playerMini');
const playerPlay = document.getElementById('playerPlay');
const playerExpand = document.getElementById('playerExpand');
const playerCollapse = document.getElementById('playerCollapse');
const playerCloseMini = document.getElementById('playerCloseMini');
const playerCloseFull = document.getElementById('playerCloseFull');
const playerBackdrop = document.getElementById('playerBackdrop');
const playerSeek = document.getElementById('playerSeek');
const playerElapsed = document.getElementById('playerElapsed');
const playerDuration = document.getElementById('playerDuration');
const playerWaveBase = document.getElementById('playerWaveBase');
const playerWaveFill = document.getElementById('playerWaveFill');
const playerTitleEls = document.querySelectorAll('.js-player-title');
const playerSubEls = document.querySelectorAll('.js-player-sub');

let currentFiles = [];
let isAdmin = false;
let deepLinkHandled = false;
let currentSetKey = '';
let isSeeking = false;

// builds the shareable link: this same page + ?set=<file name>, so opening it
// loads the sets page and starts the requested set.
function buildSetShareUrl(fileName) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('set', fileName);
  return url.toString();
}

// ==========================================
// PLAYER (SoundCloud-style mini + full deck)
// ==========================================
const SKIP_SECONDS = 15;
const WAVEFORM_BARS = 64;

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${secs}`;
  return `${minutes}:${secs}`;
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// deterministic waveform per set, so each set has its own shape
function buildWaveform(seedText) {
  const random = mulberry32(hashString(seedText));
  const heights = [];
  for (let i = 0; i < WAVEFORM_BARS; i += 1) {
    const envelope = 0.4 + 0.6 * Math.abs(Math.sin((i / WAVEFORM_BARS) * Math.PI * 2.3));
    heights.push(Math.min(100, Math.round(14 + random() * 62 * envelope + random() * 12)));
  }
  const makeLayer = () => {
    const fragment = document.createDocumentFragment();
    heights.forEach(height => {
      const bar = document.createElement('span');
      bar.style.height = `${height}%`;
      fragment.appendChild(bar);
    });
    return fragment;
  };
  playerWaveBase.replaceChildren(makeLayer());
  playerWaveFill.replaceChildren(makeLayer());
  audioPlayerCard.style.setProperty('--player-progress', '0%');
}

function setPlayerMeta(title, subtitle) {
  playerTitleEls.forEach(el => { el.textContent = title; });
  playerSubEls.forEach(el => { el.textContent = subtitle; });
}

function updatePlayButtons() {
  const playing = Boolean(audioPlayer.src) && !audioPlayer.paused && !audioPlayer.ended;
  [playerPlay, playerMiniPlay].forEach(button => {
    button.innerHTML = `<i class="ph ph-${playing ? 'pause' : 'play'}" aria-hidden="true"></i>`;
    button.setAttribute('aria-label', playing ? 'pause' : 'play');
    button.setAttribute('title', playing ? 'pause' : 'play');
  });
}

function updateProgress() {
  const duration = audioPlayer.duration;
  const current = audioPlayer.currentTime;
  const ratio = Number.isFinite(duration) && duration > 0
    ? Math.min(Math.max(current / duration, 0), 1)
    : 0;
  audioPlayerCard.style.setProperty('--player-progress', `${ratio * 100}%`);
  if (!isSeeking && document.activeElement !== playerSeek) {
    playerSeek.value = String(Math.round(ratio * 1000));
  }
  playerElapsed.textContent = formatTime(current);
  playerDuration.textContent = formatTime(Number.isFinite(duration) ? duration : 0);
  playerSeek.setAttribute('aria-valuetext', `${formatTime(current)} / ${formatTime(Number.isFinite(duration) ? duration : 0)}`);
}

function openPlayer() {
  audioPlayerCard.classList.add('is-open');
  audioPlayerCard.setAttribute('aria-hidden', 'false');
  audioPlayerCard.removeAttribute('inert');
  document.body.classList.add('is-playing');
}

function collapsePlayer() {
  audioPlayerCard.classList.remove('is-expanded');
  document.body.classList.remove('is-player-expanded');
  playerBackdrop.hidden = true;
  playerExpand.setAttribute('aria-expanded', 'false');
}

function expandPlayer() {
  if (!audioPlayer.src) return;
  audioPlayerCard.classList.add('is-expanded');
  document.body.classList.add('is-player-expanded');
  playerBackdrop.hidden = false;
  playerExpand.setAttribute('aria-expanded', 'true');
}

function closePlayer() {
  audioPlayer.pause();
  audioPlayer.removeAttribute('src');
  audioPlayer.load();
  currentSetKey = '';
  audioPlayerCard.classList.remove('is-open', 'is-expanded');
  audioPlayerCard.setAttribute('aria-hidden', 'true');
  audioPlayerCard.setAttribute('inert', '');
  document.body.classList.remove('is-playing', 'is-player-expanded');
  playerBackdrop.hidden = true;
  playerExpand.setAttribute('aria-expanded', 'false');
  playerSeek.value = '0';
  playerElapsed.textContent = '0:00';
  playerDuration.textContent = '0:00';
  audioPlayerCard.style.setProperty('--player-progress', '0%');
  setPlayerMeta('no track playing', 'pick a set to play');
  updatePlayButtons();
}

function togglePlayback() {
  if (!audioPlayer.src) return;
  if (audioPlayer.paused) {
    audioPlayer.play().catch(() => mostrarToast('tap play to start the set'));
  } else {
    audioPlayer.pause();
  }
}

function skipPlayback(seconds) {
  if (!audioPlayer.src || !Number.isFinite(audioPlayer.currentTime)) return;
  let target = audioPlayer.currentTime + seconds;
  if (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
    target = Math.min(target, audioPlayer.duration);
  }
  audioPlayer.currentTime = Math.max(target, 0);
  updateProgress();
}

btnSkipBack.addEventListener('click', () => skipPlayback(-SKIP_SECONDS));
btnSkipForward.addEventListener('click', () => skipPlayback(SKIP_SECONDS));
playerPlay.addEventListener('click', togglePlayback);
playerMiniPlay.addEventListener('click', togglePlayback);
playerMini.addEventListener('click', event => {
  if (event.target.closest('button')) return;
  expandPlayer();
});
playerExpand.addEventListener('click', expandPlayer);
playerCollapse.addEventListener('click', collapsePlayer);
playerBackdrop.addEventListener('click', collapsePlayer);
playerCloseMini.addEventListener('click', closePlayer);
playerCloseFull.addEventListener('click', closePlayer);

playerSeek.addEventListener('input', () => {
  const duration = audioPlayer.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const ratio = Number(playerSeek.value) / 1000;
  audioPlayer.currentTime = ratio * duration;
  audioPlayerCard.style.setProperty('--player-progress', `${ratio * 100}%`);
  playerElapsed.textContent = formatTime(audioPlayer.currentTime);
});
playerSeek.addEventListener('pointerdown', () => { isSeeking = true; });
playerSeek.addEventListener('change', () => { isSeeking = false; });
playerSeek.addEventListener('blur', () => { isSeeking = false; });
window.addEventListener('pointerup', () => { isSeeking = false; });
window.addEventListener('pointercancel', () => { isSeeking = false; });

audioPlayer.addEventListener('play', updatePlayButtons);
audioPlayer.addEventListener('pause', updatePlayButtons);
audioPlayer.addEventListener('ended', updatePlayButtons);
audioPlayer.addEventListener('timeupdate', updateProgress);
audioPlayer.addEventListener('loadedmetadata', updateProgress);
audioPlayer.addEventListener('durationchange', updateProgress);
audioPlayer.addEventListener('error', () => mostrarToast('could not play this set'));

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && audioPlayerCard.classList.contains('is-expanded')) {
    collapsePlayer();
  }
});

// ==========================================
// CUSTOM MODAL POPUPS (SHARED HELPER FROM main.js)
// ==========================================
// showCustomModal() lives in assets/js/main.js as window.showCustomModal,
// so every page uses the same implementation.

// ==========================================
// ADMIN MODE TOGGLE
// ==========================================
let __toggleLock = false;
window.toggleAdminMode = async function() {
  if (__toggleLock) return;
  __toggleLock = true;
  try {
    console.log('[admin-debug] click', { isAdmin, md5Type: typeof md5 });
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

    console.log('[admin-debug] opening modal');
    const pass = await showCustomModal({
      title: 'admin access',
      message: 'enter admin password to proceed:',
      isPrompt: true,
      placeholder: 'password...'
    });

    console.log('[admin-debug] resolved', { isNull: pass === null, len: pass ? pass.length : null });

    if (pass === null) return;

    console.log('[admin-debug] checking', { match: md5(pass.trim()) === ADMIN_HASH });

    const hashed = md5(pass.trim());
    if (hashed === ADMIN_HASH) {
      console.log('[admin-debug] calling setAdminUI(true)');
      isAdmin = true;
      if (window.setAdminBgWidget) window.setAdminBgWidget(true);
      uploadCard.style.display = 'block';
      console.log('[admin-debug] card display:', (document.getElementById('uploadCard') || {}).style?.display);
      btnAdminToggle.setAttribute('aria-expanded', 'true');
      btnAdminToggle.innerHTML = '<i class="ph ph-lock-open" aria-hidden="true"></i> exit admin mode';
      mostrarToast('login successful');
      loadSets();
    } else {
      mostrarToast('invalid password');
    }
  } finally {
    __toggleLock = false;
  }
};

// ==========================================
// FILE INPUT INTERACTION
// ==========================================
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (file) {
    fileNameDisplay.innerText = file.name;
    dropzoneLabel.classList.add('has-file');
    
    if (!setNameInput.value.trim()) {
      const nomeSemExt = file.name.replace(/\.[^/.]+$/, "");
      setNameInput.value = nomeSemExt;
    }
  } else {
    resetDropzone();
  }
});

function resetDropzone() {
  fileInput.value = '';
  setNameInput.value = '';
  fileNameDisplay.innerText = 'click to select audio file';
  dropzoneLabel.classList.remove('has-file');
}

// ==========================================
// 1. UPLOAD SET
// ==========================================
btnUpload.addEventListener('click', async () => {
  if (!isAdmin) {
    mostrarToast('unauthorized!');
    return;
  }

  const file = fileInput.files[0];
  if (!file) {
    mostrarToast('select an audio file first!');
    return;
  }

  const ext = file.name.split('.').pop().toLowerCase();
  const rawCustomName = setNameInput.value.trim() || file.name.replace(/\.[^/.]+$/, "");

  const safeName = rawCustomName
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .replace(/\s+/g, '_');

  const finalFileName = `${Date.now()}--${safeName || 'set'}.${ext}`;

  btnUpload.disabled = true;
  statusDiv.innerText = `uploading "${rawCustomName}"... please wait.`;

  try {
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(finalFileName, file, {
        cacheControl: '3600',
        upsert: false
      });

    if (error) throw error;
  } catch (err) {
    statusDiv.innerText = `upload error: ${err.message}`;
    mostrarToast('failed to upload file');
    btnUpload.disabled = false;
    return;
  }

  statusDiv.innerText = '';
  mostrarToast('set uploaded successfully!');
  resetDropzone();
  btnUpload.disabled = false;
  loadSets();
});

// ==========================================
// 2. LIST SETS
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
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .list('', {
        sortBy: { column: 'created_at', order: 'desc' }
      });

    if (error) throw error;
    files = data || [];
  } catch (err) {
    currentFiles = [];
    btnDeleteAll.style.display = 'none';
    listaSets.innerHTML = `
      <div class="empty-state">
        <i class="ph ph-warning empty-icon" aria-hidden="true"></i>
        <p>error loading list</p>
        <span>${window.escapeHtml(err.message)}</span>
      </div>
    `;
    return;
  }

  // folders (id === null) are skipped: 'files/' belongs to the file share page
  currentFiles = files.filter(f => f.name !== '.emptyFolderPlaceholder' && f.id !== null);

  if (currentFiles.length === 0) {
    btnDeleteAll.style.display = 'none';
    listaSets.innerHTML = `
      <div class="empty-state">
        <i class="ph ph-disc empty-icon" aria-hidden="true"></i>
        <p>no sets published yet</p>
        <span>enable admin mode above to upload your first set.</span>
      </div>
    `;
    return;
  }

  btnDeleteAll.style.display = isAdmin ? 'inline-block' : 'none';
  listaSets.innerHTML = '';

  const requestedSet = deepLinkHandled ? null : new URLSearchParams(window.location.search).get('set');
  let deepLinkTarget = null;

  currentFiles.forEach(file => {
    const { data: publicUrlData } = supabase.storage
      .from(BUCKET_NAME)
      .getPublicUrl(file.name, {
        download: true
      });

    const publicUrl = publicUrlData.publicUrl;
    const sizeMB = file.metadata?.size ? (file.metadata.size / (1024 * 1024)).toFixed(2) : '0.00';
    const ext = file.name.split('.').pop().toLowerCase();

    let displayName = file.name;
    displayName = displayName.replace(/^\d{10,}--/, '');
    displayName = displayName.replace(/\.[^/.]+$/, "").replace(/_/g, " ");

    const escapedName = window.escapeHtml(displayName);
    const escapedUrl = window.escapeHtml(publicUrl);

    const li = document.createElement('li');
    li.className = 'set-card';
    li.innerHTML = `
      <div class="set-left">
        <button class="set-avatar" type="button" title="play set" aria-label="play ${escapedName}"><i class="ph ph-play" aria-hidden="true"></i></button>
        <div class="set-meta">
          <div class="set-name" title="${escapedName}">${escapedName}</div>
          <div class="set-details">${sizeMB} mb • ${ext}</div>
        </div>
      </div>
      <div class="set-actions">
        <button class="btn-action-play" type="button" title="play" aria-label="play"><i class="ph ph-play" aria-hidden="true"></i></button>
        <a class="btn-action-dl" href="${escapedUrl}" target="_blank" rel="noopener" download="${escapedName}.${ext}" title="download" aria-label="download"><i class="ph ph-download-simple" aria-hidden="true"></i></a>
        <button class="btn-action-copy" type="button" title="copy set link" aria-label="copy set link"><i class="ph ph-link" aria-hidden="true"></i></button>
        ${isAdmin ? `<button class="btn-action-del" type="button" title="delete set" aria-label="delete set"><i class="ph ph-trash" aria-hidden="true"></i></button>` : ''}
      </div>
    `;

    // Play action: opens the mini player and plays. Clicking the set that is
    // already loaded toggles pause/play instead of restarting it.
    const playHandler = (autoStart = false) => {
      if (currentSetKey === file.name && audioPlayer.src) {
        openPlayer();
        togglePlayback();
        return;
      }
      currentSetKey = file.name;
      audioPlayer.src = publicUrl;
      setPlayerMeta(displayName, `${sizeMB} mb • ${ext}`);
      buildWaveform(file.name);
      openPlayer();
      updatePlayButtons();
      updateProgress();
      audioPlayer.play().catch(() => {
        // autoplay via a shared link can be blocked by the browser
        if (autoStart) mostrarToast('tap play to start the set');
      });
    };

    li.querySelector('.set-avatar').addEventListener('click', () => playHandler());
    li.querySelector('.btn-action-play').addEventListener('click', () => playHandler());

    // Copy link action: shares this page with ?set=<file name>, not the raw storage url
    li.querySelector('.btn-action-copy').addEventListener('click', () => {
      window.copyText(buildSetShareUrl(file.name), 'set link copied!');
    });

    if (requestedSet && file.name === requestedSet) {
      deepLinkTarget = { play: playHandler, li };
    }

    // Delete action (only if admin)
    if (isAdmin) {
      li.querySelector('.btn-action-del').addEventListener('click', () => deleteSet(file.name, displayName));
    }

    listaSets.appendChild(li);
  });

  // Deep link: ?set=<file name> opens the page and starts that set.
  if (requestedSet) {
    deepLinkHandled = true;
    if (deepLinkTarget) {
      deepLinkTarget.li.classList.add('set-card-target');
      deepLinkTarget.li.scrollIntoView({ behavior: 'smooth', block: 'center' });
      deepLinkTarget.play(true);
      // let the page and the mini bar settle, then open the full deck
      setTimeout(expandPlayer, 350);
    } else {
      mostrarToast('set not found');
    }
  }
}

// ==========================================
// 3. DELETE SET
// ==========================================
async function deleteSet(fileName, displayName) {
  if (!isAdmin) {
    mostrarToast('unauthorized!');
    return;
  }

  const confirmed = await showCustomModal({
    title: 'delete set',
    message: `are you sure you want to delete "${displayName}"?`
  });

  if (!confirmed) return;

  mostrarToast('removing set...');
  try {
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .remove([fileName]);

    if (error) throw error;
  } catch (err) {
    mostrarToast(`error deleting: ${err.message}`);
    return;
  }

  mostrarToast('set removed!');
  loadSets();
}

// ==========================================
// 4. DELETE ALL SETS
// ==========================================
btnDeleteAll.addEventListener('click', async () => {
  if (!isAdmin || currentFiles.length === 0) return;

  const confirmed = await showCustomModal({
    title: 'delete all sets',
    message: `warning: delete all ${currentFiles.length} sets? this cannot be undone.`
  });

  if (!confirmed) return;

  btnDeleteAll.disabled = true;
  mostrarToast('deleting all sets...');

  const todosNomes = currentFiles.map(f => f.name);
  try {
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .remove(todosNomes);

    if (error) throw error;
  } catch (err) {
    btnDeleteAll.disabled = false;
    mostrarToast(`error clearing bucket: ${err.message}`);
    return;
  }

  btnDeleteAll.disabled = false;

  mostrarToast('all sets deleted!');
  loadSets();
});

// Initialize list on load
document.addEventListener('DOMContentLoaded', loadSets);
