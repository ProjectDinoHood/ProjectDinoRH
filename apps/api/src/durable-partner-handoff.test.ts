import { generateKeyPairSync, sign } from 'node:crypto';
import type { PartnerHandoff } from '@project-dino/contracts';
import type {
  PartnerCallbackNonceRecord,
  PartnerHandoffCommit,
  PartnerHandoffCommitResult,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import { describe, expect, it } from 'vitest';
import {
  applyDurablePartnerCallback,
  applyDurablePartnerHandoffCommand
} from './durable-partner-handoff.js';
import {
  createPartnerCallbackSignatureMessage,
  hashPartnerCallbackPayload
} from './partner-callback-verifier.js';

const prepared = {
  handoffId: 'handoff:synthetic:durable:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  opaqueSessionId: 'session:opaque:1',
  partnerOrigin: 'https://partner.synthetic.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:partner:1',
  issuedAt: '2026-07-15T00:00:00.000Z',
  expiresAt: '2026-07-15T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false,
  status: 'prepared'
} as const;

const redirected = {
  ...prepared,
  status: 'redirected',
  redirectedAt: '2026-07-15T00:01:00.000Z'
} as const;

const completedPayload = {
  handoffId: prepared.handoffId,
  tenantId: prepared.tenantId,
  partnerId: prepared.partnerId,
  offeringId: prepared.offeringId,
  opaqueSessionId: prepared.opaqueSessionId,
  partnerOrigin: prepared.partnerOrigin,
  stateTokenHash: prepared.stateTokenHash,
  callbackNonce: 'nonce:synthetic:durable:1',
  issuedAt: '2026-07-15T00:05:00.000Z',
  expiresAt: prepared.expiresAt,
  status: 'completed',
  opaquePartnerReference: 'reference:opaque:1'
} as const;

const keyPair = generateKeyPairSync('ed25519');
const trustedKey = {
  keyId: prepared.callbackKeyId,
  algorithm: 'Ed25519',
  partnerId: prepared.partnerId,
  partnerOrigin: prepared.partnerOrigin,
  publicKeyPem: keyPair.publicKey
    .export({ format: 'pem', type: 'spki' })
    .toString(),
  validFrom: prepared.issuedAt,
  validUntil: '2026-07-15T01:00:00.000Z'
} as const;

function artifactsEqual(
  left: PartnerHandoff | null,
  right: PartnerHandoff | null
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function terminalNonce(
  artifact: PartnerHandoff
): PartnerCallbackNonceRecord | null {
  if (
    artifact.status !== 'completed' &&
    artifact.status !== 'declined' &&
    artifact.status !== 'cancelled'
  ) {
    return null;
  }
  return {
    partnerId: artifact.partnerId,
    signerKeyId: artifact.signerKeyId,
    callbackNonce: artifact.callbackNonce,
    handoffId: artifact.handoffId,
    payloadHash: artifact.payloadHash,
    consumedAt: artifact.callbackIssuedAt
  };
}

class InMemoryPartnerHandoffRepository implements PartnerHandoffRepositoryPort {
  #snapshot: PartnerHandoffSnapshot | null;

  public constructor(snapshot: PartnerHandoffSnapshot | null = null) {
    this.#snapshot = snapshot;
  }

  public load(handoffId: string): Promise<PartnerHandoffSnapshot | null> {
    return Promise.resolve(
      this.#snapshot?.artifact.handoffId === handoffId ? this.#snapshot : null
    );
  }

  public commit(
    input: PartnerHandoffCommit
  ): Promise<PartnerHandoffCommitResult> {
    const nextNonce = terminalNonce(input.artifact);
    if (
      nextNonce &&
      this.#snapshot?.consumedNonce &&
      this.#snapshot.consumedNonce.partnerId === nextNonce.partnerId &&
      this.#snapshot.consumedNonce.signerKeyId === nextNonce.signerKeyId &&
      this.#snapshot.consumedNonce.callbackNonce === nextNonce.callbackNonce
    ) {
      return Promise.resolve('callback_replay');
    }

    const current = this.#snapshot?.artifact ?? null;
    if (!artifactsEqual(current, input.expected)) {
      return Promise.resolve('conflict');
    }
    if (nextNonce && input.expected === null) {
      return Promise.resolve('conflict');
    }
    if (artifactsEqual(current, input.artifact) && !nextNonce) {
      return Promise.resolve('unchanged');
    }

    this.#snapshot = {
      artifact: input.artifact,
      consumedNonce: nextNonce
    };
    return Promise.resolve('stored');
  }
}

function signedCallbackInput(
  repository: PartnerHandoffRepositoryPort,
  payload: unknown = completedPayload
) {
  const hashed = hashPartnerCallbackPayload(payload);
  if (!hashed.ok) throw new Error('Expected callback payload hash.');
  const callback = payload as typeof completedPayload;
  const fields = {
    algorithm: 'Ed25519',
    payloadHash: hashed.payloadHash,
    signerKeyId: trustedKey.keyId,
    issuedAt: callback.issuedAt,
    expiresAt: callback.expiresAt
  } as const;
  const message = createPartnerCallbackSignatureMessage(fields);
  if (!message.ok) throw new Error('Expected callback signature message.');

  return {
    expectedHandoffId: prepared.handoffId,
    expectedTenantId: prepared.tenantId,
    expectedKey: trustedKey,
    payload,
    envelope: {
      ...fields,
      signature: sign(null, message.message, keyPair.privateKey).toString(
        'base64'
      )
    },
    now: new Date('2026-07-15T00:06:00.000Z'),
    repository
  };
}

describe('durable partner handoff commands', () => {
  it('stores a prepared handoff', async () => {
    const repository = new InMemoryPartnerHandoffRepository();

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: prepared.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: true,
      artifact: prepared,
      persistence: 'stored'
    });
    expect((await repository.load(prepared.handoffId))?.artifact).toEqual(
      prepared
    );
  });

  it('returns unchanged for an exact preparation replay', async () => {
    const repository = new InMemoryPartnerHandoffRepository({
      artifact: prepared,
      consumedNonce: null
    });

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: '2026-07-15T00:02:00.000Z'
      },
      repository
    });

    expect(result).toEqual({
      ok: true,
      artifact: prepared,
      persistence: 'unchanged'
    });
    expect(await repository.load(prepared.handoffId)).toEqual({
      artifact: prepared,
      consumedNonce: null
    });
  });

  it('rejects a noncanonical accepted timestamp without persisting it', async () => {
    const repository = new InMemoryPartnerHandoffRepository();
    const noncanonical = {
      ...prepared,
      issuedAt: '2026-07-15T01:00:00+01:00',
      expiresAt: '2026-07-15T01:15:00+01:00'
    };

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: noncanonical,
        now: noncanonical.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(await repository.load(prepared.handoffId)).toBeNull();
  });

  it('rejects an accepted artifact under a different trusted handoff ID', async () => {
    const repository = new InMemoryPartnerHandoffRepository();

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: 'handoff:synthetic:trusted-other',
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: prepared.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(await repository.load(prepared.handoffId)).toBeNull();
  });

  it('maps a compare-and-swap conflict without retrying the commit', async () => {
    let commits = 0;
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        return Promise.resolve(null);
      },
      commit() {
        commits += 1;
        return Promise.resolve('conflict');
      }
    };

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: prepared.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'concurrent_conflict' }
    });
    expect(commits).toBe(1);
  });

  it('maps one thrown load without exposing its message', async () => {
    let loads = 0;
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        loads += 1;
        return Promise.reject(new Error('database password leaked from load'));
      },
      commit() {
        return Promise.reject(new Error('commit must not be reached'));
      }
    };

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: prepared.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'persistence_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('database password');
    expect(loads).toBe(1);
  });

  it('maps one thrown commit without exposing its message', async () => {
    let commits = 0;
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        return Promise.resolve(null);
      },
      commit() {
        commits += 1;
        return Promise.reject(
          new Error('database password leaked from commit')
        );
      }
    };

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'prepare_handoff',
        handoff: prepared,
        now: prepared.issuedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'persistence_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('database password');
    expect(commits).toBe(1);
  });

  it('preserves an exact D2-002 rejection without changing persistence', async () => {
    const repository = new InMemoryPartnerHandoffRepository();

    const result = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'record_redirect',
        handoffId: prepared.handoffId,
        tenantId: prepared.tenantId,
        partnerOrigin: prepared.partnerOrigin,
        stateTokenHash: prepared.stateTokenHash,
        redirectedAt: redirected.redirectedAt
      },
      repository
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'handoff_not_found' }
    });
    expect(await repository.load(prepared.handoffId)).toBeNull();
  });
});

