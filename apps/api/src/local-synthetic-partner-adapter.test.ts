import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject
} from 'node:crypto';
import type {
  PartnerHandoff,
  PreparedPartnerHandoff
} from '@project-dino/contracts';
import type {
  PartnerCallbackNonceRecord,
  PartnerHandoffCommit,
  PartnerHandoffCommitResult,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import { describe, expect, it } from 'vitest';
import {
  runLocalSyntheticPartnerHandoff,
  type LocalSyntheticPartnerOutcome,
  type PartnerCallbackSignerPort,
  type RunLocalSyntheticPartnerHandoffInput
} from './local-synthetic-partner-adapter.js';

const initialTime = new Date('2026-07-15T00:01:00.000Z');
const callbackTime = new Date('2026-07-15T00:02:00.000Z');
const unavailableTime = new Date('2026-07-15T00:03:00.000Z');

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
  #snapshot: PartnerHandoffSnapshot | null = null;
  #commitFailure: Error | undefined;
  #commitFailureForStatus:
    Readonly<{ status: PartnerHandoff['status']; error: Error }> | undefined;

  public loads = 0;
  public commits = 0;

  public failNextCommit(error: Error): void {
    this.#commitFailure = error;
  }

  public failCommitForStatus(
    status: PartnerHandoff['status'],
    error: Error
  ): void {
    this.#commitFailureForStatus = { status, error };
  }

  public snapshot(): PartnerHandoffSnapshot | null {
    return this.#snapshot;
  }

  public load(handoffId: string): Promise<PartnerHandoffSnapshot | null> {
    this.loads += 1;
    return Promise.resolve(
      this.#snapshot?.artifact.handoffId === handoffId ? this.#snapshot : null
    );
  }

  public commit(
    input: PartnerHandoffCommit
  ): Promise<PartnerHandoffCommitResult> {
    this.commits += 1;
    if (this.#commitFailure) {
      const failure = this.#commitFailure;
      this.#commitFailure = undefined;
      return Promise.reject(failure);
    }
    if (this.#commitFailureForStatus?.status === input.artifact.status) {
      const failure = this.#commitFailureForStatus.error;
      this.#commitFailureForStatus = undefined;
      return Promise.reject(failure);
    }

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

class RuntimeSigner implements PartnerCallbackSignerPort {
  public calls = 0;

  public constructor(private readonly privateKey: KeyObject) {}

  public sign(message: Buffer): Promise<string> {
    this.calls += 1;
    return Promise.resolve(
      sign(null, message, this.privateKey).toString('base64')
    );
  }
}

function sequenceClock(...values: Date[]): () => Date {
  let index = 0;
  return () => {
    const value = values[index];
    index += 1;
    if (!value) throw new Error('Unexpected clock read.');
    return value;
  };
}

function createFixture() {
  const rawStateToken = randomBytes(32).toString('base64url');
  const stateTokenHash = createHash('sha256')
    .update(rawStateToken, 'utf8')
    .digest('hex');
  const keyPair = generateKeyPairSync('ed25519');
  const handoff = {
    handoffId: 'handoff:synthetic:adapter:1',
    tenantId: 'tenant:synthetic:1',
    partnerId: 'partner:synthetic:1',
    offeringId: 'offering:synthetic:1',
    opaqueSessionId: 'session:opaque:1',
    partnerOrigin: 'https://partner.synthetic.example',
    stateTokenHash,
    callbackKeyId: 'key:partner:1',
    issuedAt: '2026-07-15T00:00:00.000Z',
    expiresAt: '2026-07-15T00:15:00.000Z',
    mode: 'local_synthetic',
    productionEnabled: false,
    status: 'prepared'
  } as const satisfies PreparedPartnerHandoff;
  const trustedKey = {
    keyId: handoff.callbackKeyId,
    algorithm: 'Ed25519',
    partnerId: handoff.partnerId,
    partnerOrigin: handoff.partnerOrigin,
    publicKeyPem: keyPair.publicKey
      .export({ format: 'pem', type: 'spki' })
      .toString(),
    validFrom: handoff.issuedAt,
    validUntil: '2026-07-15T00:30:00.000Z'
  } as const;
  const privateKeyExport = keyPair.privateKey
    .export({ format: 'pem', type: 'pkcs8' })
    .toString();
  const repository = new InMemoryPartnerHandoffRepository();
  const signer = new RuntimeSigner(keyPair.privateKey);

  return {
    rawStateToken,
    handoff,
    trustedKey,
    privateKeyExport,
    repository,
    signer
  };
}

function createInput(
  fixture: ReturnType<typeof createFixture>,
  outcome: LocalSyntheticPartnerOutcome,
  clock: () => Date = sequenceClock(initialTime, callbackTime)
): RunLocalSyntheticPartnerHandoffInput {
  return {
    handoff: fixture.handoff,
    rawStateToken: fixture.rawStateToken,
    outcome,
    clock,
    signer: fixture.signer,
    trustedKey: fixture.trustedKey,
    repository: fixture.repository
  };
}

describe('local synthetic partner callback outcomes', () => {
  const callbackOutcomes = [
    {
      status: 'completed',
      callbackNonce: 'nonce:synthetic:completed:1',
      opaquePartnerReference: 'reference:opaque:1'
    },
    {
      status: 'declined',
      callbackNonce: 'nonce:synthetic:declined:1'
    },
    {
      status: 'cancelled',
      callbackNonce: 'nonce:synthetic:cancelled:1'
    }
  ] as const satisfies readonly LocalSyntheticPartnerOutcome[];

  it.each(callbackOutcomes)(
    'persists a signed $status callback',
    async (outcome) => {
      const fixture = createFixture();

      const result = await runLocalSyntheticPartnerHandoff(
        createInput(fixture, outcome)
      );

      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`Expected ${outcome.status} success.`);
      expect(result.persistence).toBe('stored');
      expect(result.artifact).toMatchObject({
        ...fixture.handoff,
        status: outcome.status,
        redirectedAt: initialTime.toISOString(),
        callbackNonce: outcome.callbackNonce,
        callbackIssuedAt: callbackTime.toISOString(),
        callbackExpiresAt: fixture.handoff.expiresAt,
        signerKeyId: fixture.handoff.callbackKeyId
      });
      expect(result.artifact).not.toHaveProperty('rawStateToken');
      expect(result.artifact).not.toHaveProperty('signature');
      if (outcome.status === 'completed') {
        expect(result.artifact).toHaveProperty(
          'opaquePartnerReference',
          outcome.opaquePartnerReference
        );
      } else {
        expect(result.artifact).not.toHaveProperty('opaquePartnerReference');
      }

      const snapshot = fixture.repository.snapshot();
      expect(snapshot?.artifact).toEqual(result.artifact);
      if (
        result.artifact.status !== 'completed' &&
        result.artifact.status !== 'declined' &&
        result.artifact.status !== 'cancelled'
      ) {
        throw new Error('Expected terminal callback artifact.');
      }
      expect(snapshot?.consumedNonce).toEqual({
        partnerId: fixture.handoff.partnerId,
        signerKeyId: fixture.handoff.callbackKeyId,
        callbackNonce: outcome.callbackNonce,
        handoffId: fixture.handoff.handoffId,
        payloadHash: result.artifact.payloadHash,
        consumedAt: callbackTime.toISOString()
      });
      expect(fixture.signer.calls).toBe(1);
    }
  );

  it('persists unavailable without redirecting or invoking the signer', async () => {
    const fixture = createFixture();

    const result = await runLocalSyntheticPartnerHandoff(
      createInput(fixture, { status: 'unavailable' }, () => initialTime)
    );

    expect(result).toEqual({
      ok: true,
      artifact: {
        ...fixture.handoff,
        status: 'unavailable',
        unavailableAt: initialTime.toISOString()
      },
      persistence: 'stored'
    });
    if (!result.ok) throw new Error('Expected unavailable success.');
    expect(fixture.repository.snapshot()).toEqual({
      artifact: result.artifact,
      consumedNonce: null
    });
    expect(fixture.signer.calls).toBe(0);
  });
});

describe('local synthetic partner safety and failures', () => {
  it('rejects a raw state-token mismatch before repository or signer access', async () => {
    const fixture = createFixture();
    const mismatchedRawToken = randomBytes(32).toString('base64url');
    let clockReads = 0;
    const input = createInput(
      fixture,
      {
        status: 'declined',
        callbackNonce: 'nonce:synthetic:mismatch:1'
      },
      () => {
        clockReads += 1;
        throw new Error('Clock must not be read for a state mismatch.');
      }
    );

    const result = await runLocalSyntheticPartnerHandoff({
      ...input,
      rawStateToken: mismatchedRawToken
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'state_mismatch' }
    });
    expect(fixture.repository.loads).toBe(0);
    expect(fixture.repository.commits).toBe(0);
    expect(fixture.repository.snapshot()).toBeNull();
    expect(fixture.signer.calls).toBe(0);
    expect(clockReads).toBe(0);
  });

  it('persists unavailable only when the signer throws after redirect', async () => {
    const fixture = createFixture();
    let signerCalls = 0;
    const signer: PartnerCallbackSignerPort = {
      sign() {
        signerCalls += 1;
        return Promise.reject(new Error('runtime private signer failed'));
      }
    };

    const result = await runLocalSyntheticPartnerHandoff({
      ...createInput(
        fixture,
        {
          status: 'completed',
          callbackNonce: 'nonce:synthetic:signer-failure:1',
          opaquePartnerReference: 'reference:opaque:failure:1'
        },
        sequenceClock(initialTime, callbackTime, unavailableTime)
      ),
      signer
    });

    expect(result).toEqual({
      ok: true,
      artifact: {
        ...fixture.handoff,
        status: 'unavailable',
        redirectedAt: initialTime.toISOString(),
        unavailableAt: unavailableTime.toISOString()
      },
      persistence: 'stored'
    });
    if (!result.ok) throw new Error('Expected unavailable success.');
    expect(fixture.repository.snapshot()).toEqual({
      artifact: result.artifact,
      consumedNonce: null
    });
    expect(signerCalls).toBe(1);
    expect(JSON.stringify(result)).not.toContain(
      'runtime private signer failed'
    );
  });

  it('keeps redirected state when signer fallback persistence fails', async () => {
    const fixture = createFixture();
    fixture.repository.failCommitForStatus(
      'unavailable',
      new Error('database password leaked from unavailable fallback')
    );
    let signerCalls = 0;
    const signer: PartnerCallbackSignerPort = {
      sign() {
        signerCalls += 1;
        return Promise.reject(new Error('runtime private signer failed'));
      }
    };

    const result = await runLocalSyntheticPartnerHandoff({
      ...createInput(
        fixture,
        {
          status: 'completed',
          callbackNonce: 'nonce:synthetic:fallback-persistence:1',
          opaquePartnerReference: 'reference:opaque:fallback-persistence:1'
        },
        sequenceClock(initialTime, callbackTime, unavailableTime)
      ),
      signer
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'persistence_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('database password');
    expect(JSON.stringify(result)).not.toContain('runtime private signer');
    expect(fixture.repository.snapshot()).toEqual({
      artifact: {
        ...fixture.handoff,
        status: 'redirected',
        redirectedAt: initialTime.toISOString()
      },
      consumedNonce: null
    });
    expect(fixture.repository.commits).toBe(3);
    expect(signerCalls).toBe(1);
  });

  it('keeps an invalid returned signature as callback_signature_invalid and redirected', async () => {
    const fixture = createFixture();
    let signerCalls = 0;
    const signer: PartnerCallbackSignerPort = {
      sign() {
        signerCalls += 1;
        return Promise.resolve(Buffer.alloc(64).toString('base64'));
      }
    };

    const result = await runLocalSyntheticPartnerHandoff({
      ...createInput(fixture, {
        status: 'declined',
        callbackNonce: 'nonce:synthetic:bad-signature:1'
      }),
      signer
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'callback_signature_invalid' }
    });
    expect(fixture.repository.snapshot()).toEqual({
      artifact: {
        ...fixture.handoff,
        status: 'redirected',
        redirectedAt: initialTime.toISOString()
      },
      consumedNonce: null
    });
    expect(signerCalls).toBe(1);
  });

  it('keeps a wrong trusted key as callback_key_mismatch and redirected', async () => {
    const fixture = createFixture();
    const wrongKeyPair = generateKeyPairSync('ed25519');
    const wrongTrustedKey = {
      ...fixture.trustedKey,
      keyId: 'key:partner:wrong',
      publicKeyPem: wrongKeyPair.publicKey
        .export({ format: 'pem', type: 'spki' })
        .toString()
    };

    const result = await runLocalSyntheticPartnerHandoff({
      ...createInput(fixture, {
        status: 'cancelled',
        callbackNonce: 'nonce:synthetic:wrong-key:1'
      }),
      trustedKey: wrongTrustedKey
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'callback_key_mismatch' }
    });
    expect(fixture.repository.snapshot()?.artifact).toEqual({
      ...fixture.handoff,
      status: 'redirected',
      redirectedAt: initialTime.toISOString()
    });
    expect(fixture.signer.calls).toBe(1);
  });

  it('keeps an expired clock as handoff_expired without a terminal write', async () => {
    const fixture = createFixture();
    const expiredTime = new Date(fixture.handoff.expiresAt);

    const result = await runLocalSyntheticPartnerHandoff(
      createInput(
        fixture,
        {
          status: 'completed',
          callbackNonce: 'nonce:synthetic:expired:1',
          opaquePartnerReference: 'reference:opaque:expired:1'
        },
        () => expiredTime
      )
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'handoff_expired' }
    });
    expect(fixture.repository.snapshot()).toBeNull();
    expect(fixture.signer.calls).toBe(0);
  });

  it('keeps a repository failure as persistence_unavailable without details', async () => {
    const fixture = createFixture();
    fixture.repository.failNextCommit(
      new Error('database password leaked from repository')
    );

    const result = await runLocalSyntheticPartnerHandoff(
      createInput(fixture, {
        status: 'declined',
        callbackNonce: 'nonce:synthetic:persistence:1'
      })
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'persistence_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('database password');
    expect(fixture.repository.snapshot()).toBeNull();
    expect(fixture.signer.calls).toBe(0);
  });

  it('never serializes the runtime raw token or private key in results or snapshots', async () => {
    const fixture = createFixture();

    const result = await runLocalSyntheticPartnerHandoff(
      createInput(fixture, {
        status: 'completed',
        callbackNonce: 'nonce:synthetic:privacy:1',
        opaquePartnerReference: 'reference:opaque:privacy:1'
      })
    );

    const serialized = JSON.stringify({
      result,
      snapshot: fixture.repository.snapshot()
    });
    expect(serialized).not.toContain(fixture.rawStateToken);
    expect(serialized).not.toContain(fixture.privateKeyExport);
  });

  it.each([
    {
      name: 'an extra prepared-handoff field',
      modify: (input: RunLocalSyntheticPartnerHandoffInput) => {
        return {
          ...input,
          handoff: { ...input.handoff, unexpected: true }
        } as RunLocalSyntheticPartnerHandoffInput;
      }
    },
    {
      name: 'an extra outcome field',
      modify: (input: RunLocalSyntheticPartnerHandoffInput) => {
        return {
          ...input,
          outcome: {
            status: 'declined',
            callbackNonce: 'nonce:synthetic:strict:1',
            unexpected: true
          }
        } as unknown as RunLocalSyntheticPartnerHandoffInput;
      }
    },
    {
      name: 'an empty raw state token',
      modify: (input: RunLocalSyntheticPartnerHandoffInput) => {
        return { ...input, rawStateToken: '' };
      }
    },
    {
      name: 'an overlong raw state token',
      modify: (input: RunLocalSyntheticPartnerHandoffInput) => {
        return { ...input, rawStateToken: 'a'.repeat(4097) };
      }
    }
  ])('rejects $name before effects', async ({ modify }) => {
    const fixture = createFixture();
    const input = modify(
      createInput(fixture, {
        status: 'declined',
        callbackNonce: 'nonce:synthetic:strict:base'
      })
    );

    const result = await runLocalSyntheticPartnerHandoff(input);

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(fixture.repository.loads).toBe(0);
    expect(fixture.repository.commits).toBe(0);
    expect(fixture.repository.snapshot()).toBeNull();
    expect(fixture.signer.calls).toBe(0);
  });

  it('keeps an invalid callback clock as invalid_input and redirected', async () => {
    const fixture = createFixture();

    const result = await runLocalSyntheticPartnerHandoff(
      createInput(
        fixture,
        {
          status: 'declined',
          callbackNonce: 'nonce:synthetic:invalid-clock:1'
        },
        sequenceClock(initialTime, new Date(Number.NaN))
      )
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(fixture.repository.snapshot()?.artifact).toEqual({
      ...fixture.handoff,
      status: 'redirected',
      redirectedAt: initialTime.toISOString()
    });
    expect(fixture.signer.calls).toBe(0);
  });
});
