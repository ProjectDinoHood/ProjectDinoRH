import { describe, expect, it } from 'vitest';
import {
  PostgresPartnerHandoffRepository,
  partnerHandoffArtifactsEqual,
  partnerHandoffCommitSchema
} from './partner-handoffs.js';

const prepared = {
  handoffId: 'handoff:synthetic:durable:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  opaqueSessionId: 'session:synthetic:1',
  partnerOrigin: 'https://partner.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:synthetic:callback:1',
  issuedAt: '2026-07-15T10:00:00.000Z',
  expiresAt: '2026-07-15T10:15:00.000Z',
  status: 'prepared' as const,
  mode: 'local_synthetic' as const,
  productionEnabled: false as const
};

const completePreparedRow = {
  handoff_id: prepared.handoffId,
  tenant_id: prepared.tenantId,
  partner_id: prepared.partnerId,
  offering_id: prepared.offeringId,
  opaque_session_id: prepared.opaqueSessionId,
  partner_origin: prepared.partnerOrigin,
  state_token_sha256: prepared.stateTokenHash,
  callback_key_id: prepared.callbackKeyId,
  issued_at: prepared.issuedAt,
  expires_at: prepared.expiresAt,
  status: prepared.status,
  redirected_at: null,
  unavailable_at: null,
  expired_at: null,
  callback_nonce: null,
  callback_issued_at: null,
  callback_expires_at: null,
  payload_sha256: null,
  signer_key_id: null,
  opaque_partner_reference: null,
  mode: prepared.mode,
  production_enabled: prepared.productionEnabled,
  nonce_partner_id: null,
  nonce_signer_key_id: null,
  nonce_callback_nonce: null,
  nonce_handoff_id: null,
  nonce_payload_sha256: null,
  nonce_consumed_at: null
};

function repositoryReturning(row: Record<string, unknown>) {
  const sql = {
    unsafe: () => Promise.resolve([row])
  } as unknown as ConstructorParameters<
    typeof PostgresPartnerHandoffRepository
  >[0];
  return new PostgresPartnerHandoffRepository(sql);
}

function completeCallbackTerminalRow() {
  return {
    ...completePreparedRow,
    status: 'completed',
    redirected_at: '2026-07-15T10:01:00.000Z',
    callback_nonce: 'nonce:synthetic:durable:1',
    callback_issued_at: '2026-07-15T10:02:00.000Z',
    callback_expires_at: '2026-07-15T10:10:00.000Z',
    payload_sha256: 'b'.repeat(64),
    signer_key_id: prepared.callbackKeyId,
    opaque_partner_reference: 'reference:synthetic:durable:1',
    nonce_partner_id: prepared.partnerId,
    nonce_signer_key_id: prepared.callbackKeyId,
    nonce_callback_nonce: 'nonce:synthetic:durable:1',
    nonce_handoff_id: prepared.handoffId,
    nonce_payload_sha256: 'b'.repeat(64),
    nonce_consumed_at: '2026-07-15T10:02:00.000Z'
  };
}

describe('partner handoff persistence contracts', () => {
  it('accepts an exact canonical compare-and-swap commit', () => {
    expect(
      partnerHandoffCommitSchema.parse({ expected: null, artifact: prepared })
    ).toEqual({ expected: null, artifact: prepared });
    expect(partnerHandoffArtifactsEqual(prepared, { ...prepared })).toBe(true);
  });

  it('rejects noncanonical durable timestamps', () => {
    expect(() =>
      partnerHandoffCommitSchema.parse({
        expected: null,
        artifact: { ...prepared, issuedAt: '2026-07-15T11:00:00+01:00' }
      })
    ).toThrow('Durable handoff timestamps must be canonical UTC.');
  });

  it('detects an exact snapshot difference', () => {
    expect(
      partnerHandoffArtifactsEqual(prepared, {
        ...prepared,
        opaqueSessionId: 'session:synthetic:other'
      })
    ).toBe(false);
  });

  it.each([
    {
      family: 'prepared',
      row: {
        ...completePreparedRow,
        redirected_at: '2026-07-15T10:01:00.000Z'
      }
    },
    {
      family: 'redirected',
      row: {
        ...completePreparedRow,
        status: 'redirected',
        redirected_at: '2026-07-15T10:01:00.000Z',
        expired_at: '2026-07-15T10:15:00.000Z'
      }
    },
    {
      family: 'callback-terminal',
      row: {
        ...completeCallbackTerminalRow(),
        unavailable_at: '2026-07-15T10:03:00.000Z'
      }
    },
    {
      family: 'unavailable',
      row: {
        ...completePreparedRow,
        status: 'unavailable',
        unavailable_at: '2026-07-15T10:03:00.000Z',
        callback_nonce: 'nonce:unexpected:unavailable'
      }
    },
    {
      family: 'expired',
      row: {
        ...completePreparedRow,
        status: 'expired',
        unavailable_at: '2026-07-15T10:03:00.000Z',
        expired_at: '2026-07-15T10:15:00.000Z'
      }
    }
  ])(
    'rejects unexpected non-null persisted state for $family rows',
    async ({ row }) => {
      const repository = repositoryReturning(row);

      await expect(repository.load(prepared.handoffId)).rejects.toThrow();
    }
  );

  it('returns a runtime-frozen loaded snapshot, artifact, and nonce', async () => {
    const repository = repositoryReturning(completeCallbackTerminalRow());

    const snapshot = await repository.load(prepared.handoffId);

    expect(snapshot).not.toBeNull();
    if (!snapshot?.consumedNonce) {
      throw new Error('Expected a callback-terminal snapshot.');
    }
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.artifact)).toBe(true);
    expect(Object.isFrozen(snapshot.consumedNonce)).toBe(true);
    expect(Reflect.set(snapshot, 'consumedNonce', null)).toBe(false);
    expect(Reflect.set(snapshot.artifact, 'status', 'declined')).toBe(false);
    expect(Reflect.set(snapshot.consumedNonce, 'payloadHash', 'c')).toBe(false);
    expect(snapshot.artifact.status).toBe('completed');
    expect(snapshot.consumedNonce.payloadHash).toBe('b'.repeat(64));
  });
});
