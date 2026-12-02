import crypto from 'node:crypto';
import {
  DescribeClustersCommand,
  DescribeTaskDefinitionCommand,
  DescribeTasksCommand,
  ECSClient,
  RunTaskCommand,
  StopTaskCommand
} from '@aws-sdk/client-ecs';
import {
  GetObjectCommand,
  HeadBucketCommand,
  S3Client
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getVideoFactoryJob } from './routes.mjs';

const ACTIVE_STATUSES = new Set(['pending', 'preparing', 'rendering', 'uploading']);
const LAUNCHABLE_STATUSES = new Set(['draft', 'failed', 'cancelled']);
const WORKER_STATUSES = new Set(['preparing', 'rendering', 'uploading', 'failed']);

function stringValue(value) {
  return String(value || '').trim();
}

function csvValues(value) {
  return String(value || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function clampProgress(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function requiredConfig(name, value) {
  const normalized = stringValue(value);
  if (!normalized) {
    const error = new Error(`Video Factory render infrastructure is not configured: ${name}.`);
    error.statusCode = 503;
    throw error;
  }
  return normalized;
}

export function getRenderInfrastructureConfig(env = process.env) {
  const subnets = csvValues(requiredConfig('VIDEO_FACTORY_ECS_SUBNETS', env.VIDEO_FACTORY_ECS_SUBNETS));
  const securityGroups = csvValues(requiredConfig('VIDEO_FACTORY_ECS_SECURITY_GROUPS', env.VIDEO_FACTORY_ECS_SECURITY_GROUPS));
  if (!subnets.length) {
    const error = new Error('Video Factory render infrastructure is not configured: VIDEO_FACTORY_ECS_SUBNETS.');
    error.statusCode = 503;
    throw error;
  }
  if (!securityGroups.length) {
    const error = new Error('Video Factory render infrastructure is not configured: VIDEO_FACTORY_ECS_SECURITY_GROUPS.');
    error.statusCode = 503;
    throw error;
  }

  return {
    cluster: requiredConfig('VIDEO_FACTORY_ECS_CLUSTER', env.VIDEO_FACTORY_ECS_CLUSTER),
    taskDefinition: requiredConfig('VIDEO_FACTORY_ECS_TASK_DEFINITION', env.VIDEO_FACTORY_ECS_TASK_DEFINITION),
    containerName: stringValue(env.VIDEO_FACTORY_ECS_CONTAINER_NAME) || 'video-factory-renderer',
    subnets,
    securityGroups,
    outputBucket: requiredConfig('VIDEO_FACTORY_RENDER_BUCKET', env.VIDEO_FACTORY_RENDER_BUCKET),
    apiBase: requiredConfig('VIDEO_FACTORY_API_BASE', env.VIDEO_FACTORY_API_BASE),
    outputPrefix: stringValue(env.VIDEO_FACTORY_OUTPUT_PREFIX) || 'video-factory'
  };
}

export function buildRunTaskInput(job, config) {
  if (!job?.id) throw new Error('Video Factory job ID is required.');
  if (!config?.subnets?.length) throw new Error('At least one ECS subnet is required.');
  if (!config?.securityGroups?.length) throw new Error('At least one ECS security group is required.');

  return {
    cluster: config.cluster,
    taskDefinition: config.taskDefinition,
    launchType: 'FARGATE',
    count: 1,
    platformVersion: 'LATEST',
    networkConfiguration: {
      awsvpcConfiguration: {
        subnets: config.subnets,
        securityGroups: config.securityGroups,
        assignPublicIp: 'ENABLED'
      }
    },
    overrides: {
      containerOverrides: [
        {
          name: config.containerName,
          environment: [
            { name: 'JOB_ID', value: job.id },
            { name: 'VIDEO_FACTORY_ATTEMPT_ID', value: stringValue(job.attempt_id) },
            { name: 'VIDEO_FACTORY_API_BASE', value: config.apiBase },
            { name: 'VIDEO_FACTORY_OUTPUT_BUCKET', value: config.outputBucket },
            { name: 'VIDEO_FACTORY_OUTPUT_PREFIX', value: config.outputPrefix }
          ]
        }
      ]
    },
    tags: [
      { key: 'Application', value: 'StashboxRadioVideoFactory' },
      { key: 'Environment', value: 'dev' },
      { key: 'VideoFactoryJobId', value: job.id }
    ],
    enableECSManagedTags: true,
    propagateTags: 'TASK_DEFINITION'
  };
}

export async function checkVideoFactoryInfrastructure(dependencies = {}) {
  const config = dependencies.renderConfig || getRenderInfrastructureConfig(dependencies.env || process.env);
  const region = stringValue(dependencies.env?.AWS_REGION || process.env.AWS_REGION) || 'us-east-1';
  const ecsClient = dependencies.ecsClient || new ECSClient({ region });
  const s3Client = dependencies.s3Client || new S3Client({ region });

  const [clusterResult, taskResult] = await Promise.all([
    ecsClient.send(new DescribeClustersCommand({ clusters: [config.cluster] })),
    ecsClient.send(new DescribeTaskDefinitionCommand({ taskDefinition: config.taskDefinition })),
    s3Client.send(new HeadBucketCommand({ Bucket: config.outputBucket }))
  ]);

  const clusterFailure = clusterResult.failures?.[0];
  const cluster = clusterResult.clusters?.[0];
  if (clusterFailure || !cluster) {
    const error = new Error(clusterFailure?.reason || 'Video Factory ECS cluster was not found.');
    error.statusCode = 503;
    throw error;
  }
  if (!taskResult.taskDefinition?.taskDefinitionArn) {
    const error = new Error('Video Factory ECS task definition was not found.');
    error.statusCode = 503;
    throw error;
  }

  return {
    success: true,
    configured: true,
    region,
    cluster_arn: cluster.clusterArn,
    cluster_status: cluster.status,
    registered_container_instances: cluster.registeredContainerInstancesCount || 0,
    running_tasks: cluster.runningTasksCount || 0,
    pending_tasks: cluster.pendingTasksCount || 0,
    task_definition_arn: taskResult.taskDefinition.taskDefinitionArn,
    task_cpu: taskResult.taskDefinition.cpu,
    task_memory: taskResult.taskDefinition.memory,
    output_bucket: config.outputBucket,
    container_name: config.containerName,
    concurrency: 1
  };
}

const DEFAULT_STALE_RENDER_MINUTES = 30;
const ACTIVE_STATUS_LIST = Array.from(ACTIVE_STATUSES);

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function getStaleRenderMinutes(env = process.env) {
  return positiveNumber(env?.VIDEO_FACTORY_STALE_RENDER_MINUTES, DEFAULT_STALE_RENDER_MINUTES);
}

function ecsClientFor(dependencies) {
  return dependencies.ecsClient
    || new ECSClient({ region: stringValue(dependencies.env?.AWS_REGION || process.env.AWS_REGION) || 'us-east-1' });
}

function isTaskNotFoundError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`;
  return /InvalidParameter/i.test(text) && /not found|does not exist|referenced task/i.test(text);
}

// Asks ECS what happened to a worker. Returns { state: 'gone' | 'alive' | 'unknown', ... }.
// 'gone' means ECS positively reports the task STOPPED or MISSING; anything else is not 'gone'.
export async function describeRenderWorker(taskArn, dependencies, config) {
  const arn = stringValue(taskArn);
  if (!arn) return { state: 'unknown', reason: 'no_task_arn' };
  let result;
  try {
    result = await ecsClientFor(dependencies).send(new DescribeTasksCommand({ cluster: config.cluster, tasks: [arn] }));
  } catch (error) {
    return { state: 'unknown', reason: 'describe_failed', error: error.message };
  }
  const task = result.tasks?.find(item => item.taskArn === arn);
  if (task) {
    if (task.lastStatus === 'STOPPED') {
      return {
        state: 'gone',
        ecs_last_status: 'STOPPED',
        stopped_reason: stringValue(task.stoppedReason),
        stopped_at: task.stoppedAt ? new Date(task.stoppedAt).toISOString() : ''
      };
    }
    return { state: 'alive', ecs_last_status: stringValue(task.lastStatus), desired_status: stringValue(task.desiredStatus) };
  }
  const missing = result.failures?.some(failure => failure.arn === arn && failure.reason === 'MISSING');
  if (missing) return { state: 'gone', ecs_last_status: 'MISSING' };
  return { state: 'unknown', reason: 'no_task_or_failure_returned' };
}

// Marks render jobs failed when they have had no update for the stale threshold AND
// ECS confirms their worker is stopped or no longer exists. Jobs with no task ARN, or
// whose worker cannot be verified, are left alone (fail closed) and reported as skipped.
export async function reconcileStaleVideoFactoryJobs(dependencies = {}) {
  const { client, qname } = dependencies;
  const env = dependencies.env || process.env;
  const staleMinutes = getStaleRenderMinutes(env);
  const summary = { checked: 0, recovered: [], skipped: [] };

  const candidates = await client.query(
    `SELECT id, batch_id, status, render_recipe FROM ${qname('video_render_jobs')}
     WHERE status = ANY($1::text[])
       AND updated_at < now() - make_interval(secs => $2::double precision)`,
    [ACTIVE_STATUS_LIST, staleMinutes * 60]
  );
  if (!candidates.rowCount) return summary;

  let config;
  try {
    config = dependencies.renderConfig || getRenderInfrastructureConfig(env);
  } catch (error) {
    console.warn('[Video Factory reconciliation] render infrastructure is not configured', error.message);
    summary.skipped = candidates.rows.map(job => ({ job_id: job.id, reason: 'not_configured' }));
    return summary;
  }

  for (const job of candidates.rows) {
    summary.checked += 1;
    const arn = stringValue(job.render_recipe?.runtime?.ecs_task_arn);
    const worker = await describeRenderWorker(arn, dependencies, config);
    if (worker.state !== 'gone') {
      summary.skipped.push({ job_id: job.id, reason: worker.reason || `worker_${worker.state}`, ecs_last_status: worker.ecs_last_status || '' });
      continue;
    }

    const recoveredAt = new Date().toISOString();
    const message = 'Abandoned render: the ECS worker stopped or no longer exists. Retry to render again.';
    const recovery = {
      reason: 'stale_render_worker_gone',
      recovered_at: recoveredAt,
      previous_status: job.status,
      stale_after_minutes: staleMinutes,
      ecs_task_arn: arn,
      ecs_last_status: worker.ecs_last_status,
      ecs_stopped_reason: worker.stopped_reason || '',
      ecs_stopped_at: worker.stopped_at || ''
    };
    // Re-check status and staleness inside the UPDATE so a worker that reported in
    // since the SELECT is never overwritten. (Comparing updated_at for equality does
    // not work: Postgres keeps microseconds, JavaScript Dates keep milliseconds.)
    const result = await client.query(
      `WITH recovered AS (
         UPDATE ${qname('video_render_jobs')}
         SET status = 'failed',
             error_message = $2,
             render_recipe = jsonb_set(
               COALESCE(render_recipe, '{}'::jsonb),
               '{runtime}',
               COALESCE(render_recipe->'runtime', '{}'::jsonb) || $3::jsonb,
               true
             ),
             completed_at = now(),
             updated_at = now()
         WHERE id = $1
           AND status = $4
           AND updated_at < now() - make_interval(secs => $5::double precision)
         RETURNING batch_id
       ), batch AS (
         UPDATE ${qname('video_render_batches')} SET status = 'failed', updated_at = now()
         WHERE id IN (SELECT batch_id FROM recovered)
       )
       SELECT count(*)::int AS recovered FROM recovered`,
      [
        job.id,
        message,
        JSON.stringify({ status_message: message, recovered_at: recoveredAt, recovery, updated_at: recoveredAt }),
        job.status,
        staleMinutes * 60
      ]
    );
    if (Number(result.rows?.[0]?.recovered) > 0) {
      summary.recovered.push({ job_id: job.id, previous_status: job.status, ecs_last_status: worker.ecs_last_status });
    } else {
      summary.skipped.push({ job_id: job.id, reason: 'changed_during_reconciliation' });
    }
  }

  console.log('[Video Factory reconciliation]', JSON.stringify(summary));
  return summary;
}

// Reconciliation must never block history, active-job lookups or launches on its own errors.
export async function reconcileStaleVideoFactoryJobsSafely(dependencies = {}) {
  try {
    return await reconcileStaleVideoFactoryJobs(dependencies);
  } catch (error) {
    console.error('[Video Factory reconciliation] failed', error?.message, error?.stack);
    return { checked: 0, recovered: [], skipped: [], error: error?.message || 'reconciliation_failed' };
  }
}

export async function getActiveVideoFactoryJob(dependencies = {}) {
  const { client, qname } = dependencies;
  const result = await client.query(
    `SELECT j.*, b.batch_name, b.project_name, b.campaign_name, b.song_title, b.artist
     FROM ${qname('video_render_jobs')} j
     LEFT JOIN ${qname('video_render_batches')} b ON b.id = j.batch_id
     WHERE j.status = ANY($1::text[])
     ORDER BY j.created_at ASC`,
    [ACTIVE_STATUS_LIST]
  );
  return result.rows;
}

function freshAttemptRuntime(previousRuntime = {}) {
  const previous = previousRuntime || {};
  const attemptNumber = (Number(previous.attempt_number) || 0) + 1;
  const now = new Date().toISOString();
  const runtime = {
    attempt_id: crypto.randomUUID(),
    attempt_number: attemptNumber,
    progress_percent: 0,
    stage: 'launching',
    status_message: 'Waiting for the render worker.',
    launch_requested_at: now,
    ecs_task_arn: '',
    updated_at: now
  };
  if (previous.attempt_id || previous.ecs_task_arn || previous.launch_requested_at) {
    runtime.previous_attempt = {
      attempt_id: stringValue(previous.attempt_id),
      attempt_number: Number(previous.attempt_number) || attemptNumber - 1,
      ecs_task_arn: stringValue(previous.ecs_task_arn),
      progress_percent: previous.progress_percent ?? null,
      status_message: stringValue(previous.status_message),
      launch_requested_at: stringValue(previous.launch_requested_at),
      heartbeat_at: stringValue(previous.heartbeat_at),
      cancelled_at: stringValue(previous.cancelled_at),
      recovered_at: stringValue(previous.recovered_at)
    };
  }
  return runtime;
}

async function reserveJobForLaunch(jobId, { client, qname }) {
  await client.query('BEGIN');
  try {
    // Serialize every launch so two requests cannot both see "no active render".
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [qname('video_render_jobs')]);
    const jobResult = await client.query(
      `SELECT * FROM ${qname('video_render_jobs')} WHERE id = $1 FOR UPDATE`,
      [jobId]
    );
    if (!jobResult.rowCount) {
      await client.query('ROLLBACK');
      return { statusCode: 404, error: 'Video Factory job not found.' };
    }

    const job = jobResult.rows[0];
    if (!LAUNCHABLE_STATUSES.has(job.status)) {
      await client.query('ROLLBACK');
      return { statusCode: 409, error: `Job cannot start from status ${job.status}.` };
    }

    const activeResult = await client.query(
      `SELECT id, status FROM ${qname('video_render_jobs')}
       WHERE id <> $1 AND status = ANY($2::text[])
       ORDER BY created_at ASC
       LIMIT 1`,
      [jobId, ACTIVE_STATUS_LIST]
    );
    if (activeResult.rowCount) {
      await client.query('ROLLBACK');
      return {
        statusCode: 409,
        error: `Another render is active (${activeResult.rows[0].status}). Complete or cancel it first.`,
        active_job_id: activeResult.rows[0].id
      };
    }

    const recipe = { ...(job.render_recipe || {}), runtime: freshAttemptRuntime(job.render_recipe?.runtime) };

    await client.query(
      `UPDATE ${qname('video_render_jobs')}
       SET status = 'pending',
           render_recipe = $2::jsonb,
           error_message = NULL,
           started_at = now(),
           completed_at = NULL,
           updated_at = now()
       WHERE id = $1`,
      [jobId, JSON.stringify(recipe)]
    );
    await client.query(
      `UPDATE ${qname('video_render_batches')}
       SET status = 'pending', updated_at = now()
       WHERE id = $1`,
      [job.batch_id]
    );
    await client.query('COMMIT');
    return { job: { ...job, status: 'pending', render_recipe: recipe } };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

// Merges runtime fields into the stored recipe in SQL, scoped to one attempt, so it
// never overwrites fields a worker wrote concurrently.
async function patchAttemptRuntime(jobId, attemptId, patch, { client, qname }) {
  return client.query(
    `UPDATE ${qname('video_render_jobs')}
     SET render_recipe = jsonb_set(
           COALESCE(render_recipe, '{}'::jsonb),
           '{runtime}',
           COALESCE(render_recipe->'runtime', '{}'::jsonb) || $3::jsonb,
           true
         ),
         updated_at = now()
     WHERE id = $1 AND COALESCE(render_recipe #>> '{runtime,attempt_id}', '') = $2`,
    [jobId, attemptId, JSON.stringify({ ...patch, updated_at: new Date().toISOString() })]
  );
}

export async function launchVideoFactoryJob(jobId, dependencies = {}) {
  const config = dependencies.renderConfig || getRenderInfrastructureConfig(dependencies.env || process.env);
  await reconcileStaleVideoFactoryJobsSafely(dependencies);
  const reservation = await reserveJobForLaunch(jobId, dependencies);
  if (reservation.error) return reservation;

  const attemptId = reservation.job.render_recipe.runtime.attempt_id;
  const input = buildRunTaskInput({ id: jobId, attempt_id: attemptId }, config);
  const ecsClient = ecsClientFor(dependencies);

  try {
    const result = await ecsClient.send(new RunTaskCommand(input));
    const failure = Array.isArray(result.failures) && result.failures.length ? result.failures[0] : null;
    const taskArn = stringValue(result.tasks?.[0]?.taskArn);
    if (failure || !taskArn) {
      throw new Error(failure?.reason || failure?.detail || 'ECS did not return a render task ARN.');
    }

    await patchAttemptRuntime(jobId, attemptId, {
      ecs_task_arn: taskArn,
      stage: 'launched',
      status_message: 'Render worker launched.',
      launched_at: new Date().toISOString()
    }, dependencies);

    return {
      statusCode: 202,
      body: {
        success: true,
        message: 'Video Factory render started.',
        job_id: jobId,
        attempt_id: attemptId,
        status: 'pending',
        task_arn: taskArn
      }
    };
  } catch (error) {
    const patch = JSON.stringify({
      progress_percent: 0,
      stage: 'launch_failed',
      status_message: 'Render worker launch failed.',
      launch_error: error.message,
      updated_at: new Date().toISOString()
    });
    await dependencies.client.query(
      `WITH failed AS (
         UPDATE ${dependencies.qname('video_render_jobs')}
         SET status = 'failed',
             render_recipe = jsonb_set(COALESCE(render_recipe, '{}'::jsonb), '{runtime}',
               COALESCE(render_recipe->'runtime', '{}'::jsonb) || $3::jsonb, true),
             error_message = $4, completed_at = now(), updated_at = now()
         WHERE id = $1 AND COALESCE(render_recipe #>> '{runtime,attempt_id}', '') = $2
           AND status = ANY($5::text[])
         RETURNING batch_id
       )
       UPDATE ${dependencies.qname('video_render_batches')}
       SET status = 'failed', updated_at = now()
       WHERE id IN (SELECT batch_id FROM failed)`,
      [jobId, attemptId, patch, error.message, ACTIVE_STATUS_LIST]
    );
    error.statusCode = error.statusCode || 502;
    throw error;
  }
}

function workerAttemptId(input = {}) {
  return stringValue(input.attempt_id || input.attemptId);
}

function lateCallbackResponse(current, attemptId) {
  const storedAttempt = stringValue(current?.render_recipe?.runtime?.attempt_id);
  if (current && ['cancelled', 'completed', 'failed', 'archived', 'draft'].includes(current.status)) {
    return {
      statusCode: 409,
      body: {
        success: false,
        stop_worker: true,
        error: current.status === 'cancelled' ? 'The render job was cancelled.' : `The render job is ${current.status}.`
      }
    };
  }
  if (attemptId && storedAttempt && attemptId !== storedAttempt) {
    return {
      statusCode: 409,
      body: { success: false, stop_worker: true, error: 'This worker belongs to an older render attempt.' }
    };
  }
  return { statusCode: 409, body: { success: false, stop_worker: true, error: 'The render job is no longer active.' } };
}

export async function updateVideoFactoryWorkerStatus(jobId, input = {}, { client, qname }) {
  const status = stringValue(input.status).toLowerCase();
  if (!WORKER_STATUSES.has(status)) {
    return { statusCode: 400, body: { success: false, error: 'Unsupported worker status.' } };
  }

  const current = await getVideoFactoryJob(jobId, { client, qname });
  if (!current) return { statusCode: 404, body: { success: false, error: 'Video Factory job not found.' } };
  const attemptId = workerAttemptId(input);
  if (!ACTIVE_STATUSES.has(current.status)) return lateCallbackResponse(current, attemptId);

  const currentRuntime = current.render_recipe?.runtime || {};
  const progress = clampProgress(input.progress_percent ?? input.progressPercent);
  const statusMessage = stringValue(input.status_message || input.statusMessage);
  const now = new Date().toISOString();
  const runtimePatch = {
    status_message: statusMessage || currentRuntime.status_message || status,
    stage: stringValue(input.stage) || status,
    heartbeat_at: now,
    updated_at: now
  };
  if (progress !== null) {
    runtimePatch.progress_percent = progress;
    if (progress !== Number(currentRuntime.progress_percent)) runtimePatch.last_progress_at = now;
  }
  for (const [source, target] of [
    ['segment_index', 'segment_index'],
    ['segment_total', 'segment_total'],
    ['eta_seconds', 'eta_seconds']
  ]) {
    const value = Number(input[source]);
    if (Number.isFinite(value) && value >= 0) runtimePatch[target] = value;
  }
  if (!currentRuntime.worker_started_at) runtimePatch.worker_started_at = now;
  const reportedArn = stringValue(input.task_arn || input.taskArn);
  if (reportedArn && !stringValue(currentRuntime.ecs_task_arn)) runtimePatch.ecs_task_arn = reportedArn;

  // A worker may send a new recipe (timeline, durations). Server-owned runtime fields
  // (attempt id, task ARN, launch times) always come from the database, never the worker.
  const suppliedRecipe = input.render_recipe && typeof input.render_recipe === 'object' && !Array.isArray(input.render_recipe)
    ? { ...input.render_recipe }
    : null;
  if (suppliedRecipe) delete suppliedRecipe.runtime;
  const errorMessage = status === 'failed'
    ? stringValue(input.error_message || input.errorMessage || statusMessage || 'Render failed.')
    : null;

  const result = await client.query(
    `WITH updated AS (
       UPDATE ${qname('video_render_jobs')}
       SET status = $2,
           render_recipe = jsonb_set(
             CASE WHEN $6::jsonb IS NULL THEN COALESCE(render_recipe, '{}'::jsonb)
                  ELSE $6::jsonb || jsonb_build_object('runtime', COALESCE(render_recipe->'runtime', '{}'::jsonb)) END,
             '{runtime}',
             COALESCE(render_recipe->'runtime', '{}'::jsonb) || $3::jsonb,
             true
           ),
           error_message = $4,
           completed_at = CASE WHEN $2 = 'failed' THEN now() ELSE completed_at END,
           updated_at = now()
       WHERE id = $1
         AND status = ANY($7::text[])
         AND ($5 = '' OR COALESCE(render_recipe #>> '{runtime,attempt_id}', '') IN ('', $5))
       RETURNING batch_id, render_recipe
     ), batch AS (
       UPDATE ${qname('video_render_batches')}
       SET status = $2, updated_at = now()
       WHERE id IN (SELECT batch_id FROM updated)
     )
     SELECT render_recipe FROM updated`,
    [jobId, status, JSON.stringify(runtimePatch), errorMessage, attemptId,
      suppliedRecipe ? JSON.stringify(suppliedRecipe) : null, ACTIVE_STATUS_LIST]
  );
  if (!result.rowCount) {
    const latest = await getVideoFactoryJob(jobId, { client, qname });
    return lateCallbackResponse(latest, attemptId);
  }

  const runtime = result.rows[0].render_recipe?.runtime || {};
  return {
    statusCode: 200,
    body: {
      success: true,
      job_id: jobId,
      status,
      attempt_id: stringValue(runtime.attempt_id),
      progress_percent: runtime.progress_percent ?? 0,
      status_message: runtime.status_message
    }
  };
}

export async function completeVideoFactoryJob(jobId, input = {}, { client, qname, env = process.env }) {
  const current = await getVideoFactoryJob(jobId, { client, qname });
  if (!current) return { statusCode: 404, body: { success: false, error: 'Video Factory job not found.' } };
  const attemptId = workerAttemptId(input);
  if (current.status === 'completed') {
    const existingOutput = current.outputs?.[0] || null;
    return {
      statusCode: 200,
      body: {
        success: true,
        message: 'Video Factory render was already completed.',
        job_id: jobId,
        output_id: existingOutput?.id || null,
        status: 'completed',
        idempotent: true
      }
    };
  }

  if (!ACTIVE_STATUSES.has(current.status)) return lateCallbackResponse(current, attemptId);

  const s3Bucket = stringValue(input.s3_bucket || input.s3Bucket);
  const s3Key = stringValue(input.s3_key || input.s3Key);
  const thumbnailKey = stringValue(input.thumbnail_s3_key || input.thumbnailS3Key);
  const configuredBucket = stringValue(env.VIDEO_FACTORY_RENDER_BUCKET);
  if (!s3Bucket || !s3Key) {
    return { statusCode: 400, body: { success: false, error: 's3_bucket and s3_key are required.' } };
  }
  if (configuredBucket && s3Bucket !== configuredBucket) {
    return { statusCode: 400, body: { success: false, error: 'Output bucket does not match Video Factory configuration.' } };
  }

  const metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
  const outputId = crypto.randomUUID();
  const outputUri = `s3://${s3Bucket}/${s3Key}`;
  const thumbnailUri = thumbnailKey ? `s3://${s3Bucket}/${thumbnailKey}` : null;
  const suppliedRecipe = input.render_recipe && typeof input.render_recipe === 'object' && !Array.isArray(input.render_recipe)
    ? { ...input.render_recipe }
    : null;
  if (suppliedRecipe) delete suppliedRecipe.runtime;
  const completedAt = new Date().toISOString();
  const runtimePatch = {
    progress_percent: 100,
    stage: 'completed',
    status_message: 'Render completed.',
    completed_at: completedAt,
    heartbeat_at: completedAt,
    last_progress_at: completedAt,
    updated_at: completedAt
  };

  await client.query('BEGIN');
  try {
    const claimed = await client.query(
      `UPDATE ${qname('video_render_jobs')}
       SET status = 'completed', output_url = $2, thumbnail_url = $3,
           render_recipe = jsonb_set(
             CASE WHEN $4::jsonb IS NULL THEN COALESCE(render_recipe, '{}'::jsonb)
                  ELSE $4::jsonb || jsonb_build_object('runtime', COALESCE(render_recipe->'runtime', '{}'::jsonb)) END,
             '{runtime}',
             COALESCE(render_recipe->'runtime', '{}'::jsonb) || $5::jsonb,
             true
           ),
           error_message = NULL, completed_at = now(), updated_at = now()
       WHERE id = $1
         AND status = ANY($7::text[])
         AND ($6 = '' OR COALESCE(render_recipe #>> '{runtime,attempt_id}', '') IN ('', $6))
       RETURNING id`,
      [jobId, outputUri, thumbnailUri, suppliedRecipe ? JSON.stringify(suppliedRecipe) : null,
        JSON.stringify(runtimePatch), attemptId, ACTIVE_STATUS_LIST]
    );
    if (!claimed.rowCount) {
      await client.query('ROLLBACK');
      const latest = await getVideoFactoryJob(jobId, { client, qname });
      return lateCallbackResponse(latest, attemptId);
    }
    await client.query(
      `INSERT INTO ${qname('video_render_outputs')} (
         id, job_id, output_kind, s3_bucket, s3_key, output_url, thumbnail_url,
         mime_type, file_size_bytes, duration_seconds, width, height, metadata
       ) VALUES ($1,$2,'master',$3,$4,$5,$6,'video/mp4',$7,$8,$9,$10,$11::jsonb)`,
      [
        outputId,
        jobId,
        s3Bucket,
        s3Key,
        outputUri,
        thumbnailUri,
        Number(input.file_size_bytes || input.fileSizeBytes) || null,
        Number(input.duration_seconds || input.durationSeconds) || null,
        Number(input.width) || current.width,
        Number(input.height) || current.height,
        JSON.stringify(metadata)
      ]
    );
    await client.query(
      `UPDATE ${qname('video_render_batches')}
       SET status = 'completed', updated_at = now()
       WHERE id = $1`,
      [current.batch_id]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Video Factory render completed.',
      job_id: jobId,
      output_id: outputId,
      status: 'completed'
    }
  };
}

export async function getVideoFactorySignedAsset(jobId, options = {}, dependencies = {}) {
  const { client, qname } = dependencies;
  const kind = options.kind === 'thumbnail' ? 'thumbnail' : 'video';
  const result = await client.query(
    `SELECT * FROM ${qname('video_render_outputs')}
     WHERE job_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [jobId]
  );
  if (!result.rowCount) {
    return { statusCode: 404, body: { success: false, error: 'Rendered output not found.' } };
  }

  const output = result.rows[0];
  const bucket = stringValue(output.s3_bucket);
  let key = stringValue(output.s3_key);
  if (kind === 'thumbnail') {
    const thumbnailUri = stringValue(output.thumbnail_url);
    key = thumbnailUri.startsWith(`s3://${bucket}/`) ? thumbnailUri.slice(`s3://${bucket}/`.length) : '';
  }
  if (!bucket || !key) {
    return { statusCode: 404, body: { success: false, error: `${kind} object is unavailable.` } };
  }

  const mode = options.mode === 'inline' ? 'inline' : 'attachment';
  const filename = kind === 'thumbnail'
    ? `${stringValue(output.id) || 'video-factory'}.jpg`
    : stringValue(options.filename || 'video-factory-output.mp4');
  const contentType = kind === 'thumbnail' ? 'image/jpeg' : 'video/mp4';
  const s3Client = dependencies.s3Client || new S3Client({ region: process.env.AWS_REGION || 'us-east-1' });
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentType: contentType,
    ResponseContentDisposition: `${mode}; filename="${filename.replace(/["\\]/g, '')}"`
  });
  const url = await getSignedUrl(s3Client, command, { expiresIn: 900 });
  return {
    statusCode: 200,
    body: {
      success: true,
      job_id: jobId,
      kind,
      expires_in_seconds: 900,
      url
    }
  };
}

