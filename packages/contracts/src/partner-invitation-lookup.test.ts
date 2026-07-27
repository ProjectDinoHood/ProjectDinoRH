import { describe, expect, it } from 'vitest';
import { partnerInvitationLookupRecordSchema } from './partner-invitation-lookup.js';

const invitation = {
  invitationId: 'invitation:synthetic:1',
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  partnerOrigin: 'https://partner.example.test',
  issuedAt: '2026-07-16T08:00:00.000Z',
  expiresAt: '2026-07-16T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const envelope = {
  algorithm: 'Ed25519',
  payloadHash:
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  signerKeyId: 'key:invitation:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt,
  signature: 'c2lnbmF0dXJl'
} as const;

const record = {
  lookupId: 'lookup:synthetic:1',
  handoffId: invitation.handoffId,
  invitation,
  envelope
} as const;

describe('partner invitation lookup record', () => {
  it('accepts the exact independent lookup record', () => {
    expect(partnerInvitationLookupRecordSchema.parse(record)).toEqual(record);
  });

  it.each([
    ['invitation ID', invitation.invitationId],
    ['handoff ID', invitation.handoffId]
  ])('rejects a lookup ID equal to the %s', (_label, lookupId) => {
    expect(() =>
      partnerInvitationLookupRecordSchema.parse({ ...record, lookupId })
    ).toThrow();
  });

  it('rejects a mapped handoff ID that differs from the invitation', () => {
    expect(() =>
      partnerInvitationLookupRecordSchema.parse({
        ...record,
        handoffId: 'handoff:synthetic:other'
      })
    ).toThrow();
  });

  it.each(['issuedAt', 'expiresAt'] as const)(
    'rejects envelope %s disagreement',
    (field) => {
      expect(() =>
        partnerInvitationLookupRecordSchema.parse({
          ...record,
          envelope: {
            ...record.envelope,
            [field]:
              field === 'issuedAt'
                ? '2026-07-16T08:00:01.000Z'
                : '2026-07-16T08:14:59.000Z'
          }
        })
      ).toThrow();
    }
  );

  it.each([
    'rawStateToken',
    'stateTokenHash',
    'opaqueSessionId',
    'callbackKeyId',
    'callbackData',
    'privateKey',
    'trustedKey',
    'publicKeyPem',
    'signature',
    'identityEvidence',
    'agreement',
    'reason',
    'note',
    'supportText',
    'transportUrl'
  ])('rejects prohibited field %s', (field) => {
    expect(() =>
      partnerInvitationLookupRecordSchema.parse({
        ...record,
        [field]: 'prohibited'
      })
    ).toThrow();
  });

  it('rejects unknown fields and production literals', () => {
    expect(() =>
      partnerInvitationLookupRecordSchema.parse({ ...record, extra: true })
    ).toThrow();
    expect(() =>
      partnerInvitationLookupRecordSchema.parse({
        ...record,
        invitation: { ...record.invitation, productionEnabled: true }
      })
    ).toThrow();
  });
});
