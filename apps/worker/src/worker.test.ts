import { generateKeyPairSync, sign } from 'node:crypto';
import { canonicalizeGateAReleasePayload } from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ObservationWorkerRuntime } from './worker-runtime.js';
import {
  startObservationWorker,
  type StartObservationWorkerInput
} from './worker.js';

const now = new Date('2026-07-20T00:00:00.000Z');
const keyPair = generateKeyPairSync('ed25519');
const observationKeyPair = generateKeyPairSync('ed25519');
const publicKeyPem = keyPair.publicKey
  .export({ format: 'pem', type: 'spki' })
  .toString();
const payload = {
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
  evidenceIds: ['evidence:a-04:approved', 'evidence:a-08:approved'],
  expiresAt: '2026-07-20T01:00:00.000Z',
  issuedAt: '2026-07-19T23:59:00.000Z',
  network: { name: 'Robinhood Chain', chainId: 4663, gasAsset: 'ETH' },
  releaseId: 'release:gate-a:approved',
  schemaVersion: '1.0.0'
} as const;

function signedManifest(privateKey = keyPair.privateKey): string {
  const payloadText = canonicalizeGateAReleasePayload(payload);
  return JSON.stringify({
    algorithm: 'Ed25519',
    payload: payloadText,
    signature: sign(
      null,
      Buffer.from(payloadText, 'utf8'),
      privateKey
    ).toString('base64'),
    signerKeyId: 'key:gate-a:owner:1'
  });
}

function environment(changes: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://project-dino@database.internal/project_dino',
    GATE_A_RELEASE_ASSET_ID: payload.assetId,
    GATE_A_RELEASE_EVIDENCE_IDS: JSON.stringify(payload.evidenceIds),
    GATE_A_RELEASE_KEY_VALID_FROM: '2026-07-19T00:00:00.000Z',
    GATE_A_RELEASE_KEY_VALID_UNTIL: '2026-07-21T00:00:00.000Z',
    GATE_A_RELEASE_MANIFEST_PATH: '/run/project-dino/gate-a-release.json',
    GATE_A_RELEASE_PUBLIC_KEY_PEM: publicKeyPem,
    GATE_A_RELEASE_REVOKED_IDS: '[]',
    GATE_A_RELEASE_SIGNER_KEY_ID: 'key:gate-a:owner:1',
    OBSERVATION_FINALITY_CONFIRMATIONS: '12',
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: observationKeyPair.publicKey
      .export({ format: 'pem', type: 'spki' })
      .toString(),
    OBSERVATION_POLL_INTERVAL_MS: '30000',
    OBSERVATION_PRIMARY_RPC_OPERATOR: 'operator:rpc-primary',
    OBSERVATION_PRIMARY_RPC_ORIGIN: 'https://rpc-primary.example.test',
    OBSERVATION_RPC_TIMEOUT_MS: '5000',
    OBSERVATION_SECONDARY_RPC_OPERATOR: 'operator:rpc-secondary',
    OBSERVATION_SECONDARY_RPC_ORIGIN: 'https://rpc-secondary.example.test',
    ...changes
  };
}

function runtime() {
  return {
    health: () => ({
      enabled: true,
      failureCount: 0,
      loop: null,
      phase: 'running'
    }),
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(() => Promise.resolve())
  } satisfies ObservationWorkerRuntime;
}

function processPort() {
  return {
    registerSignal: vi.fn(() => vi.fn()),
    write: vi.fn()
  };
}

