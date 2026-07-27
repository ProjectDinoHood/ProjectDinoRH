import { generateKeyPairSync, sign } from 'node:crypto';
import {
  canonicalizeGateAReleasePayload,
  verifyGateAReleaseAuthorization,
  type GateAReleaseAuthorization
} from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import type {
  ObservationWorkerHealth,
  ObservationWorkerRuntime
} from './worker-runtime.js';
import {
  runObservationWorkerEntrypoint,
  type WorkerProcessPort,
  type WorkerShutdownSignal
} from './worker-entrypoint.js';

const activationTime = new Date('2026-07-20T00:00:00.000Z');
const releaseKey = generateKeyPairSync('ed25519');
const releasePayload = {
  assetId: 'asset:gate-a:approved',
  capabilities: {
    OBSERVE_MAINNET_ENABLED: true,
    PARTNER_PASSPORT_ENABLED: false,
    ISSUER_STUDIO_ENABLED: false,
    RESTRICTED_ASSET_DEPLOYMENT_ENABLED: false,
    PARTNER_HANDOFF_ENABLED: false,
    INLINE_PERMIT_DVP_ENABLED: false,
    AUTHORIZED_TRANSFERS_ENABLED: false,
    RECORDKEEPER_SYNC_ENABLED: false,
    PUBLIC_VERIFICATION_ENABLED: false,
    VERIFIER_STAKING_ENABLED: false,
    VERIFIER_REWARDS_ENABLED: false,
    DINO_TOKEN_INTEGRATION_ENABLED: false,
    ROBINHOOD_APP_INTEGRATION_ENABLED: false,
    PUBLIC_PERMANENT_STORAGE_ENABLED: false
  },
  evidenceIds: ['evidence:gate-a:approved'],
  expiresAt: '2026-07-20T01:00:00.000Z',
  issuedAt: '2026-07-19T23:59:00.000Z',
  network: { name: 'Robinhood Chain', chainId: 4663, gasAsset: 'ETH' },
  releaseId: 'release:gate-a:approved',
  schemaVersion: '1.0.0'
} as const;
const releasePayloadText = canonicalizeGateAReleasePayload(releasePayload);
const authorization = verifyGateAReleaseAuthorization({
  envelope: {
    algorithm: 'Ed25519',
    payload: releasePayloadText,
    signature: sign(
      null,
      Buffer.from(releasePayloadText, 'utf8'),
      releaseKey.privateKey
    ).toString('base64'),
    signerKeyId: 'key:gate-a:owner:1'
  },
  expected: {
    assetId: releasePayload.assetId,
    evidenceIds: releasePayload.evidenceIds,
    network: releasePayload.network
  },
  now: activationTime,
  trustedKeys: [
    {
      algorithm: 'Ed25519',
      keyId: 'key:gate-a:owner:1',
      publicKeyPem: releaseKey.publicKey
        .export({ format: 'pem', type: 'spki' })
        .toString(),
      validFrom: '2026-07-19T00:00:00.000Z',
      validUntil: '2026-07-21T00:00:00.000Z'
    }
  ]
});

function activeInput() {
  return {
    authorization,
    clock: () => activationTime
  } as const;
}

function health(
  phase: ObservationWorkerHealth['phase'] = 'running'
): ObservationWorkerHealth {
  return {
    enabled: true,
    failureCount: 0,
    loop: null,
    phase
  } satisfies ObservationWorkerHealth;
}

function runtime() {
  return {
    health: vi.fn(() => health()),
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(() => Promise.resolve())
  } satisfies ObservationWorkerRuntime;
}

function processPort() {
  const listeners = new Map<WorkerShutdownSignal, () => void>();
  const remove = new Map<WorkerShutdownSignal, ReturnType<typeof vi.fn>>();
  const registerSignal = vi.fn<WorkerProcessPort['registerSignal']>(
    (signal, listener) => {
      listeners.set(signal, listener);
      const unregister = vi.fn(() => listeners.delete(signal));
      remove.set(signal, unregister);
      return unregister;
    }
  );
  const port = {
    registerSignal,
    write: vi.fn<WorkerProcessPort['write']>()
  } satisfies WorkerProcessPort;
  return { listeners, port, remove };
}

