import type { ObservationCursor } from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type {
  ObservationLoopController,
  ObservationLoopHealth
} from './observation-loop.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import { createObservationWorkerRuntime } from './worker-runtime.js';

const address = `0x${'1'.repeat(40)}`;

function cursor(overrides: Partial<ObservationCursor> = {}): ObservationCursor {
  return {
    networkId: 'network:synthetic',
    nextBlock: '101',
    anchorBlock: '100',
    anchorHash: `0x${'2'.repeat(64)}`,
    updatedAt: '2026-07-15T00:00:00.000Z',
    ...overrides
  };
}

function registry(
  overrides: Partial<ObservationRegistryPort> = {}
): ObservationRegistryPort {
  return {
    addresses: [address],
    chainId: 4663,
    decode: () => Promise.resolve(null),
    networkId: 'network:synthetic',
    targets: [
      {
        assetId: 'asset:synthetic',
        codeHash: 'a'.repeat(64),
        contractAddress: address,
        manifestId: 'manifest:synthetic:1',
        supportedEvents: []
      }
    ],
    ...overrides
  };
}

function loopHealth(): ObservationLoopHealth {
  return {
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
}

function loop() {
  let finish: (() => void) | undefined;
  const execution = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const controller = {
    health: vi.fn(() => loopHealth()),
    start: vi.fn(() => execution),
    stop: vi.fn(() => {
      finish?.();
      return execution;
    })
  } satisfies ObservationLoopController;
  return controller;
}

function options(enabled = true) {
  return {
    enabled,
    findCursor: vi.fn<(networkId: string) => Promise<ObservationCursor | null>>(
      () => Promise.resolve(cursor())
    ),
    loop: loop(),
    preflight: vi.fn(() => Promise.resolve()),
    registry: registry()
  };
}

describe('observation worker runtime', () => {
  it('keeps the disabled runtime side-effect free', async () => {
    const input = options(false);
    const runtime = createObservationWorkerRuntime(input);

    await runtime.start();
    expect(runtime.health()).toEqual({
      enabled: false,
      failureCount: 0,
      loop: null,
      phase: 'disabled'
    });
    expect(input.findCursor).not.toHaveBeenCalled();
    expect(input.preflight).not.toHaveBeenCalled();
    expect(input.loop.start).not.toHaveBeenCalled();

    await runtime.stop();
    expect(runtime.health().phase).toBe('stopped');
    expect(input.loop.stop).not.toHaveBeenCalled();
  });

  it('starts once after registry, cursor, and dependency readiness', async () => {
    const input = options();
    const runtime = createObservationWorkerRuntime(input);

    await Promise.all([runtime.start(), runtime.start()]);
    expect(input.findCursor).toHaveBeenCalledOnce();
    expect(input.findCursor).toHaveBeenCalledWith('network:synthetic');
    expect(input.preflight).toHaveBeenCalledOnce();
    expect(input.loop.start).toHaveBeenCalledOnce();
    expect(runtime.health()).toMatchObject({
      enabled: true,
      failureCount: 0,
      phase: 'running'
    });

    await Promise.all([runtime.stop(), runtime.stop()]);
    expect(input.loop.stop).toHaveBeenCalledOnce();
    expect(runtime.health().phase).toBe('stopped');
  });

  it.each([
    {
      name: 'missing cursor',
      prepare: (input: ReturnType<typeof options>) =>
        input.findCursor.mockResolvedValue(null)
    },
    {
      name: 'genesis cursor',
      prepare: (input: ReturnType<typeof options>) =>
        input.findCursor.mockResolvedValue(
          cursor({ nextBlock: '0', anchorBlock: null, anchorHash: null })
        )
    },
    {
      name: 'cross-network cursor',
      prepare: (input: ReturnType<typeof options>) =>
        input.findCursor.mockResolvedValue(
          cursor({ networkId: 'network:other' })
        )
    },
    {
      name: 'empty registry',
      prepare: (input: ReturnType<typeof options>) => {
        input.registry = registry({ addresses: [], targets: [] });
      }
    },
    {
      name: 'inconsistent registry',
      prepare: (input: ReturnType<typeof options>) => {
        input.registry = registry({
          addresses: [`0x${'3'.repeat(40)}`]
        });
      }
    }
  ])('fails closed for $name', async ({ prepare }) => {
    const input = options();
    prepare(input);
    const runtime = createObservationWorkerRuntime(input);

    await expect(runtime.start()).rejects.toThrow();
    expect(input.preflight).not.toHaveBeenCalled();
    expect(input.loop.start).not.toHaveBeenCalled();
    expect(runtime.health()).toMatchObject({
      failureCount: 1,
      phase: 'failed'
    });
  });

  it('redacts preflight and unexpected loop failures', async () => {
    const preflightInput = options();
    preflightInput.preflight.mockRejectedValue(
      new Error('https://secret.example.test?token=private')
    );
    const preflightRuntime = createObservationWorkerRuntime(preflightInput);
    await expect(preflightRuntime.start()).rejects.toThrow(
      'Observation worker startup failed.'
    );
    expect(JSON.stringify(preflightRuntime.health())).not.toContain('secret');
    expect(preflightInput.loop.start).not.toHaveBeenCalled();

    const loopInput = options();
    loopInput.loop.start = vi.fn(() => Promise.reject(new Error('private')));
    const loopRuntime = createObservationWorkerRuntime(loopInput);
    await loopRuntime.start();
    await vi.waitFor(() => expect(loopRuntime.health().phase).toBe('failed'));
    expect(loopRuntime.health().failureCount).toBe(1);
    expect(JSON.stringify(loopRuntime.health())).not.toContain('private');
  });

  it('does not start a loop when stopped during preflight', async () => {
    const input = options();
    let finishPreflight: (() => void) | undefined;
    input.preflight.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishPreflight = resolve;
        })
    );
    const runtime = createObservationWorkerRuntime(input);
    const starting = runtime.start();
    await vi.waitFor(() => expect(input.preflight).toHaveBeenCalledOnce());
    const stopping = runtime.stop();
    finishPreflight?.();

    await Promise.all([starting, stopping]);
    expect(input.loop.start).not.toHaveBeenCalled();
    expect(input.loop.stop).not.toHaveBeenCalled();
    expect(runtime.health().phase).toBe('stopped');
  });
});