describe('production observation worker launch', () => {
  it('verifies the external manifest before constructing a runtime', async () => {
    const worker = runtime();
    const createRuntime = vi.fn<
      NonNullable<StartObservationWorkerInput['createRuntime']>
    >(() => worker);
    const loadManifest = vi.fn(() => Promise.resolve(signedManifest()));
    const acceptRelease = vi.fn<
      NonNullable<StartObservationWorkerInput['acceptRelease']>
    >((input) => {
      input.validateCurrent(null);
      return Promise.resolve();
    });
    const process = processPort();
    const controller = await startObservationWorker({
      acceptRelease,
      clock: () => now,
      createRuntime,
      env: environment(),
      loadManifest,
      process,
      schedule: () => vi.fn()
    });

    expect(loadManifest).toHaveBeenCalledWith(
      '/run/project-dino/gate-a-release.json'
    );
    expect(createRuntime).toHaveBeenCalledOnce();
    expect(acceptRelease).toHaveBeenCalledOnce();
    const storedAcceptance = acceptRelease.mock.calls[0]?.[0].candidate;
    expect(storedAcceptance).toMatchObject({
      releaseId: payload.releaseId,
      signerKeyId: 'key:gate-a:owner:1'
    });
    expect(storedAcceptance?.payloadHash).toMatch(/^[a-f0-9]{64}$/);
    expect(createRuntime.mock.calls[0]?.[0]).toMatchObject({
      assetId: payload.assetId,
      capability: 'OBSERVE_MAINNET_ENABLED',
      releaseId: payload.releaseId
    });
    expect(createRuntime.mock.calls[0]?.[1].OBSERVE_MAINNET_ENABLED).toBe(
      false
    );
    expect(worker.start).toHaveBeenCalledOnce();
    await controller.shutdown();
  });

  it('keeps non-production launch disabled without reading release state', async () => {
    const loadManifest = vi.fn(() => Promise.resolve(signedManifest()));
    const createRuntime = vi.fn(() => runtime());
    const process = processPort();
    const controller = await startObservationWorker({
      createRuntime,
      env: { NODE_ENV: 'test' },
      loadManifest,
      process
    });

    expect(loadManifest).not.toHaveBeenCalled();
    expect(createRuntime).not.toHaveBeenCalled();
    expect(controller.health()).toMatchObject({
      enabled: false,
      phase: 'disabled'
    });
  });

  it('requires durable acceptance ports before reading the release manifest', async () => {
    const loadManifest = vi.fn(() => Promise.resolve(signedManifest()));
    const createRuntime = vi.fn(() => runtime());

    await expect(
      startObservationWorker({
        createRuntime,
        env: environment(),
        loadManifest,
        process: processPort()
      })
    ).rejects.toThrow('Observation worker launch failed.');
    expect(loadManifest).not.toHaveBeenCalled();
    expect(createRuntime).not.toHaveBeenCalled();
  });

  it('rejects environment enablement before release or runtime access', async () => {
    const loadManifest = vi.fn(() => Promise.resolve(signedManifest()));
    const createRuntime = vi.fn(() => runtime());

    await expect(
      startObservationWorker({
        createRuntime,
        env: environment({ OBSERVE_MAINNET_ENABLED: 'true' }),
        loadManifest,
        process: processPort()
      })
    ).rejects.toThrow('Observation worker launch failed.');
    expect(loadManifest).not.toHaveBeenCalled();
    expect(createRuntime).not.toHaveBeenCalled();
  });

  it('rejects invalid, revoked, and repository-style manifests before runtime access', async () => {
    const otherKey = generateKeyPairSync('ed25519');
    const createRuntime = vi.fn(() => runtime());
    const acceptRelease = vi.fn<
      NonNullable<StartObservationWorkerInput['acceptRelease']>
    >(() => Promise.resolve());
    for (const testCase of [
      { manifest: signedManifest(otherKey.privateKey), changes: {} },
      {
        manifest: signedManifest(),
        changes: { GATE_A_RELEASE_REVOKED_IDS: '["release:gate-a:approved"]' }
      },
      {
        manifest: JSON.stringify({ OBSERVE_MAINNET_ENABLED: false }),
        changes: {}
      }
    ]) {
      await expect(
        startObservationWorker({
          acceptRelease,
          clock: () => now,
          createRuntime,
          env: environment(testCase.changes),
          loadManifest: () => Promise.resolve(testCase.manifest),
          process: processPort()
        })
      ).rejects.toThrow('Observation worker launch failed.');
    }
    expect(createRuntime).not.toHaveBeenCalled();
    expect(acceptRelease).not.toHaveBeenCalled();
  });

  it('rejects rollback state and redacts boundary failures', async () => {
    const privateDetail = '/private/release.json secret';
    const createRuntime = vi.fn(() => runtime());
    await expect(
      startObservationWorker({
        acceptRelease: (input) => {
          input.validateCurrent({
            expiresAt: '2026-07-20T02:00:00.000Z',
            issuedAt: '2026-07-20T00:00:00.000Z',
            payloadHash: 'a'.repeat(64),
            releaseId: 'release:gate-a:newer',
            signerKeyId: 'key:gate-a:owner:1'
          });
          return Promise.resolve();
        },
        clock: () => now,
        createRuntime,
        env: environment(),
        loadManifest: () => Promise.resolve(signedManifest()),
        process: processPort()
      })
    ).rejects.toThrow('Observation worker launch failed.');
    await expect(
      startObservationWorker({
        acceptRelease: () => Promise.reject(new Error(privateDetail)),
        clock: () => now,
        env: environment(),
        loadManifest: () => Promise.resolve(signedManifest()),
        process: processPort()
      })
    ).rejects.toThrow('Observation worker launch failed.');
    expect(createRuntime).not.toHaveBeenCalled();
  });
});
