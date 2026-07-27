import type {
  ObservationCycleResult,
  ObservationCycleStatus
} from './observation-cycle.js';

export type ObservationLoopPhase = 'idle' | 'running' | 'waiting' | 'stopped';
export type ObservationLoopStatus = ObservationCycleStatus | 'failed';

export interface ObservationLoopHealth {
  attempts: number;
  completedCycles: number;
  consecutiveFailures: number;
  lastAttemptAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: ObservationLoopStatus | null;
  nextDelayMs: number | null;
  phase: ObservationLoopPhase;
  successfulCycles: number;
}

export type ObservationCycleRunner = () => Promise<ObservationCycleResult>;
export type ObservationLoopWait = (
  delayMs: number,
  signal: AbortSignal
) => Promise<void>;

export interface ObservationLoopOptions {
  clock?: () => Date;
  maximumBackoffMs: number;
  pollIntervalMs: number;
  retryBackoffMs: number;
  runCycle: ObservationCycleRunner;
  wait?: ObservationLoopWait;
}

export interface ObservationLoopController {
  health(): ObservationLoopHealth;
  start(): Promise<void>;
  stop(): Promise<void>;
}

function validDelay(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function timestamp(clock: () => Date): string {
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error('Observation loop clock is invalid.');
  }
  return value.toISOString();
}

const defaultWait: ObservationLoopWait = (delayMs, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    const abort = () => {
      clearTimeout(timer);
      finish();
    };
    signal.addEventListener('abort', abort, { once: true });
  });

function failedStatus(status: ObservationCycleStatus): boolean {
  return ['disputed', 'stale', 'unavailable', 'unqualified'].includes(status);
}

function backoffDelay(
  consecutiveFailures: number,
  initialDelay: number,
  maximumDelay: number
): number {
  let delay = initialDelay;
  for (let attempt = 1; attempt < consecutiveFailures; attempt += 1) {
    delay = Math.min(delay * 2, maximumDelay);
  }
  return delay;
}

export function createObservationLoop(
  options: ObservationLoopOptions
): ObservationLoopController {
  if (
    !validDelay(options.pollIntervalMs) ||
    !validDelay(options.retryBackoffMs) ||
    !validDelay(options.maximumBackoffMs) ||
    options.retryBackoffMs < 1 ||
    options.maximumBackoffMs < options.retryBackoffMs
  ) {
    throw new Error('Observation loop delays are invalid.');
  }
  if (typeof options.runCycle !== 'function') {
    throw new Error('Observation cycle runner is required.');
  }

  const clock = options.clock ?? (() => new Date());
  const wait = options.wait ?? defaultWait;
  const abortController = new AbortController();
  let execution: Promise<void> | null = null;
  let health: ObservationLoopHealth = {
    attempts: 0,
    completedCycles: 0,
    consecutiveFailures: 0,
    lastAttemptAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    nextDelayMs: null,
    phase: 'idle',
    successfulCycles: 0
  };

  const run = async (): Promise<void> => {
    while (!abortController.signal.aborted) {
      health = {
        ...health,
        attempts: health.attempts + 1,
        lastAttemptAt: timestamp(clock),
        nextDelayMs: null,
        phase: 'running'
      };

      let status: ObservationLoopStatus;
      try {
        status = (await options.runCycle()).status;
      } catch {
        status = 'failed';
      }

      const failed = status === 'failed' || failedStatus(status);
      const consecutiveFailures = failed ? health.consecutiveFailures + 1 : 0;
      const nextDelayMs = failed
        ? backoffDelay(
            consecutiveFailures,
            options.retryBackoffMs,
            options.maximumBackoffMs
          )
        : status === 'processed'
          ? 0
          : options.pollIntervalMs;
      health = {
        ...health,
        completedCycles: health.completedCycles + 1,
        consecutiveFailures,
        lastCompletedAt: timestamp(clock),
        lastStatus: status,
        nextDelayMs,
        phase: 'waiting',
        successfulCycles: health.successfulCycles + (failed ? 0 : 1)
      };

      if (abortController.signal.aborted) {
        break;
      }
      await wait(nextDelayMs, abortController.signal);
    }
    health = { ...health, nextDelayMs: null, phase: 'stopped' };
  };

  return {
    health: () => Object.freeze({ ...health }),
    start: () => {
      if (health.phase === 'stopped') {
        throw new Error('Observation loop is stopped.');
      }
      execution ??= run();
      return execution;
    },
    stop: async () => {
      abortController.abort();
      if (execution) {
        await execution;
      } else {
        health = { ...health, nextDelayMs: null, phase: 'stopped' };
      }
    }
  };
}
