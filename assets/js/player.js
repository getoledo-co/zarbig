// Persistent audio player shared by the shell and the sets page.
// The shell keeps the audio element alive while the iframe content page navigates.

const POSITION_PREFIX = 'zb_pos:';
const WAVEFORM_PREFIX = 'zb_wave_v2:';
const SKIP_SECONDS = 15;
const WAVEFORM_BARS = 64;
const WAVEFORM_SAMPLE_RATE = 8000;
const RESUME_MIN_SECONDS = 5;
const WAVEFORM_ANALYSIS_DELAY = 700;
const MPEG_DECODER_MODULE_URL = 'https://cdn.jsdelivr.net/npm/mpg123-decoder@1.0.3/+esm';

let mpegDecoderModulePromise = null;

function loadMpegDecoder() {
  if (!mpegDecoderModulePromise) {
    mpegDecoderModulePromise = import(MPEG_DECODER_MODULE_URL).catch(error => {
      mpegDecoderModulePromise = null;
      throw error;
    });
  }
  return mpegDecoderModulePromise;
}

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

function generatedHeights(seedText) {
  const random = mulberry32(hashString(seedText));
  const heights = [];
  for (let i = 0; i < WAVEFORM_BARS; i += 1) {
    const envelope = 0.4 + 0.6 * Math.abs(Math.sin((i / WAVEFORM_BARS) * Math.PI * 2.3));
    heights.push(Math.min(100, Math.round(14 + random() * 62 * envelope + random() * 12)));
  }
  return heights;
}

function computeWaveformHeights(audioBuffer) {
  const channels = Math.min(audioBuffer.numberOfChannels, 2);
  const channelData = [];
  for (let c = 0; c < channels; c += 1) channelData.push(audioBuffer.getChannelData(c));
  const perBar = Math.max(1, Math.floor(audioBuffer.length / WAVEFORM_BARS));
  const sums = new Array(WAVEFORM_BARS).fill(0);
  const counts = new Array(WAVEFORM_BARS).fill(0);
  for (let bar = 0; bar < WAVEFORM_BARS; bar += 1) {
    const start = bar * perBar;
    const end = Math.min(audioBuffer.length, start + perBar);
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += 4) {
      for (let c = 0; c < channels; c += 1) {
        const value = channelData[c][i];
        sum += value * value;
        count += 1;
      }
    }
    sums[bar] = sum;
    counts[bar] = count;
  }
  const rms = sums.map((sum, index) => (counts[index] ? Math.sqrt(sum / counts[index]) : 0));
  const maxRms = Math.max(...rms);
  if (maxRms <= 0) return null;
  return rms.map(value => Math.max(6, Math.min(100, Math.round(Math.pow(value / maxRms, 0.6) * 100))));
}

function readStoredPosition(key) {
  try {
    const value = Number(localStorage.getItem(POSITION_PREFIX + key));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (error) {
    return 0;
  }
}

function writeStoredPosition(key, seconds) {
  try {
    localStorage.setItem(POSITION_PREFIX + key, String(seconds));
  } catch (error) {
    // storage blocked: resume is best-effort
  }
}

function clearStoredPosition(key) {
  try {
    localStorage.removeItem(POSITION_PREFIX + key);
  } catch (error) {
    // ignore
  }
}

function waveformCacheKey(track) {
  return `${track.key}:${track.sizeBytes || ''}`;
}

function readCachedWaveform(track) {
  try {
    const raw = localStorage.getItem(WAVEFORM_PREFIX + waveformCacheKey(track));
    if (!raw) return null;
    const heights = JSON.parse(raw);
    if (!Array.isArray(heights) || heights.length !== WAVEFORM_BARS) return null;
    return heights.every(value => Number.isFinite(value)) ? heights : null;
  } catch (error) {
    return null;
  }
}

function writeCachedWaveform(track, heights) {
  try {
    localStorage.setItem(WAVEFORM_PREFIX + waveformCacheKey(track), JSON.stringify(heights));
  } catch (error) {
    // cache is best-effort
  }
}

function coverArtworkDataUrl(key) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.fillStyle = '#00ff66';
  context.fillRect(0, 0, 512, 512);
  context.strokeStyle = '#000';
  context.lineWidth = 10;
  context.strokeRect(5, 5, 502, 502);
  const heights = generatedHeights(key);
  const step = 512 / WAVEFORM_BARS;
  context.fillStyle = '#000';
  heights.forEach((height, index) => {
    const barHeight = (height / 100) * 360;
    context.fillRect(index * step + step * 0.28, 256 - barHeight / 2, step * 0.44, barHeight);
  });
  return canvas.toDataURL('image/png');
}

