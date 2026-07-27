import { describe, expect, it } from 'vitest';
import {
  partnerInvitationSchema,
  partnerInvitationSignatureFieldsSchema,
  signedPartnerInvitationEnvelopeSchema
} from './partner-invitation.js';

const invitation = {
  invitationId: 'invitation:synthetic:1',
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  partnerOrigin: 'https://partner.synthetic.example',
  issuedAt: '2026-07-16T00:00:00.000Z',
  expiresAt: '2026-07-16T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const signatureFields = {
  algorithm: 'Ed25519',
  payloadHash: 'a'.repeat(64),
  signerKeyId: 'key:invitation:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt
} as const;

const envelope = {
  ...signatureFields,
  signature: 'c2lnbmF0dXJl'
} as const;

const oversizedFractionTimestamp = `2026-07-16T00:00:00.${'1'.repeat(16)}Z`;

const prohibitedInvitationKeys = [
  'opaqueSessionId',
  'stateTokenHash',
  'rawStateToken',
  'callbackKeyId',
  'callbackNonce',
  'callbackEnvelope',
  'name',
  'email',
  'dateOfBirth',
  'taxId',
  'passport',
  'biometric',
  'beneficialOwner',
  'accreditation',
  'sanctions',
  'sourceOfFunds',
  'rawPayload',
  'privateAgreement',
  'rejectionReason',
  'notes',
  'supportCopy',
  'secret',
  'privateKey',
  'transportUrl'
] as const;

describe('partner invitation contracts', () => {
  it('accepts the exact public invitation and maximum window', () => {
    expect(partnerInvitationSchema.parse(invitation)).toEqual(invitation);
  });

  it('keeps signature fields distinct from the signed envelope', () => {
    expect(
      partnerInvitationSignatureFieldsSchema.parse(signatureFields)
    ).toEqual(signatureFields);
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse(envelope)
    ).toThrow();
    expect(signedPartnerInvitationEnvelopeSchema.parse(envelope)).toEqual(
      envelope
    );
    expect(() =>
      signedPartnerInvitationEnvelopeSchema.parse(signatureFields)
    ).toThrow();
  });

  it('rejects zero-length and over-limit invitation windows', () => {
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        expiresAt: invitation.issuedAt
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        expiresAt: '2026-07-16T00:15:00.001Z'
      })
    ).toThrow();
  });

  it('rejects zero-length and over-limit envelope windows', () => {
    expect(() =>
      signedPartnerInvitationEnvelopeSchema.parse({
        ...envelope,
        expiresAt: envelope.issuedAt
      })
    ).toThrow();
    expect(() =>
      signedPartnerInvitationEnvelopeSchema.parse({
        ...envelope,
        expiresAt: '2026-07-16T00:15:00.001Z'
      })
    ).toThrow();
  });

  it('rejects production enablement and non-synthetic modes', () => {
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        productionEnabled: true
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSchema.parse({ ...invitation, mode: 'production' })
    ).toThrow();
  });

  it('rejects malformed invitation public fields', () => {
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        invitationId: 'malformed identifier'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        partnerOrigin: 'https://partner.synthetic.example/'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        issuedAt: 'not-a-timestamp'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSchema.parse({
        ...invitation,
        issuedAt: oversizedFractionTimestamp
      })
    ).toThrow();
  });

  it('rejects malformed signature and envelope fields', () => {
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse({
        ...signatureFields,
        payloadHash: 'A'.repeat(64)
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse({
        ...signatureFields,
        algorithm: 'RSA'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse({
        ...signatureFields,
        signerKeyId: 'malformed identifier'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse({
        ...signatureFields,
        issuedAt: 'not-a-timestamp'
      })
    ).toThrow();
    expect(() =>
      partnerInvitationSignatureFieldsSchema.parse({
        ...signatureFields,
        issuedAt: oversizedFractionTimestamp
      })
    ).toThrow();
    expect(() =>
      signedPartnerInvitationEnvelopeSchema.parse({
        ...envelope,
        signature: 'not base64!'
      })
    ).toThrow();
  });

  it('rejects unknown fields from every contract', () => {
    for (const [schema, fixture] of [
      [partnerInvitationSchema, invitation],
      [partnerInvitationSignatureFieldsSchema, signatureFields],
      [signedPartnerInvitationEnvelopeSchema, envelope]
    ] as const) {
      expect(() => schema.parse({ ...fixture, unexpected: true })).toThrow();
    }
  });

  it('rejects every prohibited private invitation field', () => {
    for (const key of prohibitedInvitationKeys) {
      expect(() =>
        partnerInvitationSchema.parse({ ...invitation, [key]: 'prohibited' })
      ).toThrow();
    }
  });
});
