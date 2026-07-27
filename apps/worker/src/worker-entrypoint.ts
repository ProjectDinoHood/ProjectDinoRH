import {
  isVerifiedGateAReleaseAuthorization,
  type GateAReleaseAuthorization
} from '@project-dino/contracts';
import type {
  ObservationWorkerHealth,
  ObservationWorkerRuntime
} from './worker-runtime.js';

export type WorkerShutdownSignal = 'SIGINT' | 'SIGTERM';

export interface WorkerProcessPort {
  registerSignal(
    signal: WorkerShutdownSignal,
    listener: () => void
  ): () => void;
  write(message: string): void;
}

export interface ObservationWorkerEntrypointInput {
  authorization: GateAReleaseAuthorization | null;
  clock?: () => Date;
  createRuntime?: () =>
    ObservationWorkerRuntime | Promise<ObservationWorkerRuntime>;
  process: WorkerProcessPort;
  schedule?: (delayMs: number, listener: () => void) => () => void;
}

export interface ObservationWorkerEntrypointController {
  health(): ObservationWorkerHealth;
  shutdown(): Promise<void>;
}

const disabledHealth: ObservationWorkerHealth = Object.freeze({
  enabled: false,
  failureCount: 0,
  loop: null,
  phase: 'disabled'
});

function publicHealth(
  health: ObservationWorkerHealth
): ObservationWorkerHealth {
  return Object.freeze({
    enabled: health.enabled,
    failureCount: health.failureCount,
    loop: health.loop
      ? Object.freeze({
          attempts: health.loop.attempts,
          completedCycles: health.loop.completedCycles,
          consecutiveFailures: health.loop.consecutiveFailures,
          lastAttemptAt: health.loop.lastAttemptAt,
          lastCompletedAt: health.loop.lastCompletedAt,
          lastStatus: health.loop.lastStatus,
          nextDelayMs: health.loop.nextDelayMs,
          phase: health.loop.phase,
          successfulCycles: health.loop.successfulCycles
        })
      : null,
    phase: health.phase
  });
}

const defaultSchedule = (
  delayMs: number,
  listener: () => void
): (() => void) => {
  const timer = setTimeout(listener, delayMs);
  timer.unref();
  return () => clearTimeout(timer);
};

export async function runObservationWorkerEntrypoint(
  input: ObservationWorkerEntrypointInput
): Promise<ObservationWorkerEntrypointController> {
  if (input.authorization === null) {
    input.process.write('Observation worker idle: network is not enabled.\n');
    return {
      health: () => disabledHealth,
      shutdown: () => Promise.resolve()
    };
  }

  const clock = input.clock ?? (() => new Date());
  const currentTime = clock().getTime();
  const expiresAt = Date.parse(input.authorization.expiresAt);
  if (
    !isVerifiedGateAReleaseAuthorization(input.authorization) ||
    !Number.isFinite(currentTime) ||
    expiresAt <= currentTime
  ) {
    throw new Error('Observation worker authorization failed.');
  }

  let runtime: ObservationWorkerRuntime;
  try {
    if (!input.createRuntime) {
      throw new Error('Runtime factory is missing.');
    }
    runtime = await input.createRuntime();
  } catch {
    throw new Error('Observation worker initialization failed.');
  }

  const unregister: Array<() => void> = [];
  let cancelExpiry: (() => void) | null = null;
  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (): Promise<void> => {
    shutdownPromise ??= (async () => {
      for (const remove of unregister.splice(0)) {
        remove();
      }
      cancelExpiry?.();
      cancelExpiry = null;
      try {
        await runtime.stop();
      } catch {
        throw new Error('Observation worker shutdown failed.');
      }
    })();
    return shutdownPromise;
  };
  const requestShutdown = (): void => {
    void shutdown().catch(() => undefined);
  };

  try {
    unregister.push(
      input.process.registerSignal('SIGINT', requestShutdown),
      input.process.registerSignal('SIGTERM', requestShutdown)
    );
    cancelExpiry = (input.schedule ?? defaultSchedule)(
      expiresAt - currentTime,
      requestShutdown
    );
    await runtime.start();
  } catch {
    await shutdown().catch(() => undefined);
    throw new Error('Observation worker startup failed.');
  }

  input.process.write('Observation worker running.\n');
  return {
    health: () => publicHealth(runtime.health()),
    shutdown
  };
}