export async function cancelVideoFactoryJob(jobId, dependencies = {}) {
  const current = await getVideoFactoryJob(jobId, dependencies);
  if (!current) return { statusCode: 404, body: { success: false, error: 'Video Factory job not found.' } };
  if (!ACTIVE_STATUSES.has(current.status)) {
    return { statusCode: 409, body: { success: false, error: `Job cannot be cancelled from status ${current.status}.` } };
  }

  const taskArn = stringValue(current.render_recipe?.runtime?.ecs_task_arn);
  const stopInfo = {};
  if (taskArn) {
    const config = dependencies.renderConfig || getRenderInfrastructureConfig(dependencies.env || process.env);
    try {
      await ecsClientFor(dependencies).send(new StopTaskCommand({
        cluster: config.cluster,
        task: taskArn,
        reason: 'Cancelled from Stashbox Radio Video Factory CMS'
      }));
      stopInfo.stop_requested = true;
    } catch (error) {
      // ECS forgets stopped tasks after a while; StopTask then fails with "task not found".
      // Only proceed when ECS confirms the worker is gone, so a live worker is never orphaned.
      const worker = isTaskNotFoundError(error)
        ? { state: 'gone', ecs_last_status: 'MISSING' }
        : await describeRenderWorker(taskArn, dependencies, config);
      if (worker.state !== 'gone') {
        console.error('[Video Factory cancel] could not stop worker', jobId, taskArn, error.message);
        return {
          statusCode: 502,
          body: {
            success: false,
            error: `Could not stop the render worker (${error.message}). The render was not cancelled; try again.`
          }
        };
      }
      stopInfo.stop_requested = false;
      stopInfo.ecs_last_status = worker.ecs_last_status;
      stopInfo.stop_task_error = error.message;
    }
  }

  const cancelledAt = new Date().toISOString();
  const patch = JSON.stringify({
    stage: 'cancelled',
    status_message: 'Render cancelled.',
    cancelled_at: cancelledAt,
    cancel: stopInfo,
    updated_at: cancelledAt
  });
  const result = await dependencies.client.query(
    `WITH cancelled AS (
       UPDATE ${dependencies.qname('video_render_jobs')}
       SET status = 'cancelled',
           render_recipe = jsonb_set(COALESCE(render_recipe, '{}'::jsonb), '{runtime}',
             COALESCE(render_recipe->'runtime', '{}'::jsonb) || $2::jsonb, true),
           completed_at = now(), updated_at = now()
       WHERE id = $1 AND status = ANY($3::text[])
       RETURNING batch_id
     ), batch AS (
       UPDATE ${dependencies.qname('video_render_batches')}
       SET status = 'cancelled', updated_at = now()
       WHERE id IN (SELECT batch_id FROM cancelled)
     )
     SELECT count(*)::int AS cancelled FROM cancelled`,
    [jobId, patch, ACTIVE_STATUS_LIST]
  );
  if (!(Number(result.rows?.[0]?.cancelled) > 0)) {
    const latest = await getVideoFactoryJob(jobId, dependencies);
    return {
      statusCode: 409,
      body: { success: false, error: `Job cannot be cancelled from status ${latest?.status || 'unknown'}.` }
    };
  }

  return {
    statusCode: 200,
    body: { success: true, message: 'Video Factory render cancelled.', job_id: jobId, status: 'cancelled' }
  };
}
