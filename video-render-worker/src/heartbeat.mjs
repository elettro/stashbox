// Keeps the Video Factory API informed while long steps (FFmpeg mux, uploads) run,
// independently of segment progress. The API stores each beat as heartbeat_at, so a
// live worker is never mistaken for an abandoned one.

const DEFAULT_INTERVAL_SECONDS = 30;

export function heartbeatIntervalMs(env = process.env) {
  const seconds = Number(env?.VIDEO_FACTORY_HEARTBEAT_SECONDS);
  return (Number.isFinite(seconds) && seconds >= 5 ? seconds : DEFAULT_INTERVAL_SECONDS) * 1000;
}

// The API answers 409 with stop_worker when the job was cancelled, finished, recovered,
// or relaunched as a newer attempt. The worker must stop instead of writing over it.
export function isStopWorkerError(error) {
  return Number(error?.statusCode) === 409 && error?.body?.stop_worker === true;
}

export function createHeartbeat({ send, intervalMs, onStop = () => {}, log = console } = {}) {
  if (typeof send !== 'function') throw new Error('Heartbeat requires a send function.');
  let timer = null;
  let inFlight = false;
  let stopped = false;
  let beats = 0;

  async function beat() {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      await send();
      beats += 1;
    } catch (error) {
      if (isStopWorkerError(error)) {
        stop();
        onStop(error);
      } else {
        log.warn?.('[Video Factory Worker] Heartbeat failed; will retry.', error?.message);
      }
    } finally {
      inFlight = false;
    }
  }

  function start() {
    if (timer || stopped) return;
    timer = setInterval(beat, intervalMs);
    timer.unref?.();
  }

  function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, beat, get beats() { return beats; }, get stopped() { return stopped; } };
}

// Reads this task's ARN from the ECS task metadata endpoint (Fargate). Best effort.
export async function readEcsTaskArn(env = process.env, fetchImpl = fetch) {
  const base = String(env?.ECS_CONTAINER_METADATA_URI_V4 || '').trim();
  if (!base) return '';
  try {
    const response = await fetchImpl(`${base}/task`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return '';
    const body = await response.json();
    return String(body?.TaskARN || '').trim();
  } catch (_) {
    return '';
  }
}
