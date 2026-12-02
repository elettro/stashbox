import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeartbeat, heartbeatIntervalMs, isStopWorkerError, readEcsTaskArn } from '../src/heartbeat.mjs';

const quietLog = { warn: () => {} };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('heartbeat interval defaults to 30s and ignores values under 5s', () => {
  assert.equal(heartbeatIntervalMs({}), 30000);
  assert.equal(heartbeatIntervalMs({ VIDEO_FACTORY_HEARTBEAT_SECONDS: '15' }), 15000);
  assert.equal(heartbeatIntervalMs({ VIDEO_FACTORY_HEARTBEAT_SECONDS: '1' }), 30000);
});

test('heartbeat keeps sending on a timer while a long step runs', async () => {
  let sent = 0;
  const heartbeat = createHeartbeat({ intervalMs: 20, send: async () => { sent += 1; }, log: quietLog });
  heartbeat.start();
  await wait(110);
  heartbeat.stop();
  const after = sent;
  assert.ok(after >= 3, `expected several beats, got ${after}`);
  await wait(60);
  assert.equal(sent, after, 'no beats after stop');
});

test('heartbeat survives transient API errors', async () => {
  let calls = 0;
  const heartbeat = createHeartbeat({
    intervalMs: 15,
    send: async () => { calls += 1; if (calls === 1) throw new Error('timeout'); },
    log: quietLog
  });
  heartbeat.start();
  await wait(80);
  heartbeat.stop();
  assert.ok(heartbeat.beats >= 1);
});

test('heartbeat stops and signals when the API says the worker must stop', async () => {
  let stopped = null;
  const error = Object.assign(new Error('The render job was cancelled.'), { statusCode: 409, body: { stop_worker: true } });
  const heartbeat = createHeartbeat({ intervalMs: 15, send: async () => { throw error; }, onStop: e => { stopped = e; }, log: quietLog });
  heartbeat.start();
  await wait(60);
  assert.equal(stopped, error);
  assert.equal(heartbeat.stopped, true);
});

test('only a 409 with stop_worker counts as a stop signal', () => {
  assert.equal(isStopWorkerError({ statusCode: 409, body: { stop_worker: true } }), true);
  assert.equal(isStopWorkerError({ statusCode: 409, body: {} }), false);
  assert.equal(isStopWorkerError({ statusCode: 500, body: { stop_worker: true } }), false);
});

test('task ARN comes from the ECS metadata endpoint when available', async () => {
  const fetchImpl = async url => ({ ok: true, json: async () => ({ TaskARN: `arn-from-${url}` }) });
  assert.equal(await readEcsTaskArn({ ECS_CONTAINER_METADATA_URI_V4: 'http://meta' }, fetchImpl), 'arn-from-http://meta/task');
  assert.equal(await readEcsTaskArn({}, fetchImpl), '');
  assert.equal(await readEcsTaskArn({ ECS_CONTAINER_METADATA_URI_V4: 'http://meta' }, async () => { throw new Error('x'); }), '');
});