describe('durable partner callbacks', () => {
  it('stores a real signed completion with its linked nonce and rejects its exact retry', async () => {
    const repository = new InMemoryPartnerHandoffRepository({
      artifact: redirected,
      consumedNonce: null
    });
    const input = signedCallbackInput(repository);

    const completed = await applyDurablePartnerCallback(input);

    expect(completed.ok).toBe(true);
    if (!completed.ok) throw new Error('Expected completed callback.');
    expect(completed.persistence).toBe('stored');
    expect(completed.artifact).toMatchObject({
      handoffId: prepared.handoffId,
      status: 'completed',
      callbackNonce: completedPayload.callbackNonce,
      opaquePartnerReference: completedPayload.opaquePartnerReference
    });
    if (completed.artifact.status !== 'completed') {
      throw new Error('Expected completed callback artifact.');
    }
    const snapshot = await repository.load(prepared.handoffId);
    expect(snapshot?.artifact).toEqual(completed.artifact);
    expect(snapshot?.consumedNonce).toEqual({
      partnerId: prepared.partnerId,
      signerKeyId: trustedKey.keyId,
      callbackNonce: completedPayload.callbackNonce,
      handoffId: prepared.handoffId,
      payloadHash: completed.artifact.payloadHash,
      consumedAt: completedPayload.issuedAt
    });

    const replay = await applyDurablePartnerCallback(input);

    expect(replay).toEqual({
      ok: false,
      error: { family: 'callback_replay' }
    });
    expect(await repository.load(prepared.handoffId)).toEqual(snapshot);
  });

  it('hydrates an external prepared snapshot across restart-style calls', async () => {
    const externalSnapshot: PartnerHandoffSnapshot = {
      artifact: { ...prepared },
      consumedNonce: null
    };
    const repository = new InMemoryPartnerHandoffRepository(externalSnapshot);

    const redirectResult = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.handoffId,
      command: {
        kind: 'record_redirect',
        handoffId: prepared.handoffId,
        tenantId: prepared.tenantId,
        partnerOrigin: prepared.partnerOrigin,
        stateTokenHash: prepared.stateTokenHash,
        redirectedAt: redirected.redirectedAt
      },
      repository
    });
    expect(redirectResult).toEqual({
      ok: true,
      artifact: redirected,
      persistence: 'stored'
    });

    const callbackInput = signedCallbackInput(repository);
    const completed = await applyDurablePartnerCallback(callbackInput);
    expect(completed.ok).toBe(true);
    if (!completed.ok) throw new Error('Expected completed callback.');
    expect(completed.persistence).toBe('stored');
    expect(completed.artifact.status).toBe('completed');

    const replay = await applyDurablePartnerCallback(callbackInput);
    expect(replay).toEqual({
      ok: false,
      error: { family: 'callback_replay' }
    });
  });

  it('maps a commit-time nonce race to callback replay without retrying', async () => {
    let commits = 0;
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        return Promise.resolve({ artifact: redirected, consumedNonce: null });
      },
      commit() {
        commits += 1;
        return Promise.resolve('callback_replay');
      }
    };

    const result = await applyDurablePartnerCallback(
      signedCallbackInput(repository)
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'callback_replay' }
    });
    expect(commits).toBe(1);
  });
});
