(() => {
  'use strict';

  const API_ROOT = 'https://d21fbe6u80.execute-api.us-east-1.amazonaws.com/dev';
  const CONTENT_API_ROOT = window.StashboxCanonicalContent?.apiRoot
    || 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2';
  const JOBS_URL = `${API_ROOT}/admin/video-factory/jobs`;
  const SUMMARY_URL = `${API_ROOT}/admin/video-factory/summary`;
  const ACTIVE_URL = `${API_ROOT}/admin/video-factory/active`;
  const POLL_BASE_MS = 8000;
  const POLL_MAX_MS = 60000;
  const SONGS_URL = `${CONTENT_API_ROOT}/radio/songs`;
  const TOKEN_STORAGE_KEY = 'stashbox_admin_token_dev';
  const SOCIAL_API_BASE = 'https://tnrca1ff32.execute-api.us-east-1.amazonaws.com/dev';
  const SOCIAL_TOKEN_KEY = 'stashbox_social_factory_admin_token_dev';
  const SOCIAL_PUBLISHABLE_RATIOS = new Set(['9:16', '16:9']);
  const ACTIVE_STATUSES = new Set(['pending', 'preparing', 'rendering', 'uploading']);

  const state = {
    songs: [],
    jobs: [],
    summary: {},
    pollTimer: null,
    pollFailures: 0,
    active: null,
    activeLoaded: false,
    staleAfterMinutes: 30,
    lastRefreshAt: 0,
    lastRefreshError: '',
    actionJobId: ''
  };

  const els = {
    adminToken: document.getElementById('adminToken'),
    saveToken: document.getElementById('saveToken'),
    clearToken: document.getElementById('clearToken'),
    form: document.getElementById('renderForm'),
    createDraftButton: document.getElementById('createDraftButton'),
    songKey: document.getElementById('songKey'),
    songStatus: document.getElementById('songStatus'),
    clientName: document.getElementById('clientName'),
    projectName: document.getElementById('projectName'),
    batchName: document.getElementById('batchName'),
    durationMode: document.getElementById('durationMode'),
    durationSecondsLabel: document.getElementById('durationSecondsLabel'),
    durationSeconds: document.getElementById('durationSeconds'),
    aspectRatio: document.getElementById('aspectRatio'),
    fps: document.getElementById('fps'),
    introEnabled: document.getElementById('introEnabled'),
    outroEnabled: document.getElementById('outroEnabled'),
    cornerBugEnabled: document.getElementById('cornerBugEnabled'),
    includeArtist: document.getElementById('includeArtist'),
    includeSong: document.getElementById('includeSong'),
    includeAlbum: document.getElementById('includeAlbum'),
    filenameTemplate: document.getElementById('filenameTemplate'),
    filenamePreview: document.getElementById('filenamePreview'),
    message: document.getElementById('message'),
    refreshHistory: document.getElementById('refreshHistory'),
    historySearch: document.getElementById('historySearch'),
    historyStatus: document.getElementById('historyStatus'),
    historyList: document.getElementById('historyList'),
    historyEmpty: document.getElementById('historyEmpty'),
    totalJobs: document.getElementById('totalJobs'),
    draftJobs: document.getElementById('draftJobs'),
    activeJobs: document.getElementById('activeJobs'),
    completedJobs: document.getElementById('completedJobs'),
    failedJobs: document.getElementById('failedJobs')
  };

  function getToken() {
    return String(localStorage.getItem(TOKEN_STORAGE_KEY) || '').trim();
  }

  function getSocialToken() {
    return String(sessionStorage.getItem(SOCIAL_TOKEN_KEY) || localStorage.getItem(SOCIAL_TOKEN_KEY) || '').trim();
  }

  function headers(includeJson = false) {
    const token = getToken();
    const result = {};
    if (token) result['x-admin-token'] = token;
    if (includeJson) result['Content-Type'] = 'application/json';
    return result;
  }

  async function fetchJson(url, options = {}) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `Request failed with status ${response.status}.`);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  function showMessage(text, isError = false) {
    els.message.textContent = text;
    els.message.classList.toggle('error', isError);
    els.message.classList.remove('hidden');
  }

  function clearMessage() {
    els.message.classList.add('hidden');
    els.message.textContent = '';
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function slug(value, fallback) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/&/g, ' and ')
      .replace(/[’']/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '') || fallback;
  }

  function selectedSong() {
    return state.songs.find(song => String(song.song_key) === String(els.songKey.value)) || {};
  }

  function currentDurationLabel() {
    if (els.durationMode.value === 'full') return 'full-song';
    const seconds = Number(els.durationSeconds.value || 30);
    return `${Math.round(seconds)}s`;
  }

  // Mirrors nextVariation in radio-api/video-factory/routes.mjs, using the jobs loaded in Render History.
  function nextVariation(songKey, ratio) {
    const mode = els.durationMode.value;
    const seconds = mode === 'full' ? null : Number(els.durationSeconds.value || 30);
    const matches = state.jobs.filter(job =>
      String(job.song_key) === String(songKey)
      && job.aspect_ratio === ratio
      && job.duration_mode === mode
      && (mode === 'full' || Number(job.duration_seconds) === seconds)
    );
    return matches.reduce((max, job) => Math.max(max, Number(job.variation) || 1), 0) + 1;
  }

  function previewFilename() {
    const song = selectedSong();
    const ratio = els.aspectRatio.value;
    const dimensions = {
      '16:9': '1920x1080',
      '9:16': '1080x1920',
      '3:4': '1080x1440',
      '1:1': '1080x1080'
    };
    const tokens = {
      artist: slug(song.artist, 'artist'),
      song: slug(song.display_title || song.song_name || song.song_key, 'song'),
      album: slug(song.album_name, 'single'),
      duration: currentDurationLabel(),
      aspect: ratio.replace(':', 'x'),
      resolution: dimensions[ratio] || '1920x1080',
      variation: String(nextVariation(song.song_key, ratio)).padStart(2, '0'),
      date: new Date().toISOString().slice(0, 10),
      jobId: 'job-id'
    };
    const template = els.filenameTemplate.value || '{artist}_{song}_{duration}_{aspect}_v{variation}';
    const rendered = template
      .replace(/\{([A-Za-z0-9_]+)\}/g, (match, token) => tokens[token] ?? '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/[-_]{2,}/g, '-')
      .replace(/^[-_.]+|[-_.]+$/g, '') || 'stashbox-video';
    // Must match buildOutputFilename in radio-api/video-factory/recipe.mjs: _srvf_mmddyy (Eastern) before .mp4.
    const base = rendered.replace(/\.mp4$/i, '') || 'stashbox-video';
    const stamped = /_srvf_\d{6}$/i.test(base) ? base : `${base}_srvf_${srvfDate()}`;
    els.filenamePreview.textContent = `${stamped}.mp4`;
  }

  function srvfDate(date = new Date()) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: '2-digit', month: '2-digit', day: '2-digit' })
        .formatToParts(date)
        .map((part) => [part.type, part.value])
    );
    return `${parts.month}${parts.day}${parts.year}`;
  }

  function updateDurationControls() {
    const isFull = els.durationMode.value === 'full';
    els.durationSecondsLabel.classList.toggle('hidden', isFull);
    if (els.durationMode.value === 'promo') els.durationSeconds.value = '30';
    previewFilename();
  }

  async function loadSongs() {
    els.songStatus.textContent = 'Loading songs…';
    try {
      const body = await fetchJson(SONGS_URL, { headers: { Accept: 'application/json' } });
      state.songs = Array.isArray(body.songs) ? body.songs : Array.isArray(body) ? body : [];
      state.songs.sort((a, b) => {
        const left = `${a.artist || ''} ${a.display_title || a.song_name || ''}`.toLowerCase();
        const right = `${b.artist || ''} ${b.display_title || b.song_name || ''}`.toLowerCase();
        return left.localeCompare(right);
      });
      els.songKey.innerHTML = '<option value="">Select a song…</option>' + state.songs.map(song => {
        const title = song.display_title || song.song_name || song.song_key;
        return `<option value="${escapeHtml(song.song_key)}">${escapeHtml(song.artist || 'Unknown Artist')} · ${escapeHtml(title)}</option>`;
      }).join('');
      els.songStatus.textContent = `${state.songs.length} songs available`;
      previewFilename();
    } catch (error) {
      els.songStatus.textContent = 'Song load failed';
      showMessage(error.message, true);
    }
  }

  function renderSummary() {
    const activeCount = Number(state.summary.active_jobs || state.jobs.filter(job => ACTIVE_STATUSES.has(job.status)).length || 0);
    els.totalJobs.textContent = Number(state.summary.total_jobs || state.jobs.length || 0);
    els.draftJobs.textContent = Number(state.summary.draft_jobs || state.jobs.filter(job => job.status === 'draft').length || 0);
    els.activeJobs.textContent = activeCount;
    els.completedJobs.textContent = Number(state.summary.completed_jobs || state.jobs.filter(job => job.status === 'completed').length || 0);
    els.failedJobs.textContent = Number(state.summary.failed_jobs || state.jobs.filter(job => job.status === 'failed').length || 0);
  }

  function formatDate(value) {
    if (!value) return 'No date';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function progressFor(job) {
    const runtime = job.render_recipe?.runtime || {};
    const progress = Number(runtime.progress_percent);
    return {
      percent: Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : (job.status === 'completed' ? 100 : 0),
      message: String(runtime.status_message || '').trim()
    };
  }

  function actionButtons(job) {
    const busy = state.actionJobId === job.id;
    if (job.status === 'completed') {
      return `
        <button class="vf-small-button" type="button" data-job-action="preview" data-job-id="${escapeHtml(job.id)}" ${busy ? 'disabled' : ''}>Preview</button>
        <button class="vf-small-button" type="button" data-job-action="download" data-job-id="${escapeHtml(job.id)}" ${busy ? 'disabled' : ''}>Download MP4</button>
        <button class="vf-small-button vf-primary-action" type="button" data-job-action="social" data-job-id="${escapeHtml(job.id)}" ${busy ? 'disabled' : ''}>Send to Social Factory</button>`;
    }
    if (ACTIVE_STATUSES.has(job.status)) {
      return `<button class="vf-small-button vf-danger-button" type="button" data-job-action="cancel" data-job-id="${escapeHtml(job.id)}" ${busy ? 'disabled' : ''}>Cancel Render</button>`;
    }
    if (['draft', 'failed', 'cancelled'].includes(job.status)) {
      const label = job.status === 'draft' ? 'Render Now' : 'Retry Render';
      const action = job.status === 'draft' ? 'render' : 'retry';
      return `<button class="vf-small-button vf-primary-action" type="button" data-job-action="${action}" data-job-id="${escapeHtml(job.id)}" ${busy ? 'disabled' : ''}>${label}</button>`;
    }
    return '';
  }

  function minutesLabel(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '—';
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours) return `${hours}h ${minutes}m`;
    if (minutes) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
    return `${seconds}s`;
  }

  function msSince(value) {
    const time = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(time) ? Date.now() - time : NaN;
  }

  function currentActiveJob() {
    if (state.activeLoaded) return state.active;
    return state.jobs.find(item => ACTIVE_STATUSES.has(item.status)) || null;
  }

  function etaLabel(job, runtime, percent) {
    const reported = Number(runtime.eta_seconds);
    if (Number.isFinite(reported) && reported >= 0) return minutesLabel(reported * 1000);
    const started = runtime.worker_started_at || job.started_at;
    const elapsed = msSince(started);
    if (!Number.isFinite(elapsed) || percent < 5 || percent >= 100) return 'Estimating…';
    return minutesLabel((elapsed / percent) * (100 - percent));
  }

  function renderActivePanel() {
    const panel = document.getElementById('activeRenderPanel');
    if (!panel) return;
    const job = currentActiveJob();
    panel.hidden = !job;
    if (!job) { panel.innerHTML = ''; return; }
    const runtime = job.render_recipe?.runtime || {};
    const progress = progressFor(job);
    const heartbeat = runtime.heartbeat_at || job.updated_at;
    const heartbeatAge = msSince(heartbeat);
    const lastProgressAge = msSince(runtime.last_progress_at || heartbeat);
    const elapsed = msSince(job.started_at || job.created_at);
    const staleMs = (Number(state.staleAfterMinutes) || 30) * 60000;
    const segments = Number.isFinite(Number(runtime.segment_total)) && Number(runtime.segment_total) > 0
      ? `${Number(runtime.segment_index) || 0} of ${Number(runtime.segment_total)}`
      : '—';
    let warning = '';
    if (heartbeatAge > staleMs) {
      warning = `<p class="vf-job-error" role="alert">No worker update for ${escapeHtml(minutesLabel(heartbeatAge))}. This render looks abandoned. The server checks ECS and releases it automatically once the worker is confirmed gone, or you can cancel it now.</p>`;
    } else if (heartbeatAge > 120000) {
      warning = `<p class="vf-job-error" role="status">The worker has been quiet for ${escapeHtml(minutesLabel(heartbeatAge))}. It may be stalled.</p>`;
    } else if (lastProgressAge > 600000) {
      warning = `<p class="vf-job-error" role="status">The worker is alive but progress has not moved for ${escapeHtml(minutesLabel(lastProgressAge))}.</p>`;
    }
    const refreshNote = state.lastRefreshError
      ? `<p class="vf-job-meta" role="status">Showing the last known state. Refresh failed: ${escapeHtml(state.lastRefreshError)}. Retrying automatically.</p>`
      : '';
    const duration = job.duration_mode === 'full' ? 'Full song' : `${job.duration_seconds || 0}s`;
    panel.innerHTML = `
      <div class="vf-panel-header">
        <h2>Active render: ${escapeHtml(job.artist || 'Unknown Artist')} · ${escapeHtml(job.song_title || job.song_key)}</h2>
        <span class="vf-badge status-${escapeHtml(job.status)}">${escapeHtml(job.status)}</span>
      </div>
      <p><strong style="font-size:1.6rem">${progress.percent}%</strong> · ${escapeHtml(progress.message || job.status)}</p>
      <progress style="width:100%;height:1.5rem" max="100" value="${progress.percent}" aria-label="Active render progress ${progress.percent}%"></progress>
      <div class="vf-badges">
        <span class="vf-badge">${escapeHtml(duration)}</span>
        <span class="vf-badge">${escapeHtml(job.aspect_ratio || '')}</span>
        <span class="vf-badge">${escapeHtml(`${job.width}×${job.height}`)}</span>
        <span class="vf-badge">${escapeHtml(`${job.fps} FPS`)}</span>
      </div>
      <p class="vf-job-meta">
        Stage: ${escapeHtml(runtime.stage || job.status)} · Segments: ${escapeHtml(segments)} ·
        Elapsed: ${escapeHtml(minutesLabel(elapsed))} · Estimated remaining: ${escapeHtml(etaLabel(job, runtime, progress.percent))}
      </p>
      <p class="vf-job-meta">
        Last worker heartbeat: ${escapeHtml(formatDate(heartbeat))} (${escapeHtml(minutesLabel(heartbeatAge))} ago) ·
        Attempt ${escapeHtml(String(runtime.attempt_number || 1))} · Job ${escapeHtml(job.id)}
      </p>
      ${warning}
      ${refreshNote}
      <div class="vf-actions">${actionButtons(job)}</div>`;
    panel.querySelectorAll('[data-job-action]').forEach(button => {
      button.addEventListener('click', () => handleJobAction(button.dataset.jobId, button.dataset.jobAction));
    });
  }

  function renderHistory() {
    renderActivePanel();
    const query = els.historySearch.value.trim().toLowerCase();
    const status = els.historyStatus.value;
    const jobs = state.jobs.filter(job => {
      if (status !== 'all' && job.status !== status) return false;
      if (!query) return true;
      return [
        job.song_title,
        job.artist,
        job.client_name,
        job.project_name,
        job.batch_name,
        job.output_filename,
        job.song_key
      ].join(' ').toLowerCase().includes(query);
    });

    els.historyEmpty.classList.toggle('hidden', jobs.length > 0);
    els.historyList.innerHTML = jobs.map(job => {
      const duration = job.duration_mode === 'full' ? 'Full Song' : `${job.duration_seconds || 0}s`;
      const progress = progressFor(job);
      const errorBlock = job.error_message
        ? `<div class="vf-job-error">${escapeHtml(job.error_message)}</div>`
        : '';
      const progressBlock = ACTIVE_STATUSES.has(job.status) || progress.percent > 0
        ? `<div class="vf-progress-wrap" aria-label="Render progress ${progress.percent}%">
             <div class="vf-progress-track"><span style="width:${progress.percent}%"></span></div>
             <div class="vf-progress-meta"><span>${escapeHtml(progress.message || job.status)}</span><strong>${progress.percent}%</strong></div>
           </div>`
        : '';
      return `
        <article class="vf-job-card">
          <div class="vf-job-header">
            <div>
              <h3 class="vf-job-title">${escapeHtml(job.artist || 'Unknown Artist')} · ${escapeHtml(job.song_title || job.song_key)}</h3>
              <div class="vf-job-meta">${escapeHtml(job.client_name || 'Stashbox')} · ${escapeHtml(job.project_name || job.batch_name || 'Video Factory')} · ${escapeHtml(formatDate(job.created_at))}</div>
            </div>
            <span class="vf-badge status-${escapeHtml(job.status)}">${escapeHtml(job.status || 'draft')}</span>
          </div>
          <div class="vf-badges">
            <span class="vf-badge">${escapeHtml(duration)}</span>
            <span class="vf-badge">${escapeHtml(job.aspect_ratio)}</span>
            <span class="vf-badge">${escapeHtml(`${job.width}×${job.height}`)}</span>
            <span class="vf-badge">${escapeHtml(`${job.fps} FPS`)}</span>
          </div>
          <div class="vf-preview">${escapeHtml(job.output_filename)}</div>
          ${progressBlock}
          ${errorBlock}
          <div class="vf-actions">
            ${actionButtons(job)}
            <button class="vf-small-button" type="button" data-job-action="copy" data-job-id="${escapeHtml(job.id)}">Copy Job ID</button>
          </div>
        </article>`;
    }).join('');

    els.historyList.querySelectorAll('[data-job-action]').forEach(button => {
      button.addEventListener('click', () => handleJobAction(button.dataset.jobId, button.dataset.jobAction));
    });
  }

  function schedulePolling() {
    if (state.pollTimer) window.clearTimeout(state.pollTimer);
    state.pollTimer = null;
    const active = currentActiveJob() || state.jobs.some(job => ACTIVE_STATUSES.has(job.status));
    if (!active && !state.pollFailures) return;
    // Back off after failures (8s, 16s, 32s, 60s max) and keep the last known state on screen.
    const delay = Math.min(POLL_MAX_MS, POLL_BASE_MS * (2 ** Math.min(state.pollFailures, 3)));
    state.pollTimer = window.setTimeout(() => loadHistory({ silent: true }), delay);
  }

  async function loadActive() {
    try {
      const body = await fetchJson(ACTIVE_URL, { headers: headers() });
      state.active = body.active_job || null;
      state.activeLoaded = true;
      if (Number(body.stale_after_minutes) > 0) state.staleAfterMinutes = Number(body.stale_after_minutes);
    } catch (error) {
      // Older API without /active: fall back to the history list.
      if (error.status === 404) state.activeLoaded = false;
      else throw error;
    }
  }

  async function loadHistory(options = {}) {
    try {
      await loadActive();
      const [jobsBody, summaryBody] = await Promise.all([
        fetchJson(JOBS_URL, { headers: headers() }),
        fetchJson(SUMMARY_URL, { headers: headers() })
      ]);
      state.jobs = Array.isArray(jobsBody.jobs) ? jobsBody.jobs : [];
      state.summary = summaryBody.summary || {};
      state.pollFailures = 0;
      state.lastRefreshError = '';
      state.lastRefreshAt = Date.now();
    } catch (error) {
      state.pollFailures += 1;
      state.lastRefreshError = error.message || 'Network error';
      if (!options.silent) showMessage(error.message, true);
    }
    renderSummary();
    renderHistory();
    previewFilename();
    schedulePolling();
  }

  async function openSignedAsset(jobId, action) {
    const body = await fetchJson(`${JOBS_URL}/${encodeURIComponent(jobId)}/${action}`, { headers: headers() });
    if (!body.url) throw new Error('The signed file URL was not returned.');
    if (action === 'download') {
      const anchor = document.createElement('a');
      anchor.href = body.url;
      anchor.rel = 'noopener';
      anchor.click();
      return;
    }
    window.open(body.url, '_blank', 'noopener');
  }

  async function sendToSocialFactory(jobId) {
    const job = state.jobs.find((item) => String(item.id) === String(jobId));
    if (!job || job.status !== 'completed') throw new Error('Only completed renders can be sent to Social Factory.');
    if (!SOCIAL_PUBLISHABLE_RATIOS.has(String(job.aspect_ratio || ''))) {
      throw new Error('Social Factory currently accepts completed 9:16 and 16:9 renders.');
    }

    const socialToken = getSocialToken();
    if (!socialToken) {
      throw new Error('Save the Social Factory DEV admin token in this browser first, then return here and try again.');
    }

    const reviewId = `render-${jobId}`;
    const existingResponse = await fetch(
      `${SOCIAL_API_BASE}/social/review-items/${encodeURIComponent(reviewId)}`,
      { headers: { 'x-admin-token': socialToken } }
    );
    if (existingResponse.ok) {
      showMessage('This render is already in the Social Factory approval queue.');
      return;
    }
    if (existingResponse.status !== 404) {
      const existingBody = await existingResponse.json().catch(() => ({}));
      const error = new Error(existingBody.error || `Social Factory check failed with status ${existingResponse.status}.`);
      error.status = existingResponse.status;
      throw error;
    }

    const response = await fetch(
      `${SOCIAL_API_BASE}/social/orchestration/render-jobs/${encodeURIComponent(jobId)}/stage`,
      {
        method: 'POST',
        headers: {
          'x-admin-token': socialToken,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ confirm_stage: true })
      }
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) {
      const error = new Error(body.error || `Social Factory handoff failed with status ${response.status}.`);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    showMessage('Render added to the Social Factory approval queue. Nothing was published.');
  }

  async function handleJobAction(jobId, action) {
    if (!jobId || !action) return;
    if (action === 'copy') {
      await navigator.clipboard.writeText(jobId);
      showMessage('Job ID copied.');
      return;
    }

    clearMessage();
    state.actionJobId = jobId;
    renderHistory();
    try {
      if (action === 'preview' || action === 'download') {
        await openSignedAsset(jobId, action);
      } else if (action === 'social') {
        await sendToSocialFactory(jobId);
      } else {
        const body = await fetchJson(`${JOBS_URL}/${encodeURIComponent(jobId)}/${action}`, {
          method: 'POST',
          headers: headers(true),
          body: JSON.stringify({})
        });
        showMessage(body.message || `Job action ${action} completed.`);
      }
      await loadHistory({ silent: true });
    } catch (error) {
      const activeHint = error.body?.active_job_id ? ` Active job: ${error.body.active_job_id}` : '';
      showMessage(`${error.message}${activeHint}`, true);
    } finally {
      state.actionJobId = '';
      renderHistory();
    }
  }

  function buildPayload() {
    const song = selectedSong();
    return {
      song_key: els.songKey.value,
      song_context: {
        song_key: song.song_key,
        song_name: song.song_name,
        display_title: song.display_title,
        artist: song.artist,
        album_name: song.album_name,
        audio_url: song.audio_url,
        song_artwork_url: song.song_artwork_url || song.resolved_artwork_url
      },
      client_name: els.clientName.value.trim(),
      project_name: els.projectName.value.trim(),
      batch_name: els.batchName.value.trim(),
      duration_mode: els.durationMode.value,
      duration_seconds: els.durationMode.value === 'full' ? null : Number(els.durationSeconds.value || 30),
      aspect_ratio: els.aspectRatio.value,
      fps: Number(els.fps.value),
      intro_enabled: els.introEnabled.checked,
      outro_enabled: els.outroEnabled.checked,
      corner_bug_enabled: els.cornerBugEnabled.checked,
      include_artist: els.includeArtist.checked,
      include_song: els.includeSong.checked,
      include_album: els.includeAlbum.checked,
      filename_template: els.filenameTemplate.value.trim()
    };
  }

  async function createDraft(event) {
    event.preventDefault();
    clearMessage();
    if (!getToken()) {
      showMessage('Save the DEV admin token before creating a render draft.', true);
      return;
    }
    if (!els.songKey.value) {
      showMessage('Select a song.', true);
      return;
    }

    els.createDraftButton.disabled = true;
    els.createDraftButton.textContent = 'Creating…';
    try {
      const body = await fetchJson(JOBS_URL, {
        method: 'POST',
        headers: headers(true),
        body: JSON.stringify(buildPayload())
      });
      showMessage(`${body.message || 'Render draft created.'} Use Render Now in Render History.`);
      await loadHistory();
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      els.createDraftButton.disabled = false;
      els.createDraftButton.textContent = 'Create Render Draft';
    }
  }

  function saveToken() {
    const value = els.adminToken.value.trim();
    if (!value) {
      showMessage('Paste an admin token before saving.', true);
      return;
    }
    localStorage.setItem(TOKEN_STORAGE_KEY, value);
    showMessage('DEV admin token saved in this browser.');
    Promise.all([loadSongs(), loadHistory()]);
  }

  function clearToken() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    els.adminToken.value = '';
    showMessage('DEV admin token cleared.');
  }

  function bindEvents() {
    els.saveToken.addEventListener('click', saveToken);
    els.clearToken.addEventListener('click', clearToken);
    els.form.addEventListener('submit', createDraft);
    els.refreshHistory.addEventListener('click', () => loadHistory());
    els.historySearch.addEventListener('input', renderHistory);
    els.historyStatus.addEventListener('change', renderHistory);
    [
      els.songKey,
      els.durationMode,
      els.durationSeconds,
      els.aspectRatio,
      els.filenameTemplate
    ].forEach(element => element.addEventListener('input', previewFilename));
    els.durationMode.addEventListener('change', updateDurationControls);
    window.addEventListener('beforeunload', () => {
      if (state.pollTimer) window.clearTimeout(state.pollTimer);
    });
  }

  async function init() {
    const token = getToken();
    if (token) els.adminToken.value = token;
    bindEvents();
    updateDurationControls();
    await loadSongs();
    await loadHistory();
  }

  init();
})();
