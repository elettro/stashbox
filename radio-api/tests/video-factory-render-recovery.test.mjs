import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import pg from 'pg';
import {
  buildRunTaskInput,
  cancelVideoFactoryJob,
  completeVideoFactoryJob,
  describeRenderWorker,
  getStaleRenderMinutes,
  launchVideoFactoryJob,
  reconcileStaleVideoFactoryJobs,
  updateVideoFactoryWorkerStatus
} from '../video-factory/render-control.mjs';
import { ensureVideoFactoryStorage, getVideoFactoryJob } from '../video-factory/routes.mjs';

// Unit tests (no database) ---------------------------------------------------

const CONFIG = {
  cluster: 'cluster-arn',
  taskDefinition: 'task-def',
  containerName: 'video-factory-renderer',
  subnets: ['subnet-a'],
  securityGroups: ['sg-a'],
  outputBucket: 'bucket',
  apiBase: 'https://example.com/dev',
  outputPrefix: 'video-factory'
};

function ecsStub(handlers = {}) {
  const calls = [];
  return {
    calls,
    send: async command => {
      const name = command.constructor.name;
      calls.push({ name, input: command.input });
      const handler = handlers[name];
      if (!handler) throw new Error(`Unexpected ECS call ${name}`);
      return handler(command.input);
    }
  };
}

test('stale threshold is configurable and defaults to 30 minutes', () => {
  assert.equal(getStaleRenderMinutes({}), 30);
  assert.equal(getStaleRenderMinutes({ VIDEO_FACTORY_STALE_RENDER_MINUTES: '12' }), 12);
  assert.equal(getStaleRenderMinutes({ VIDEO_FACTORY_STALE_RENDER_MINUTES: 'nope' }), 30);
});

test('run task input passes the render attempt id to the worker', () => {
  const input = buildRunTaskInput({ id: 'job-1', attempt_id: 'attempt-1' }, CONFIG);
  const env = Object.fromEntries(input.overrides.containerOverrides[0].environment.map(item => [item.name, item.value]));
  assert.equal(env.VIDEO_FACTORY_ATTEMPT_ID, 'attempt-1');
});

test('worker check treats STOPPED and MISSING as gone, running and errors as not gone', async () => {
  const deps = arn => ({ ecsClient: ecsStub({ DescribeTasksCommand: () => arn }) });
  assert.equal((await describeRenderWorker('t1', deps({ tasks: [{ taskArn: 't1', lastStatus: 'STOPPED' }] }), CONFIG)).state, 'gone');
  assert.equal((await describeRenderWorker('t1', deps({ tasks: [], failures: [{ arn: 't1', reason: 'MISSING' }] }), CONFIG)).state, 'gone');
  assert.equal((await describeRenderWorker('t1', deps({ tasks: [{ taskArn: 't1', lastStatus: 'RUNNING' }] }), CONFIG)).state, 'alive');
  assert.equal((await describeRenderWorker('', deps({}), CONFIG)).state, 'unknown');
  const failing = { ecsClient: ecsStub({ DescribeTasksCommand: () => { throw new Error('AccessDenied'); } }) };
  assert.equal((await describeRenderWorker('t1', failing, CONFIG)).state, 'unknown');
});

// Database tests --------------------------------------------------------------
// Run against a disposable Postgres by setting VIDEO_FACTORY_TEST_DATABASE_URL.

const DATABASE_URL = process.env.VIDEO_FACTORY_TEST_DATABASE_URL || '';
const dbTest = DATABASE_URL ? test : test.skip;
const SCHEMA = 'vf_recovery_test';
const qname = table => `${SCHEMA}.${table}`;
let client;

before(async () => {
  if (!DATABASE_URL) return;
  client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
});