describe('observation worker process entrypoint', () => {
  it('keeps disabled startup dependency and signal free', async () => {
    const process = processPort();
    const createRuntime = vi.fn(() => runtime());

    const controller = await runObservationWorkerEntrypoint({
      authorization: null,
      createRuntime,
      process: process.port
    });

    expect(createRuntime).not.toHaveBeenCalled();
    expect(process.port.registerSignal).not.toHaveBeenCalled();
    expect(process.port.write).toHaveBeenCalledWith(
      'Observation worker idle: network is not enabled.\n'
    );
    expect(controller.health()).toMatchObject({
      enabled: false,
      phase: 'disabled'
    });
    await controller.shutdown();
  });

  it('starts once and shuts down idempotently on requests or signals', async () => {
    const process = processPort();
    const worker = runtime();
    const controller = await runObservationWorkerEntrypoint({
      ...activeInput(),
      createRuntime: () => worker,
      process: process.port
    });

    expect(worker.start).toHaveBeenCalledOnce();
    expect(process.port.registerSignal).toHaveBeenCalledTimes(2);
    expect(process.port.write).toHaveBeenCalledWith(
      'Observation worker running.\n'
    );
    expect(controller.health()).toEqual(health());

    const first = controller.shutdown();
    const second = controller.shutdown();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(worker.stop).toHaveBeenCalledOnce();
    expect(process.listeners).toHaveProperty('size', 0);
    expect(process.remove.get('SIGINT')).toHaveBeenCalledOnce();
    expect(process.remove.get('SIGTERM')).toHaveBeenCalledOnce();
  });

  it('handles a termination signal through the same shutdown path', async () => {
    const process = processPort();
    const worker = runtime();
    await runObservationWorkerEntrypoint({
      ...activeInput(),
      createRuntime: () => worker,
      process: process.port
    });

    process.listeners.get('SIGTERM')?.();

    await vi.waitFor(() => expect(worker.stop).toHaveBeenCalledOnce());
    expect(process.listeners.size).toBe(0);
  });

  it('fails closed and redacts initialization and startup errors', async () => {
    const missing = processPort();
    await expect(
      runObservationWorkerEntrypoint({
        ...activeInput(),
        process: missing.port
      })
    ).rejects.toThrow('Observation worker initialization failed.');
    expect(missing.port.registerSignal).not.toHaveBeenCalled();

    const process = processPort();
    const worker = runtime();
    worker.start.mockRejectedValue(
      new Error('https://provider.example.test?token=private')
    );
    await expect(
      runObservationWorkerEntrypoint({
        ...activeInput(),
        createRuntime: () => worker,
        process: process.port
      })
    ).rejects.toThrow('Observation worker startup failed.');
    expect(worker.stop).toHaveBeenCalledOnce();
    expect(JSON.stringify(process.port.write.mock.calls)).not.toContain(
      'private'
    );
  });

  it('awaits lazy runtime construction and exposes only allowlisted health', async () => {
    const process = processPort();
    const worker = runtime();
    worker.health.mockReturnValue({
      ...health(),
      providerOrigin: 'https://private-provider.example.test',
      databaseUrl: 'postgresql://private@database.internal/project_dino'
    } as ObservationWorkerHealth);
    const createRuntime = vi.fn(() => Promise.resolve(worker));

    const controller = await runObservationWorkerEntrypoint({
      ...activeInput(),
      createRuntime,
      process: process.port
    });

    expect(createRuntime).toHaveBeenCalledOnce();
    expect(controller.health()).toEqual(health());
    expect(JSON.stringify(controller.health())).not.toContain('private');
    await controller.shutdown();
  });

  it('redacts asynchronous initialization failures before signal setup', async () => {
    const process = processPort();

    await expect(
      runObservationWorkerEntrypoint({
        ...activeInput(),
        createRuntime: () =>
          Promise.reject(
            new Error('postgresql://private@database.internal/project_dino')
          ),
        process: process.port
      })
    ).rejects.toThrow('Observation worker initialization failed.');
    expect(process.port.registerSignal).not.toHaveBeenCalled();
    expect(JSON.stringify(process.port.write.mock.calls)).not.toContain(
      'private'
    );
  });

  it('rejects forged or expired authorization before runtime construction', async () => {
    const process = processPort();
    const createRuntime = vi.fn(() => runtime());
    const forged = { ...authorization } as GateAReleaseAuthorization;

    await expect(
      runObservationWorkerEntrypoint({
        authorization: forged,
        clock: () => activationTime,
        createRuntime,
        process: process.port
      })
    ).rejects.toThrow('Observation worker authorization failed.');
    await expect(
      runObservationWorkerEntrypoint({
        authorization,
        clock: () => new Date(authorization.expiresAt),
        createRuntime,
        process: process.port
      })
    ).rejects.toThrow('Observation worker authorization failed.');
    expect(createRuntime).not.toHaveBeenCalled();
  });

  it('stops the runtime when authorization expires', async () => {
    const process = processPort();
    const worker = runtime();
    let expire: (() => void) | undefined;
    const cancel = vi.fn();
    const schedule = vi.fn((_delayMs: number, listener: () => void) => {
      expire = listener;
      return cancel;
    });
    const controller = await runObservationWorkerEntrypoint({
      ...activeInput(),
      createRuntime: () => worker,
      process: process.port,
      schedule
    });

    expect(schedule).toHaveBeenCalledWith(3_600_000, expect.any(Function));
    expire?.();
    await vi.waitFor(() => expect(worker.stop).toHaveBeenCalledOnce());
    expect(cancel).toHaveBeenCalledOnce();
    expect(controller.health()).toEqual(health());
  });
});
