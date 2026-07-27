import {
  observationCursorSchema,
  type ObservationCursor
} from '@project-dino/database';
import { TARGET_CHAIN_ID } from '@project-dino/observation';
import {
  evmAddressSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import type {
  ObservationLoopController,
  ObservationLoopHealth
} from './observation-loop.js';
import type { ObservationRegistryPort } from './observation-registry.js';

export type ObservationWorkerPhase =
  'disabled' | 'idle' | 'starting' | 'running' | 'failed' | 'stopped';

export interface ObservationWorkerHealth {
  enabled: boolean;
  failureCount: number;
  loop: ObservationLoopHealth | null;
  phase: ObservationWorkerPhase;
}

export interface ObservationWorkerRuntime {
  health(): ObservationWorkerHealth;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ObservationWorkerRuntimeOptions {
  enabled: boolean;
  findCursor(networkId: string): Promise<ObservationCursor | null>;
  loop: ObservationLoopController;
  preflight(): Promise<void>;
  registry: ObservationRegistryPort;
}

function validateRegistry(registry: ObservationRegistryPort): void {
  const addresses = registry.addresses.map((address) =>
    evmAddressSchema.parse(address).toLowerCase()
  );
  const targetAddresses = registry.targets.map((target) =>
    evmAddressSchema.parse(target.contractAddress).toLowerCase()
  );
  if (
    registry.chainId !== TARGET_CHAIN_ID ||
    addresses.length < 1 ||
    addresses.length > 100 ||
    addresses.length !== targetAddresses.length ||
    new Set(addresses).size !== addresses.length ||
    addresses.some((address) => !targetAddresses.includes(address)) ||
    typeof registry.decode !== 'function'
  ) {
    throw new Error('Observation worker registry is not ready.');
  }
  publicIdentifierSchema.parse(registry.networkId);
}

function validateCursor(
  cursorInput: ObservationCursor | null,
  registry: ObservationRegistryPort
): ObservationCursor {
  if (!cursorInput) {
    throw new Error('Observation worker cursor is not initialized.');
  }
  const cursor = observationCursorSchema.parse(cursorInput);
  if (cursor.networkId !== registry.networkId) {
    throw new Error('Observation worker cursor network is invalid.');
  }
  if (cursor.anchorBlock === null || cursor.anchorHash === null) {
    throw new Error('Observation worker cursor requires an anchor.');
  }
  return cursor;
}

function redactedLoopHealth(
  health: ObservationLoopHealth
): ObservationLoopHealth {
  return Object.freeze({
    attempts: health.attempts,
    completedCycles: health.completedCycles,
    consecutiveFailures: health.consecutiveFailures,
    lastAttemptAt: health.lastAttemptAt,
    lastCompletedAt: health.lastCompletedAt,
    lastStatus: health.lastStatus,
    nextDelayMs: health.nextDelayMs,
    phase: health.phase,
    successfulCycles: health.successfulCycles
  });
}

export function createObservationWorkerRuntime(
  options: ObservationWorkerRuntimeOptions
): ObservationWorkerRuntime {
  let phase: ObservationWorkerPhase = options.enabled ? 'idle' : 'disabled';
  let failureCount = 0;
  let startPromise: Promise<void> | null = null;
  let loopExecution: Promise<void> | null = null;
  let stopPromise: Promise<void> | null = null;
  const stopped = (): boolean => phase === 'stopped';

  const fail = (): void => {
    failureCount += 1;
    phase = 'failed';
  };

  const start = async (): Promise<void> => {
    if (!options.enabled || phase === 'disabled') {
      return;
    }
    if (phase === 'stopped' || phase === 'failed') {
      throw new Error('Observation worker runtime cannot be started.');
    }
    if (phase === 'running') {
      return;
    }
    if (startPromise) {
      return startPromise;
    }

    phase = 'starting';
    startPromise = (async () => {
      try {
        validateRegistry(options.registry);
        validateCursor(
          await options.findCursor(options.registry.networkId),
          options.registry
        );
        if (stopped()) {
          return;
        }
        await options.preflight();
        if (stopped()) {
          return;
        }
        loopExecution = options.loop.start();
        phase = 'running';
        void loopExecution.then(
          () => {
            if (phase === 'running') {
              phase = 'stopped';
            }
          },
          () => {
            if (!stopped()) {
              fail();
            }
          }
        );
      } catch {
        if (!stopped()) {
          fail();
        }
        throw new Error('Observation worker startup failed.');
      }
    })();
    return startPromise;
  };

  const stop = (): Promise<void> => {
    if (stopPromise) {
      return stopPromise;
    }
    phase = 'stopped';
    stopPromise = (async () => {
      await startPromise?.catch(() => undefined);
      if (loopExecution) {
        try {
          await options.loop.stop();
          await loopExecution;
        } catch {
          failureCount += 1;
          return;
        }
      }
    })();
    return stopPromise;
  };

  return {
    health: () =>
      Object.freeze({
        enabled: options.enabled,
        failureCount,
        loop: options.enabled
          ? redactedLoopHealth(options.loop.health())
          : null,
        phase
      }),
    start,
    stop
  };
}
