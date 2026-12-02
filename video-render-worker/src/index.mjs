import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  concatenateSegments,
  generateThumbnail,
  probeDuration,
  renderFinalVideo,
  renderTimelineSegment
} from './ffmpeg.mjs';
import { buildRenderTimeline } from './timeline.mjs';
import { refreshTimelineArtwork, selectRenderArtwork } from './artwork-selection.mjs';
import { createHeartbeat, heartbeatIntervalMs, isStopWorkerError, readEcsTaskArn } from './heartbeat.mjs';

function requiredEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function stringValue(value) {
  return String(value || '').trim();
}

function safePathToken(value, fallback = 'item') {
  return stringValue(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '') || fallback;
}

function safeMetadataValue(value) {
  return stringValue(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '?')
    .slice(0, 1800);
}

function extensionForUrl(url, type = 'clip') {
  try {
    const extension = path.extname(new URL(url).pathname).toLowerCase();
    if (/^\.[a-z0-9]{2,5}$/.test(extension)) return extension;
  } catch (_) {}
  return type === 'image' ? '.jpg' : '.mp4';
}

async function apiRequest(apiBase, adminToken, pathname, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(adminToken ? { 'x-admin-token': adminToken } : {}),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}${pathname}`, {
    ...options,
    headers,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body
  });
  const text = await response.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch (_) {
    body = { error: text.slice(0, 500) };
  }
  if (!response.ok) {
    const error = new Error(body.error || `Video Factory API returned ${response.status}.`);
    error.statusCode = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

// Last state sent to the API; the heartbeat re-sends it while long steps run.
const tracker = {
  status: 'preparing',
  progress: 0,
  message: '',
  stage: 'starting',
  extra: {}
};

async function reportStatus(context, status, progressPercent, statusMessage, extra = {}) {
  const { render_recipe: renderRecipe, ...trackedExtra } = extra;
  tracker.status = status;
  tracker.progress = progressPercent;
  tracker.message = statusMessage;
  tracker.stage = stringValue(trackedExtra.stage) || status;
  tracker.extra = { ...tracker.extra, ...trackedExtra };
  delete tracker.extra.stage;
  delete tracker.extra.error_message;
  return sendStatus(context, renderRecipe ? { render_recipe: renderRecipe } : {}, trackedExtra);
}

async function sendStatus(context, recipePart = {}, extra = {}) {
  return apiRequest(
    context.apiBase,
    context.adminToken,
    `/admin/video-factory/jobs/${encodeURIComponent(context.jobId)}/status`,
    {
      method: 'POST',
      body: {
        ...tracker.extra,
        ...extra,
        status: tracker.status,
        progress_percent: tracker.progress,
        status_message: tracker.message,
        stage: tracker.stage,
        attempt_id: context.attemptId || undefined,
        task_arn: context.taskArn || undefined,
        ...recipePart
      }
    }
  );
}

async function streamDownload(url, outputPath) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(600000)
  });
  if (!response.ok || !response.body) {
    throw new Error(`Asset download failed with HTTP ${response.status}: ${url}`);
  }
  await mkdir(path.dirname(outputPath), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(outputPath));
}

async function loadArtworkFallback(context, job, recipe) {
  const recipeArtwork = stringValue(recipe?.artwork?.url || recipe?.artwork_url);
  try {
    const body = await apiRequest(
      context.contentApiBase,
      '',
      `/radio/admin/songs/${encodeURIComponent(job.song_key)}/artwork-images`,
      { method: 'GET' }
    );
    const selection = selectRenderArtwork(body?.media || body, job.aspect_ratio, recipeArtwork);
    if (selection.url) return selection;
  } catch (error) {
    console.warn('[Video Factory Worker] Optimized artwork lookup failed:', error.message);
  }

  try {
    const body = await apiRequest(context.contentApiBase, '', '/radio/songs', { method: 'GET' });
    const songs = Array.isArray(body.songs) ? body.songs : [];
    const song = songs.find(item => String(item.song_key) === String(job.song_key));
    return selectRenderArtwork({
      artwork_images: {
        '1x1': stringValue(song?.song_artwork_url || song?.resolved_artwork_url)
      }
    }, job.aspect_ratio, recipeArtwork);
  } catch (error) {
    console.warn('[Video Factory Worker] Square artwork fallback lookup failed:', error.message);
    return selectRenderArtwork({}, job.aspect_ratio, recipeArtwork);
  }
}

async function loadVisualSettings(context, job) {
  try {
    const body = await apiRequest(
      context.contentApiBase,
      '',
      `/radio/songs/${encodeURIComponent(job.song_key)}/visual-settings`,
      { method: 'GET' }
    );
    const assets = Array.isArray(body.assets) ? body.assets : [];
    const embeddedSettings = assets.find(asset => asset?.renderer_render_settings)?.renderer_render_settings || {};
    const renderSettings = body.renderer_render_settings || embeddedSettings;
    return {
      orderMode: stringValue(body.order_mode) || 'random',
      assets,
      fallback: body.fallback || {},
      renderSettings: {
        still_image_duration_seconds: Number(renderSettings?.still_image_duration_seconds) > 0 ? Number(renderSettings.still_image_duration_seconds) : 3,
        ken_burns_enabled: renderSettings?.ken_burns_enabled !== false
      },
      manualSequence: Array.isArray(body.renderer_manual_sequence) ? body.renderer_manual_sequence : []
    };
  } catch (error) {
    console.warn('[Video Factory Worker] VEC visual settings unavailable. Using artwork fallback.', error.message);
    return { orderMode: 'random', assets: [], fallback: { uses_artwork: true }, renderSettings: { still_image_duration_seconds: 3, ken_burns_enabled: true }, manualSequence: [] };
  }
}

async function uploadFile(s3Client, bucket, key, filePath, contentType, metadata = {}) {
  const fileStat = await stat(filePath);
  const safeMetadata = Object.fromEntries(
    Object.entries(metadata)
      .map(([name, value]) => [safePathToken(name, 'meta'), safeMetadataValue(value)])
      .filter(([, value]) => value)
  );

  await s3Client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: createReadStream(filePath),
    ContentType: contentType,
    ContentLength: fileStat.size,
    Metadata: safeMetadata,
    ServerSideEncryption: 'AES256'
  }));
  return fileStat.size;
}

async function main() {
  const context = {
    jobId: requiredEnv('JOB_ID'),
    apiBase: requiredEnv('VIDEO_FACTORY_API_BASE'),
    contentApiBase: requiredEnv('VIDEO_FACTORY_CONTENT_API_BASE'),
    adminToken: requiredEnv('ADMIN_TOKEN'),
    outputBucket: requiredEnv('VIDEO_FACTORY_OUTPUT_BUCKET'),
    outputPrefix: stringValue(process.env.VIDEO_FACTORY_OUTPUT_PREFIX) || 'video-factory',
    region: stringValue(process.env.AWS_REGION) || 'us-east-1',
    attemptId: stringValue(process.env.VIDEO_FACTORY_ATTEMPT_ID),
    taskArn: await readEcsTaskArn(process.env)
  };
  console.log('[Video Factory Worker] Starting', {
    jobId: context.jobId,
    attemptId: context.attemptId || '(none)',
    taskArn: context.taskArn || '(unknown)'
  });
  const heartbeat = createHeartbeat({
    intervalMs: heartbeatIntervalMs(process.env),
    send: () => sendStatus(context),
    onStop: error => {
      console.warn('[Video Factory Worker] API told this worker to stop; exiting.', error.message);
      process.exit(0);
    }
  });
  const workDir = path.join('/tmp', 'video-factory', safePathToken(context.jobId, 'job'));
  const assetsDir = path.join(workDir, 'assets');
  const segmentsDir = path.join(workDir, 'segments');
  await mkdir(assetsDir, { recursive: true });
  await mkdir(segmentsDir, { recursive: true });

  let job = null;
  let activeRecipe = null;
  try {
    await reportStatus(context, 'preparing', 2, 'Loading render job.', { stage: 'loading_job' });
    heartbeat.start();
    const jobBody = await apiRequest(
      context.apiBase,
      context.adminToken,
      `/admin/video-factory/jobs/${encodeURIComponent(context.jobId)}`,
      { method: 'GET' }
    );
    job = jobBody.job;
    if (!job) throw new Error('Video Factory job payload is missing.');

    activeRecipe = { ...(job.render_recipe || {}) };
    const audioUrl = stringValue(activeRecipe?.audio?.url);
    if (!audioUrl) throw new Error('The render recipe does not contain an audio URL.');

    const audioPath = path.join(workDir, `audio${extensionForUrl(audioUrl, 'clip')}`);
    await reportStatus(context, 'preparing', 5, 'Downloading song audio.', { stage: 'downloading_audio' });
    await streamDownload(audioUrl, audioPath);
    const audioDuration = await probeDuration(audioPath);
    const audioStart = Math.max(0, Number(activeRecipe?.audio?.start_seconds || 0));
    const availableDuration = Math.max(0, audioDuration - audioStart);
    const requestedDuration = job.duration_mode === 'full'
      ? availableDuration
      : Math.min(Number(job.duration_seconds || availableDuration), availableDuration);
    if (!Number.isFinite(requestedDuration) || requestedDuration <= 0) {
      throw new Error('The requested render duration is not available in the song audio.');
    }

    const visualSettings = await loadVisualSettings(context, job);
    const artworkSelection = await loadArtworkFallback(context, job, activeRecipe);
    const artworkUrl = artworkSelection.url;
    const frozenTimeline = Array.isArray(activeRecipe.timeline) && activeRecipe.timeline.length
      ? refreshTimelineArtwork(activeRecipe.timeline, artworkUrl)
      : [];
    const timeline = frozenTimeline.length
      ? frozenTimeline
      : buildRenderTimeline({
          total_duration_seconds: requestedDuration,
          segment_duration_seconds: Number(activeRecipe?.visuals?.segment_duration_seconds || 8),
          image_duration_seconds: Number(visualSettings.renderSettings?.still_image_duration_seconds || 3),
          ken_burns_enabled: visualSettings.renderSettings?.ken_burns_enabled !== false,
          order_mode: visualSettings.orderMode,
          seed: activeRecipe.seed,
          assets: visualSettings.assets,
          manual_sequence: visualSettings.manualSequence,
          artwork_url: artworkUrl
        });

    activeRecipe = {
      ...activeRecipe,
      duration_seconds: Math.round(requestedDuration * 1000) / 1000,
      artwork: { ...(activeRecipe.artwork || {}), ...artworkSelection, url: artworkUrl },
      visuals: {
        ...(activeRecipe.visuals || {}),
        source: 'vec-eligible-assets',
        order_mode: visualSettings.orderMode,
        eligible_asset_count: visualSettings.assets.length,
        segment_duration_seconds: Number(activeRecipe?.visuals?.segment_duration_seconds || 8),
        still_image_duration_seconds: Number(visualSettings.renderSettings?.still_image_duration_seconds || 3),
        ken_burns_enabled: visualSettings.renderSettings?.ken_burns_enabled !== false,
        frozen_at: new Date().toISOString()
      },
      timeline
    };
    await reportStatus(
      context,
      'preparing',
      10,
      `Prepared ${timeline.length} visual segments.`,
      { render_recipe: activeRecipe, stage: 'timeline_ready', segment_index: 0, segment_total: timeline.length }
    );

    const assetCache = new Map();
    const segmentPaths = [];
    for (let index = 0; index < timeline.length; index += 1) {
      const segment = timeline[index];
      let inputPath = '';
      if (segment.type !== 'color' && segment.url) {
        if (!assetCache.has(segment.url)) {
          const extension = extensionForUrl(segment.url, segment.type);
          const assetPath = path.join(
            assetsDir,
            `${safePathToken(segment.asset_id, `asset-${index}`)}${extension}`
          );
          try {
            await streamDownload(segment.url, assetPath);
            assetCache.set(segment.url, assetPath);
          } catch (error) {
            console.warn(
              `[Video Factory Worker] Asset ${segment.asset_id} failed. Using black fallback.`,
              error.message
            );
            assetCache.set(segment.url, '');
          }
        }
        inputPath = assetCache.get(segment.url) || '';
      }

      const renderSegment = inputPath
        ? segment
        : { ...segment, type: 'color', url: '' };
      const segmentPath = path.join(
        segmentsDir,
        `segment-${String(index).padStart(4, '0')}.mp4`
      );
      await renderTimelineSegment(renderSegment, {
        inputPath,
        outputPath: segmentPath,
        width: job.width,
        height: job.height,
        fps: job.fps,
        streamStderr: false
      });
      segmentPaths.push(segmentPath);

      if (index === timeline.length - 1 || index % 3 === 0) {
        const progress = 12 + Math.round(((index + 1) / timeline.length) * 60);
        await reportStatus(
          context,
          'rendering',
          progress,
          `Rendered visual segment ${index + 1} of ${timeline.length}.`,
          { stage: 'rendering_segments', segment_index: index + 1, segment_total: timeline.length }
        );
      }
    }

    const visualsPath = path.join(workDir, 'visuals-master.mp4');
    await concatenateSegments(segmentPaths, visualsPath, workDir);
    await reportStatus(
      context,
      'rendering',
      78,
      'Applying audio, overlays, branding, and metadata.',
      { stage: 'final_mux' }
    );

    const outputFilename = `${safePathToken(
      stringValue(job.output_filename).replace(/\.mp4$/i, ''),
      'stashbox-video'
    )}.mp4`;
    const outputPath = path.join(workDir, outputFilename);
    await renderFinalVideo({
      recipe: activeRecipe,
      visualsPath,
      audioPath,
      outputPath,
      totalDuration: requestedDuration,
      streamStderr: false
    });

    const thumbnailPath = path.join(
      workDir,
      `${path.basename(outputFilename, '.mp4')}.jpg`
    );
    await reportStatus(context, 'uploading', 92, 'Creating thumbnail.', { stage: 'thumbnail' });
    await generateThumbnail(outputPath, thumbnailPath, requestedDuration);
    await reportStatus(context, 'uploading', 94, 'Uploading private MP4 and thumbnail.', { stage: 'uploading' });

    const date = new Date().toISOString().slice(0, 10);
    const baseKey = [
      context.outputPrefix.replace(/^\/+|\/+$/g, ''),
      safePathToken(job.song_key, 'song'),
      date,
      safePathToken(job.id, 'job')
    ].join('/');
    const videoKey = `${baseKey}/${outputFilename}`;
    const thumbnailKey = `${baseKey}/${path.basename(thumbnailPath)}`;
    const s3Client = new S3Client({ region: context.region });
    const metadata = {
      job_id: job.id,
      batch_id: job.batch_id,
      song_key: job.song_key,
      artist: job.artist,
      title: job.song_title,
      album: job.album_name,
      aspect_ratio: job.aspect_ratio,
      render_seed: activeRecipe.seed,
      source: 'stashbox-radio-video-factory'
    };
    const fileSize = await uploadFile(
      s3Client,
      context.outputBucket,
      videoKey,
      outputPath,
      'video/mp4',
      metadata
    );
    await uploadFile(
      s3Client,
      context.outputBucket,
      thumbnailKey,
      thumbnailPath,
      'image/jpeg',
      metadata
    );

    await apiRequest(
      context.apiBase,
      context.adminToken,
      `/admin/video-factory/jobs/${encodeURIComponent(context.jobId)}/complete`,
      {
        method: 'POST',
        body: {
          s3_bucket: context.outputBucket,
          s3_key: videoKey,
          thumbnail_s3_key: thumbnailKey,
          file_size_bytes: fileSize,
          duration_seconds: requestedDuration,
          width: job.width,
          height: job.height,
          metadata,
          attempt_id: context.attemptId || undefined,
          render_recipe: activeRecipe
        }
      }
    );
    console.log('[Video Factory Worker] Render completed', {
      jobId: job.id,
      videoKey
    });
    heartbeat.stop();
  } catch (error) {
    heartbeat.stop();
    if (isStopWorkerError(error)) {
      console.warn('[Video Factory Worker] API told this worker to stop; exiting without overwriting the job.', error.message);
      return;
    }
    console.error('[Video Factory Worker] Render failed', {
      jobId: context.jobId,
      message: error.message,
      stack: error.stack
    });
    try {
      await reportStatus(context, 'failed', tracker.progress || 0, 'Render failed.', {
        stage: 'failed',
        error_message: error.message,
        render_recipe: activeRecipe || job?.render_recipe || undefined
      });
    } catch (statusError) {
      console.error('[Video Factory Worker] Failed to report error status', statusError);
    }
    process.exitCode = 1;
  }
}

await main();