export function initPlayer({ onStateChange = null, onProgress = null } = {}) {
  const $ = id => document.getElementById(id);

  const audioPlayerCard = $('audioPlayerCard');
  const audioPlayer = $('audioPlayer');
  const playerMini = $('playerMini');
  const playerMiniPlay = $('playerMiniPlay');
  const playerNextMini = $('playerNextMini');
  const playerPlay = $('playerPlay');
  const playerPrev = $('playerPrev');
  const playerNext = $('playerNext');
  const btnSkipBack = $('btnSkipBack');
  const btnSkipForward = $('btnSkipForward');
  const playerExpand = $('playerExpand');
  const playerCollapse = $('playerCollapse');
  const playerCloseMini = $('playerCloseMini');
  const playerCloseFull = $('playerCloseFull');
  const playerBackdrop = $('playerBackdrop');
  const playerSeek = $('playerSeek');
  const playerElapsed = $('playerElapsed');
  const playerDuration = $('playerDuration');
  const playerWaveBase = $('playerWaveBase');
  const playerWaveFill = $('playerWaveFill');
  const playerTitleEls = document.querySelectorAll('.js-player-title');
  const playerSubEls = document.querySelectorAll('.js-player-sub');
  const playerCoverEls = document.querySelectorAll('.player-cover');
  const playerQueue = $('playerQueue');
  const playerQueueToggle = $('playerQueueToggle');
  const playerQueueClose = $('playerQueueClose');
  const playerQueueList = $('playerQueueList');
  const playerShare = $('playerShare');
  const playerShareDialog = $('playerShareDialog');
  const playerShareClose = $('playerShareClose');
  const playerShareStart = $('playerShareStart');
  const playerShareTime = $('playerShareTime');
  const playerShareUrl = $('playerShareUrl');
  const playerShareCopy = $('playerShareCopy');
  const playerShareNative = $('playerShareNative');

  const escapeHtml = window.escapeHtml || (value => String(value));
  const toast = message => window.mostrarToast && window.mostrarToast(message);

  let queue = [];
  let currentTrack = null;
  let currentIndex = -1;
  let isSeeking = false;
  let pendingStart = null;
  let lastSavedAt = 0;
  let analysisAbort = null;
  let shareBaseTime = 0;
  const mediaArtworkCache = new Map();

  function setPlayerMeta(track) {
    const title = track ? track.title : 'no track playing';
    const subtitle = track ? (track.sub || '') : 'pick a set to play';
    playerTitleEls.forEach(element => { element.textContent = title; });
    playerSubEls.forEach(element => { element.textContent = subtitle; });
  }

  function setCover(track) {
    const coverUrl = track && track.coverUrl ? track.coverUrl : '';
    playerCoverEls.forEach(cover => {
      const image = cover.querySelector('.js-player-cover-img');
      const fallback = cover.querySelector('.js-player-cover-fallback');
      if (!image || !fallback) return;
      if (coverUrl) {
        if (image.getAttribute('src') !== coverUrl) image.src = coverUrl;
        image.hidden = false;
        fallback.hidden = true;
      } else {
        image.hidden = true;
        fallback.hidden = false;
      }
    });
  }

  playerCoverEls.forEach(cover => {
    const image = cover.querySelector('.js-player-cover-img');
    const fallback = cover.querySelector('.js-player-cover-fallback');
    if (image && fallback) {
      image.addEventListener('error', () => {
        image.hidden = true;
        fallback.hidden = false;
      });
    }
  });

  function renderWaveform(heights) {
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
  }

  function applyGeneratedWaveform(track) {
    renderWaveform(generatedHeights(track.key || track.title || 'set'));
  }

  function scheduleWaveformAnalysis(track, attempt = 0) {
    if (!currentTrack || currentTrack.key !== track.key) return;
    if (readCachedWaveform(track)) return;
    const duration = audioPlayer.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      if (attempt < 80) {
        window.setTimeout(() => scheduleWaveformAnalysis(track, attempt + 1), 500);
      }
      return;
    }
    analyzeWaveform(track, duration);
  }

  async function analyzeMpegWaveform(track, duration, signal) {
    const { MPEGDecoderWebWorker } = await loadMpegDecoder();
    const decoder = new MPEGDecoderWebWorker();
    let reader = null;
    try {
      await decoder.ready;
      const response = await fetch(track.url, { signal });
      if (!response.ok) throw new Error(`waveform fetch failed (${response.status})`);
      reader = response.body.getReader();
      const sums = new Array(WAVEFORM_BARS).fill(0);
      const counts = new Array(WAVEFORM_BARS).fill(0);
      let sampleRate = 0;
      let samplesPerBar = 0;
      let processed = 0;
      const stride = 4;

      while (true) {
        if (signal.aborted) throw new DOMException('aborted', 'AbortError');
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || !value.length) continue;
        const result = await decoder.decode(value);
        if (!sampleRate) {
          sampleRate = result.sampleRate;
          if (!sampleRate) throw new Error('waveform decoder returned no sample rate');
          samplesPerBar = Math.max(1, Math.round(duration * sampleRate) / WAVEFORM_BARS);
        }
        const channels = result.channelData || [];
        const samples = result.samplesDecoded || 0;
        if (!samples) continue;
        const chunkStart = processed;
        const chunkEnd = processed + samples;
        const firstBar = Math.max(0, Math.floor(chunkStart / samplesPerBar));
        const lastBar = Math.min(WAVEFORM_BARS - 1, Math.floor((chunkEnd - 1) / samplesPerBar));
        for (let bar = firstBar; bar <= lastBar; bar += 1) {
          const barStart = bar * samplesPerBar;
          const barEnd = barStart + samplesPerBar;
          const start = Math.max(chunkStart, barStart);
          const end = Math.min(chunkEnd, barEnd);
          if (end <= start) continue;
          const localStart = Math.max(0, Math.floor(start - chunkStart));
          const localEnd = Math.min(samples, Math.ceil(end - chunkStart));
          let sum = 0;
          let count = 0;
          for (let c = 0; c < channels.length; c += 1) {
            const data = channels[c];
            for (let i = localStart; i < localEnd; i += stride) {
              const amplitude = Math.abs(data[i]);
              sum += amplitude * amplitude;
              count += 1;
            }
          }
          sums[bar] += sum;
          counts[bar] += count;
        }
        processed = chunkEnd;
      }

      const rms = sums.map((sum, index) => (counts[index] ? Math.sqrt(sum / counts[index]) : 0));
      const maxRms = Math.max(...rms);
      if (maxRms <= 0) return null;
      return rms.map(value => Math.max(6, Math.min(100, Math.round(Math.pow(value / maxRms, 0.6) * 100))));
    } finally {
      if (reader) {
        try { reader.cancel(); } catch (error) { /* ignore */ }
      }
      decoder.free();
    }
  }

  async function analyzeDecodedWaveform(track, signal) {
    if (!window.OfflineAudioContext && !window.webkitOfflineAudioContext) return null;
    const response = await fetch(track.url, { signal });
    if (!response.ok) throw new Error(`waveform fetch failed (${response.status})`);
    const audioData = await response.arrayBuffer();
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const context = new OfflineContext(1, 1, WAVEFORM_SAMPLE_RATE);
    const audioBuffer = await context.decodeAudioData(audioData);
    return computeWaveformHeights(audioBuffer);
  }

  async function analyzeWaveform(track, duration) {
    if (!track || !track.url) return;
    const cached = readCachedWaveform(track);
    if (cached) {
      if (currentTrack && currentTrack.key === track.key) renderWaveform(cached);
      return;
    }
    if (analysisAbort) analysisAbort.abort();
    analysisAbort = new AbortController();
    const controller = analysisAbort;
    try {
      const lowerKey = track.key.toLowerCase();
      let heights = null;
      if (/\.(mp[123]a?|mpeg)$/.test(lowerKey)) {
        heights = await analyzeMpegWaveform(track, duration, controller.signal);
      } else if (track.sizeBytes && track.sizeBytes <= 10 * 1024 * 1024) {
        heights = await analyzeDecodedWaveform(track, controller.signal);
      }
      if (!heights) return;
      writeCachedWaveform(track, heights);
      if (currentTrack && currentTrack.key === track.key) renderWaveform(heights);
    } catch (error) {
      if (error && error.name !== 'AbortError') console.warn('[waveform]', error);
    } finally {
      if (analysisAbort === controller) analysisAbort = null;
    }
  }

  function currentIsPlaying() {
    return Boolean(audioPlayer.src) && !audioPlayer.paused && !audioPlayer.ended;
  }

  function updatePlayButtons() {
    const playing = currentIsPlaying();
    [playerPlay, playerMiniPlay].forEach(button => {
      button.innerHTML = `<i class="ph ph-${playing ? 'pause' : 'play'}" aria-hidden="true"></i>`;
      button.setAttribute('aria-label', playing ? 'pause' : 'play');
      button.setAttribute('title', playing ? 'pause' : 'play');
    });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playing ? 'playing' : (currentTrack ? 'paused' : 'none');
    }
    updateQueueHighlight();
  }

  function updateTransportAvailability() {
    const hasNext = Boolean(currentIndex >= 0 && currentIndex < queue.length - 1);
    [playerNext, playerNextMini].forEach(button => { button.disabled = !hasNext; });
  }

  function emitState() {
    if (!onStateChange) return;
    const state = {
      key: currentTrack ? currentTrack.key : null,
      title: currentTrack ? currentTrack.title : '',
      sub: currentTrack ? (currentTrack.sub || '') : '',
      playing: currentIsPlaying(),
      open: audioPlayerCard.classList.contains('is-open'),
      expanded: audioPlayerCard.classList.contains('is-expanded'),
      queueOpen: !playerQueue.hidden,
      hasNext: Boolean(currentIndex >= 0 && currentIndex < queue.length - 1),
      hasPrev: Boolean(currentIndex > 0),
    };
    onStateChange(state);
  }

  function updateProgress() {
    const duration = audioPlayer.duration;
    const current = audioPlayer.currentTime;
    const finiteDuration = Number.isFinite(duration) && duration > 0;
    const ratio = finiteDuration ? Math.min(Math.max(current / duration, 0), 1) : 0;
    audioPlayerCard.style.setProperty('--player-progress', `${ratio * 100}%`);
    if (!isSeeking && document.activeElement !== playerSeek) {
      playerSeek.value = String(Math.round(ratio * 1000));
    }
    playerElapsed.textContent = formatTime(current);
    playerDuration.textContent = formatTime(finiteDuration ? duration : 0);
    playerSeek.setAttribute('aria-valuetext', `${formatTime(current)} / ${formatTime(finiteDuration ? duration : 0)}`);
    if (finiteDuration && 'mediaSession' in navigator && 'setPositionState' in navigator.mediaSession) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: audioPlayer.playbackRate || 1,
          position: Math.min(current, duration),
        });
      } catch (error) {
        // some browsers reject intermediate states while seeking
      }
    }
    if (onProgress) {
      onProgress({
        key: currentTrack ? currentTrack.key : null,
        ratio,
        current,
        duration: finiteDuration ? duration : 0,
      });
    }
  }

  function savePosition() {
    if (!currentTrack || !audioPlayer.src || audioPlayer.ended) return;
    const current = audioPlayer.currentTime;
    if (Number.isFinite(current) && current > 0) {
      writeStoredPosition(currentTrack.key, current);
    }
  }

  function openPlayer() {
    audioPlayerCard.classList.add('is-open');
    audioPlayerCard.setAttribute('aria-hidden', 'false');
    audioPlayerCard.removeAttribute('inert');
    document.body.classList.add('is-playing');
    emitState();
  }

  function closeQueue() {
    if (!playerQueue.hidden) {
      playerQueue.hidden = true;
      playerQueueToggle.setAttribute('aria-expanded', 'false');
      emitState();
    }
  }

  function openQueue() {
    if (!currentTrack || !audioPlayerCard.classList.contains('is-expanded')) return;
    if (playerShareDialog.open) playerShareDialog.close();
    renderQueue();
    playerQueue.hidden = false;
    playerQueueToggle.setAttribute('aria-expanded', 'true');
    emitState();
  }

  function toggleQueue() {
    if (playerQueue.hidden) openQueue();
    else closeQueue();
  }

  function expandPlayer() {
    if (!audioPlayer.src) return;
    audioPlayerCard.classList.add('is-expanded');
    document.body.classList.add('is-player-expanded');
    playerBackdrop.hidden = false;
    playerExpand.setAttribute('aria-expanded', 'true');
    emitState();
  }

  function collapsePlayer() {
    if (playerShareDialog.open) playerShareDialog.close();
    closeQueue();
    audioPlayerCard.classList.remove('is-expanded');
    document.body.classList.remove('is-player-expanded');
    playerBackdrop.hidden = true;
    playerExpand.setAttribute('aria-expanded', 'false');
    emitState();
  }

  function closePlayer() {
    savePosition();
    audioPlayer.pause();
    audioPlayer.removeAttribute('src');
    audioPlayer.load();
    if (analysisAbort) analysisAbort.abort();
    currentTrack = null;
    currentIndex = -1;
    queue = [];
    pendingStart = null;
    if (playerShareDialog.open) playerShareDialog.close();
    closeQueue();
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
    setPlayerMeta(null);
    setCover(null);
    renderQueue();
    updateTransportAvailability();
    updatePlayButtons();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    }
    emitState();
  }

  function togglePlayback() {
    if (!currentTrack || !audioPlayer.src) return;
    if (audioPlayer.paused) {
      audioPlayer.play().catch(() => toast('tap play to start the set'));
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

  function previous() {
    if (!currentTrack) return;
    if (audioPlayer.currentTime > 3 || currentIndex <= 0) {
      audioPlayer.currentTime = 0;
      updateProgress();
      return;
    }
    playTrack(queue[currentIndex - 1], { autoplay: true, toggleIfCurrent: false });
  }

  function next() {
    if (!queue.length) return;
    if (currentIndex < 0) {
      playTrack(queue[0], { autoplay: true, toggleIfCurrent: false });
      return;
    }
    if (currentIndex >= queue.length - 1) return;
    playTrack(queue[currentIndex + 1], { autoplay: true, toggleIfCurrent: false });
  }

  function playTrack(item, options = {}) {
    if (!item) return;
    const {
      toggleIfCurrent = false,
      autoplay = true,
      startAt = null,
      autoStart = false,
      expand = false,
      ignoreResume = false,
    } = options;

    if (currentTrack && currentTrack.key === item.key && audioPlayer.src) {
      if (toggleIfCurrent) {
        togglePlayback();
      } else {
        if (startAt != null && Number.isFinite(Number(startAt))) audioPlayer.currentTime = Math.max(0, Number(startAt));
        if (autoplay && audioPlayer.paused) audioPlayer.play().catch(() => {});
      }
      openPlayer();
      if (expand) window.setTimeout(expandPlayer, 350);
      return;
    }

    if (currentTrack) savePosition();
    const index = queue.findIndex(queueItem => queueItem.key === item.key);
    if (index === -1) {
      queue = [item];
      currentIndex = 0;
    } else {
      currentIndex = index;
    }
    currentTrack = item;

    const savedPosition = startAt == null && !ignoreResume ? readStoredPosition(item.key) : 0;
    const requestedTime = startAt != null && Number.isFinite(Number(startAt)) ? Math.max(0, Number(startAt)) : null;
    if (requestedTime != null) pendingStart = { time: requestedTime, kind: 'share' };
    else if (savedPosition >= RESUME_MIN_SECONDS) pendingStart = { time: savedPosition, kind: 'resume' };
    else pendingStart = null;

    if (analysisAbort) analysisAbort.abort();
    audioPlayer.src = item.url;
    audioPlayer.load();
    setPlayerMeta(item);
    setCover(item);
    const cachedWaveform = readCachedWaveform(item);
    if (cachedWaveform) renderWaveform(cachedWaveform);
    else applyGeneratedWaveform(item);
    openPlayer();
    updatePlayButtons();
    updateProgress();
    updateTransportAvailability();
    updateMediaSession(item);
    emitState();

    if (autoplay) {
      audioPlayer.play().catch(() => {
        // autoplay from a shared link can be blocked by the browser
        if (autoStart) toast('tap play to start the set');
      });
    }
    if (expand) window.setTimeout(expandPlayer, 350);

    window.setTimeout(() => {
      if (currentTrack && currentTrack.key === item.key) scheduleWaveformAnalysis(item);
    }, WAVEFORM_ANALYSIS_DELAY);
  }

  function setQueue(items) {
    queue = Array.isArray(items) ? items.filter(item => item && item.key && item.url) : [];
    if (currentTrack) {
      const index = queue.findIndex(item => item.key === currentTrack.key);
      currentIndex = index;
      if (index !== -1) {
        currentTrack = queue[index];
        setPlayerMeta(currentTrack);
        setCover(currentTrack);
        updateMediaSession(currentTrack);
      }
    } else {
      currentIndex = -1;
    }
    renderQueue();
    updateTransportAvailability();
    emitState();
  }

  function updateQueueHighlight() {
    if (!playerQueueList) return;
    const playing = currentIsPlaying();
    playerQueueList.querySelectorAll('.player-queue-item').forEach(item => {
      const key = item.dataset.key;
      const isCurrent = Boolean(currentTrack && currentTrack.key === key);
      item.classList.toggle('is-current', isCurrent);
      const icon = item.querySelector('.player-queue-icon');
      if (icon) icon.className = `ph ${isCurrent && playing ? 'ph-pause' : 'ph-play'} player-queue-icon`;
    });
  }

  function renderQueue() {
    if (!playerQueueList) return;
    playerQueueList.replaceChildren();
    if (!queue.length) {
      const empty = document.createElement('li');
      empty.className = 'player-queue-empty';
      empty.textContent = 'queue is empty';
      playerQueueList.appendChild(empty);
      return;
    }
    queue.forEach((item, index) => {
      const row = document.createElement('li');
      row.className = 'player-queue-item';
      row.dataset.key = item.key;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'player-queue-row';
      button.innerHTML = `
        <span class="player-queue-index">${String(index + 1).padStart(2, '0')}</span>
        <span class="player-queue-meta">
          <span class="player-queue-name">${escapeHtml(item.title)}</span>
          <span class="player-queue-sub">${escapeHtml(item.sub || '')}</span>
        </span>
        <i class="ph ph-play player-queue-icon" aria-hidden="true"></i>
      `;
      button.addEventListener('click', () => {
        playTrack(item, { toggleIfCurrent: true, autoplay: true, autoStart: false });
      });
      row.appendChild(button);
      playerQueueList.appendChild(row);
    });
    updateQueueHighlight();
  }

  function buildShareUrl(track, time) {
    let url;
    if (track.shareUrl) {
      url = new URL(track.shareUrl, window.location.href);
    } else {
      url = new URL('pages/sets.html', window.location.href);
      url.search = '';
      url.hash = '';
    }
    url.searchParams.set('set', track.key);
    if (Number.isFinite(time) && time > 0) url.searchParams.set('t', String(Math.floor(time)));
    else url.searchParams.delete('t');
    return url.toString();
  }

  function updateShareUrl() {
    if (!currentTrack) return;
    const includeTime = playerShareStart.checked;
    playerShareUrl.value = buildShareUrl(currentTrack, includeTime ? shareBaseTime : 0);
  }

  function openShareDialog() {
    if (!currentTrack) return;
    if (!playerQueue.hidden) closeQueue();
    shareBaseTime = Number.isFinite(audioPlayer.currentTime) ? Math.floor(audioPlayer.currentTime) : 0;
    playerShareStart.checked = shareBaseTime > 3;
    playerShareTime.textContent = formatTime(shareBaseTime);
    updateShareUrl();
    if (!playerShareDialog.open) playerShareDialog.showModal();
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return;
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    let artwork = [];
    if (track.coverUrl) {
      artwork = [{ src: track.coverUrl, sizes: '512x512', type: 'image/jpeg' }];
    } else {
      if (!mediaArtworkCache.has(track.key)) mediaArtworkCache.set(track.key, coverArtworkDataUrl(track.key));
      const src = mediaArtworkCache.get(track.key);
      if (src) artwork = [{ src, sizes: '512x512', type: 'image/png' }];
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: 'zarbig',
      album: '777',
      artwork,
    });
    navigator.mediaSession.playbackState = currentIsPlaying() ? 'playing' : 'paused';
  }

  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => {
        if (currentTrack && audioPlayer.src) audioPlayer.play().catch(() => {});
      },
      pause: () => audioPlayer.pause(),
      seekbackward: details => skipPlayback(-(details && details.seekOffset ? details.seekOffset : SKIP_SECONDS)),
      seekforward: details => skipPlayback(details && details.seekOffset ? details.seekOffset : SKIP_SECONDS),
      seekto: details => {
        if (details && Number.isFinite(details.seekTime)) {
          audioPlayer.currentTime = Math.max(0, details.seekTime);
          updateProgress();
        }
      },
      previoustrack: () => previous(),
      nexttrack: () => next(),
    };
    Object.keys(handlers).forEach(action => {
      try {
        navigator.mediaSession.setActionHandler(action, handlers[action]);
      } catch (error) {
        // the browser may not support every action
      }
    });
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
  playerPrev.addEventListener('click', previous);
  playerNext.addEventListener('click', next);
  playerNextMini.addEventListener('click', next);
  playerQueueToggle.addEventListener('click', toggleQueue);
  playerQueueClose.addEventListener('click', closeQueue);
  playerShare.addEventListener('click', openShareDialog);
  playerShareClose.addEventListener('click', () => playerShareDialog.close());
  playerShareStart.addEventListener('change', updateShareUrl);
  playerShareCopy.addEventListener('click', () => {
    if (window.copyText) window.copyText(playerShareUrl.value, 'link copied');
    const original = playerShareCopy.innerHTML;
    playerShareCopy.innerHTML = '<i class="ph ph-check" aria-hidden="true"></i> copied';
    window.setTimeout(() => { playerShareCopy.innerHTML = original; }, 1500);
  });
  playerShareDialog.addEventListener('click', event => {
    if (event.target === playerShareDialog) playerShareDialog.close();
  });
  playerShareDialog.addEventListener('close', () => {
    // no state change is needed for the dialog
  });
  if (playerShareNative) {
    if (!navigator.share) playerShareNative.hidden = true;
    else {
      playerShareNative.addEventListener('click', async () => {
        const includeTime = playerShareStart.checked;
        const url = buildShareUrl(currentTrack, includeTime ? shareBaseTime : 0);
        try {
          await navigator.share({
            title: currentTrack ? currentTrack.title : 'zarbig set',
            text: includeTime ? `listen from ${formatTime(shareBaseTime)}` : 'listen to this set',
            url,
          });
          if (playerShareDialog.open) playerShareDialog.close();
        } catch (error) {
          if (error && error.name !== 'AbortError') toast('share failed');
        }
      });
    }
  }
  playerShareUrl.addEventListener('focus', () => playerShareUrl.select());

  playerSeek.addEventListener('input', () => {
    const duration = audioPlayer.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const ratio = Number(playerSeek.value) / 1000;
    audioPlayer.currentTime = ratio * duration;
    updateProgress();
  });
  playerSeek.addEventListener('pointerdown', () => { isSeeking = true; });
  playerSeek.addEventListener('change', () => { isSeeking = false; });
  playerSeek.addEventListener('blur', () => { isSeeking = false; });
  window.addEventListener('pointerup', () => { isSeeking = false; });
  window.addEventListener('pointercancel', () => { isSeeking = false; });

  audioPlayer.addEventListener('play', () => {
    updatePlayButtons();
    updateMediaSession(currentTrack);
    emitState();
  });
  audioPlayer.addEventListener('pause', () => {
    savePosition();
    updatePlayButtons();
    updateMediaSession(currentTrack);
    emitState();
  });
  audioPlayer.addEventListener('ended', () => {
    if (currentTrack) clearStoredPosition(currentTrack.key);
    updatePlayButtons();
    emitState();
    if (currentIndex >= 0 && currentIndex < queue.length - 1) {
      playTrack(queue[currentIndex + 1], { autoplay: true, toggleIfCurrent: false });
    }
  });
  audioPlayer.addEventListener('timeupdate', () => {
    updateProgress();
    if (Date.now() - lastSavedAt > 1500) {
      lastSavedAt = Date.now();
      savePosition();
    }
  });
  audioPlayer.addEventListener('loadedmetadata', () => {
    const duration = audioPlayer.duration;
    if (pendingStart && Number.isFinite(duration) && duration > 0) {
      const target = pendingStart.time;
      if (target >= duration - 1) {
        if (pendingStart.kind === 'share') toast('start time is past the end of the set');
      } else if (target > 0) {
        audioPlayer.currentTime = target;
        if (pendingStart.kind === 'resume') toast(`resumed at ${formatTime(target)}`);
        else if (pendingStart.kind === 'share' && target > 3) toast(`starting at ${formatTime(target)}`);
      }
    }
    pendingStart = null;
    updateProgress();
    updateMediaSession(currentTrack);
  });
  audioPlayer.addEventListener('durationchange', updateProgress);
  audioPlayer.addEventListener('error', () => toast('could not play this set'));

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (playerShareDialog.open) return;
    if (!playerQueue.hidden) {
      closeQueue();
      return;
    }
    if (audioPlayerCard.classList.contains('is-expanded')) collapsePlayer();
  });

  window.addEventListener('beforeunload', savePosition);
  window.addEventListener('pagehide', savePosition);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) savePosition();
  });

  setupMediaSession();

  return {
    setQueue,
    playTrack,
    togglePlayback,
    closePlayer,
    next,
    previous,
    openShareDialog,
    getState: () => ({
      key: currentTrack ? currentTrack.key : null,
      playing: currentIsPlaying(),
      open: audioPlayerCard.classList.contains('is-open'),
      expanded: audioPlayerCard.classList.contains('is-expanded'),
    }),
  };
}
