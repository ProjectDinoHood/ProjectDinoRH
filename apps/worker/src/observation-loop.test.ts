import type { ObservationCursor } from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type {
  ObservationCycleResult,
  ObservationCycleStatus
} from './observation-cycle.js';
import {
  createObservationLoop,
  type ObservationLoopWait
} from './observation-loop.js';

const cursor: ObservationCursor = {
  networkId: 'network:synthetic',
  nextBlock: '101',
  anchorBlock: '100',
  anchorHash: `0x${'a'.repeat(64)}`,
  updatedAt: '2026-07-14T12:00:00.000Z'
};

function result(status: ObservationCycleStatus): ObservationCycleResult {
  return {
    cursor,
    monitoringSignals: [],
    processedBlocks: status === 'processed' ? 1n : 0n,
    status
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('observation loop', () => {
  it('prevents overlapping starts and finishes an active cycle on shutdown', async () => {
    const cycle = deferred<ObservationCycleResult>();
    const runCycle = vi.fn(() => cycle.promise);
    const wait = vi.fn(() => Promise.resolve());
    const loop = createObservationLoop({
      maximumBackoffMs: 1_000,
      pollIntervalMs: 500,
      retryBackoffMs: 100,
      runCycle,
      wait
    });

    const first = loop.start();
    const second = loop.start();
    expect(second).toBe(first);
    expect(runCycle).toHaveBeenCalledOnce();

    let stopped = false;
    const stop = loop.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    cycle.resolve(result('processed'));
    await stop;

    expect(wait).not.toHaveBeenCalled();
    expect(loop.health()).toMatchObject({
      attempts: 1,
      completedCycles: 1,
      phase: 'stopped',
      successfulCycles: 1
    });
  });

  it('uses immediate drain, normal polling, and capped failure backoff', async () => {
    const statuses: Array<ObservationCycleStatus | 'throw'> = [
      'processed',
      'caught_up',
      'unavailable',
      'disputed',
      'throw',
      'caught_up'
    ];
    const runCycle = vi.fn(() => {
      const status = statuses.shift();
      return status === 'throw'
        ? Promise.reject(new Error('sensitive provider detail'))
        : Promise.resolve(result(status!));
    });
    const waits: Array<() => void> = [];
    const wait = vi.fn<ObservationLoopWait>(
      (_delay, signal) =>
        new Promise<void>((resolve) => {
          waits.push(resolve);
          signal.addEventListener('abort', () => resolve(), { once: true });
        })
    );
    let tick = 0;
    const loop = createObservationLoop({
      clock: () => new Date(1_700_000_000_000 + tick++ * 1_000),
      maximumBackoffMs: 250,
      pollIntervalMs: 1_000,
      retryBackoffMs: 100,
      runCycle,
      wait
    });
    void loop.start();

    const expectedDelays = [0, 1_000, 100, 200, 250, 1_000];
    for (const [index, expectedDelay] of expectedDelays.entries()) {
      await vi.waitFor(() => expect(wait).toHaveBeenCalledTimes(index + 1));
      await vi.waitFor(() =>
        expect(wait.mock.calls.at(-1)?.[0]).toBe(expectedDelay)
      );
      if (index < expectedDelays.length - 1) {
        waits.shift()!();
      }
    }

    expect(loop.health()).toMatchObject({
      attempts: 6,
      completedCycles: 6,
      consecutiveFailures: 0,
      lastStatus: 'caught_up',
      nextDelayMs: 1_000,
      phase: 'waiting',
      successfulCycles: 3
    });
    expect(JSON.stringify(loop.health())).not.toContain('sensitive');
    await loop.stop();
  });

  it('aborts a pending wait and exposes an immutable stopped snapshot', async () => {
    const wait = vi.fn(
      (_delay: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
        })
    );
    const loop = createObservationLoop({
      maximumBackoffMs: 1_000,
      pollIntervalMs: 500,
      retryBackoffMs: 100,
      runCycle: () => Promise.resolve(result('caught_up')),
      wait
    });
    void loop.start();
    await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce());

    await loop.stop();
    const health = loop.health();
    expect(health).toMatchObject({ nextDelayMs: null, phase: 'stopped' });
    expect(Object.isFrozen(health)).toBe(true);
    expect(() => loop.start()).toThrow('Observation loop is stopped.');
  });

  it('rejects invalid delay configuration', () => {
    expect(() =>
      createObservationLoop({
        maximumBackoffMs: 99,
        pollIntervalMs: 500,
        retryBackoffMs: 100,
        runCycle: () => Promise.resolve(result('caught_up'))
      })
    ).toThrow('Observation loop delays are invalid.');
  });
});