after(async () => {
  if (!client) return;
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

beforeEach(async () => {
  if (!client) return;
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
  await ensureVideoFactoryStorage({ client, qname });
});

async function insertJob({ id, status, runtime = {}, updatedAgo = '0 seconds', batchStatus = status }) {
  const batchId = `batch-${id}`;
  await client.query(
    `INSERT INTO ${qname('video_render_batches')} (id, batch_name, song_key, status) VALUES ($1, 'b', 'song', $2)`,
    [batchId, batchStatus]
  );
  // Microsecond timestamps reproduce the precision mismatch that broke PR #1135.
  await client.query(
    `INSERT INTO ${qname('video_render_jobs')}
       (id, batch_id, song_key, status, filename_template, output_filename, render_recipe, updated_at)
     VALUES ($1, $2, 'song', $3, 'x', 'x.mp4', $4::jsonb,
             now() - $5::interval + interval '123 microseconds')`,
    [id, batchId, status, JSON.stringify({ seed: 7, runtime }), updatedAgo]
  );
}

async function row(id) {
  const result = await client.query(
    `SELECT j.status, j.error_message, j.render_recipe, j.completed_at, b.status AS batch_status
     FROM ${qname('video_render_jobs')} j JOIN ${qname('video_render_batches')} b ON b.id = j.batch_id
     WHERE j.id = $1`,
    [id]
  );
  return result.rows[0];
}

const deps = (extra = {}) => ({ client, qname, renderConfig: CONFIG, env: {}, ...extra });
const missing = arn => ({ DescribeTasksCommand: () => ({ tasks: [], failures: [{ arn, reason: 'MISSING' }] }) });

dbTest('stale render with a vanished worker is recovered, batch updated, history kept', async () => {
  await insertJob({ id: 'old', status: 'rendering', runtime: { ecs_task_arn: 'arn-old', progress_percent: 23 }, updatedAgo: '57 days' });
  const summary = await reconcileStaleVideoFactoryJobs(deps({ ecsClient: ecsStub(missing('arn-old')) }));
  assert.equal(summary.recovered.length, 1);
  const job = await row('old');
  assert.equal(job.status, 'failed');
  assert.equal(job.batch_status, 'failed');
  assert.match(job.error_message, /Abandoned render/);
  assert.equal(job.render_recipe.seed, 7);
  assert.equal(job.render_recipe.runtime.progress_percent, 23);
  assert.equal(job.render_recipe.runtime.ecs_task_arn, 'arn-old');
  assert.equal(job.render_recipe.runtime.recovery.ecs_last_status, 'MISSING');
  assert.ok(job.render_recipe.runtime.recovered_at);
});

dbTest('stale render whose worker is still running is left alone', async () => {
  await insertJob({ id: 'live', status: 'rendering', runtime: { ecs_task_arn: 'arn-live' }, updatedAgo: '2 hours' });
  const ecs = ecsStub({ DescribeTasksCommand: () => ({ tasks: [{ taskArn: 'arn-live', lastStatus: 'RUNNING' }] }) });
  const summary = await reconcileStaleVideoFactoryJobs(deps({ ecsClient: ecs }));
  assert.equal(summary.recovered.length, 0);
  assert.equal((await row('live')).status, 'rendering');
});

dbTest('stale render without a task ARN or with ECS errors is not released', async () => {
  await insertJob({ id: 'noarn', status: 'rendering', updatedAgo: '2 hours' });
  await insertJob({ id: 'err', status: 'rendering', runtime: { ecs_task_arn: 'arn-err' }, updatedAgo: '2 hours' });
  const ecs = ecsStub({ DescribeTasksCommand: () => { throw new Error('AccessDenied'); } });
  const summary = await reconcileStaleVideoFactoryJobs(deps({ ecsClient: ecs }));
  assert.equal(summary.recovered.length, 0);
  assert.equal((await row('noarn')).status, 'rendering');
  assert.equal((await row('err')).status, 'rendering');
});

dbTest('recent renders are not checked at all', async () => {
  await insertJob({ id: 'fresh', status: 'rendering', runtime: { ecs_task_arn: 'arn-fresh' }, updatedAgo: '5 minutes' });
  const ecs = ecsStub({});
  const summary = await reconcileStaleVideoFactoryJobs(deps({ ecsClient: ecs }));
  assert.equal(summary.checked, 0);
  assert.equal(ecs.calls.length, 0);
});

dbTest('cancel succeeds when ECS no longer knows the task', async () => {
  await insertJob({ id: 'gone', status: 'rendering', runtime: { ecs_task_arn: 'arn-gone' }, updatedAgo: '40 days' });
  const ecs = ecsStub({
    StopTaskCommand: () => {
      const error = new Error('The referenced task was not found.');
      error.name = 'InvalidParameterException';
      throw error;
    }
  });
  const result = await cancelVideoFactoryJob('gone', deps({ ecsClient: ecs, getVideoFactoryJob }));
  assert.equal(result.statusCode, 200);
  const job = await row('gone');
  assert.equal(job.status, 'cancelled');
  assert.equal(job.batch_status, 'cancelled');
  assert.equal(job.render_recipe.runtime.cancel.ecs_last_status, 'MISSING');
});

dbTest('cancel refuses to release the lock when the worker cannot be stopped and is still alive', async () => {
  await insertJob({ id: 'stuck', status: 'rendering', runtime: { ecs_task_arn: 'arn-stuck' } });
  const ecs = ecsStub({
    StopTaskCommand: () => { throw new Error('AccessDenied'); },
    DescribeTasksCommand: () => ({ tasks: [{ taskArn: 'arn-stuck', lastStatus: 'RUNNING' }] })
  });
  const result = await cancelVideoFactoryJob('stuck', deps({ ecsClient: ecs }));
  assert.equal(result.statusCode, 502);
  assert.equal((await row('stuck')).status, 'rendering');
});

dbTest('a late worker update cannot revive a cancelled render', async () => {
  await insertJob({ id: 'c', status: 'cancelled', runtime: { attempt_id: 'a1', cancelled_at: 'x' } });
  const result = await updateVideoFactoryWorkerStatus('c', { status: 'rendering', progress_percent: 23, attempt_id: 'a1' }, { client, qname });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.stop_worker, true);
  assert.equal((await row('c')).status, 'cancelled');
});

dbTest('a worker from an older attempt cannot update or complete the newer attempt', async () => {
  await insertJob({ id: 'n', status: 'rendering', runtime: { attempt_id: 'new', ecs_task_arn: 'arn-new', progress_percent: 5 } });
  const status = await updateVideoFactoryWorkerStatus('n', { status: 'uploading', progress_percent: 95, attempt_id: 'old' }, { client, qname });
  assert.equal(status.statusCode, 409);
  const done = await completeVideoFactoryJob('n', { s3_bucket: 'bucket', s3_key: 'k.mp4', attempt_id: 'old' }, { client, qname, env: {} });
  assert.equal(done.statusCode, 409);
  const job = await row('n');
  assert.equal(job.status, 'rendering');
  assert.equal(job.render_recipe.runtime.progress_percent, 5);
});

dbTest('worker updates keep the task ARN and attempt id even when they send a recipe', async () => {
  await insertJob({ id: 'w', status: 'preparing', runtime: { attempt_id: 'a1', ecs_task_arn: 'arn-w' } });
  const result = await updateVideoFactoryWorkerStatus('w', {
    status: 'preparing',
    progress_percent: 10,
    attempt_id: 'a1',
    stage: 'timeline',
    render_recipe: { seed: 9, timeline: [1, 2], runtime: { ecs_task_arn: '', attempt_id: 'bogus' } }
  }, { client, qname });
  assert.equal(result.statusCode, 200);
  const job = await row('w');
  assert.equal(job.render_recipe.seed, 9);
  assert.deepEqual(job.render_recipe.timeline, [1, 2]);
  assert.equal(job.render_recipe.runtime.ecs_task_arn, 'arn-w');
  assert.equal(job.render_recipe.runtime.attempt_id, 'a1');
  assert.equal(job.render_recipe.runtime.stage, 'timeline');
  assert.ok(job.render_recipe.runtime.heartbeat_at);
  assert.ok(job.render_recipe.runtime.last_progress_at);
});

dbTest('the current attempt completes normally and records the output', async () => {
  await insertJob({ id: 'ok', status: 'uploading', runtime: { attempt_id: 'a1', ecs_task_arn: 'arn-ok' } });
  const result = await completeVideoFactoryJob('ok', { s3_bucket: 'bucket', s3_key: 'k.mp4', attempt_id: 'a1', width: 1080, height: 1920 }, { client, qname, env: {} });
  assert.equal(result.statusCode, 200);
  const job = await row('ok');
  assert.equal(job.status, 'completed');
  assert.equal(job.batch_status, 'completed');
  assert.equal(job.render_recipe.runtime.progress_percent, 100);
  const outputs = await client.query(`SELECT count(*)::int AS n FROM ${qname('video_render_outputs')} WHERE job_id = 'ok'`);
  assert.equal(outputs.rows[0].n, 1);
});

dbTest('launch recovers the abandoned render first, then starts a new attempt with its own id', async () => {
  await insertJob({ id: 'old', status: 'rendering', runtime: { ecs_task_arn: 'arn-old' }, updatedAgo: '57 days' });
  await insertJob({ id: 'bee', status: 'draft' });
  const ecs = ecsStub({
    ...missing('arn-old'),
    RunTaskCommand: input => ({ tasks: [{ taskArn: 'arn-bee' }], failures: [], seen: input })
  });
  const result = await launchVideoFactoryJob('bee', deps({ ecsClient: ecs }));
  assert.equal(result.statusCode, 202);
  assert.equal((await row('old')).status, 'failed');
  const bee = await row('bee');
  assert.equal(bee.status, 'pending');
  assert.equal(bee.render_recipe.runtime.ecs_task_arn, 'arn-bee');
  assert.equal(bee.render_recipe.runtime.attempt_id, result.body.attempt_id);
  const runTask = ecs.calls.find(call => call.name === 'RunTaskCommand');
  const env = Object.fromEntries(runTask.input.overrides.containerOverrides[0].environment.map(item => [item.name, item.value]));
  assert.equal(env.VIDEO_FACTORY_ATTEMPT_ID, result.body.attempt_id);
});

dbTest('retry starts a fresh attempt and keeps a summary of the previous one', async () => {
  await insertJob({ id: 'r', status: 'failed', runtime: { attempt_id: 'a1', attempt_number: 1, ecs_task_arn: 'arn-1', progress_percent: 23, cancelled_at: 'x' } });
  const ecs = ecsStub({ RunTaskCommand: () => ({ tasks: [{ taskArn: 'arn-2' }], failures: [] }) });
  const result = await launchVideoFactoryJob('r', deps({ ecsClient: ecs }));
  assert.equal(result.statusCode, 202);
  const runtime = (await row('r')).render_recipe.runtime;
  assert.notEqual(runtime.attempt_id, 'a1');
  assert.equal(runtime.attempt_number, 2);
  assert.equal(runtime.progress_percent, 0);
  assert.equal(runtime.cancelled_at, undefined);
  assert.equal(runtime.previous_attempt.attempt_id, 'a1');
  assert.equal(runtime.previous_attempt.ecs_task_arn, 'arn-1');
});

dbTest('concurrent launches start exactly one render', async () => {
  await insertJob({ id: 'x1', status: 'draft' });
  await insertJob({ id: 'x2', status: 'draft' });
  const other = new pg.Client({ connectionString: DATABASE_URL });
  await other.connect();
  try {
    const ecs = ecsStub({ RunTaskCommand: input => ({ tasks: [{ taskArn: `arn-${input.overrides.containerOverrides[0].environment[0].value}` }], failures: [] }) });
    const results = await Promise.all([
      launchVideoFactoryJob('x1', deps({ ecsClient: ecs })),
      launchVideoFactoryJob('x2', { client: other, qname, renderConfig: CONFIG, env: {}, ecsClient: ecs })
    ]);
    const codes = results.map(result => result.statusCode).sort();
    assert.deepEqual(codes, [202, 409]);
  } finally {
    await other.end();
  }
});
