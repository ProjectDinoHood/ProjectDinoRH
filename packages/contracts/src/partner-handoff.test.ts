import { describe, expect, it } from 'vitest';
import {
  PARTNER_HANDOFF_MAX_WINDOW_MS,
  partnerCallbackPayloadSchema,
  partnerCallbackSignatureFieldsSchema,
  partnerHandoffCommandSchema,
  partnerHandoffSchema,
  partnerOriginSchema,
  partnerTimestampSchema,
  preparedPartnerHandoffSchema,
  signedPartnerCallbackEnvelopeSchema
} from './partner-handoff.js';

const preparedHandoff = {
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  opaqueSessionId: 'session:opaque:1',
  partnerOrigin: 'https://partner.synthetic.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:partner:1',
  issuedAt: '2026-07-15T00:00:00.000Z',
  expiresAt: '2026-07-15T00:15:00.000Z',
  status: 'prepared',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const redirectedHandoff = {
  ...preparedHandoff,
  status: 'redirected',
  redirectedAt: '2026-07-15T00:01:00.000Z'
} as const;

const callbackStateFields = {
  redirectedAt: redirectedHandoff.redirectedAt,
  callbackNonce: 'nonce:synthetic:1',
  callbackIssuedAt: '2026-07-15T00:05:00.000Z',
  callbackExpiresAt: preparedHandoff.expiresAt,
  payloadHash: 'b'.repeat(64),
  signerKeyId: 'key:partner:1'
} as const;

const completedHandoff = {
  ...preparedHandoff,
  ...callbackStateFields,
  status: 'completed',
  opaquePartnerReference: 'reference:opaque:1'
} as const;

const declinedHandoff = {
  ...preparedHandoff,
  ...callbackStateFields,
  status: 'declined'
} as const;

const cancelledHandoff = {
  ...preparedHandoff,
  ...callbackStateFields,
  status: 'cancelled'
} as const;

const unavailableHandoff = {
  ...preparedHandoff,
  status: 'unavailable',
  redirectedAt: redirectedHandoff.redirectedAt,
  unavailableAt: '2026-07-15T00:02:00.000Z'
} as const;

const expiredHandoff = {
  ...preparedHandoff,
  status: 'expired',
  redirectedAt: redirectedHandoff.redirectedAt,
  expiredAt: preparedHandoff.expiresAt
} as const;

const callbackPayload = {
  handoffId: preparedHandoff.handoffId,
  tenantId: preparedHandoff.tenantId,
  partnerId: preparedHandoff.partnerId,
  offeringId: preparedHandoff.offeringId,
  opaqueSessionId: preparedHandoff.opaqueSessionId,
  partnerOrigin: preparedHandoff.partnerOrigin,
  stateTokenHash: preparedHandoff.stateTokenHash,
  callbackNonce: 'nonce:synthetic:1',
  issuedAt: '2026-07-15T00:05:00.000Z',
  expiresAt: preparedHandoff.expiresAt,
  status: 'completed',
  opaquePartnerReference: 'reference:opaque:1'
} as const;

const callbackSignatureFields = {
  algorithm: 'Ed25519',
  payloadHash: 'b'.repeat(64),
  signerKeyId: 'key:partner:1',
  issuedAt: callbackPayload.issuedAt,
  expiresAt: callbackPayload.expiresAt
} as const;

const signedCallbackEnvelope = {
  ...callbackSignatureFields,
  signature: 'c2lnbmF0dXJl'
} as const;

const oversizedFractionTimestamp = `2026-07-15T00:00:00.${'1'.repeat(16)}Z`;

const commands = [
  {
    kind: 'prepare_handoff',
    handoff: preparedHandoff,
    now: preparedHandoff.issuedAt
  },
  {
    kind: 'record_redirect',
    handoffId: preparedHandoff.handoffId,
    tenantId: preparedHandoff.tenantId,
    partnerOrigin: preparedHandoff.partnerOrigin,
    stateTokenHash: preparedHandoff.stateTokenHash,
    redirectedAt: redirectedHandoff.redirectedAt
  },
  {
    kind: 'mark_unavailable',
    handoffId: preparedHandoff.handoffId,
    tenantId: preparedHandoff.tenantId,
    unavailableAt: unavailableHandoff.unavailableAt
  },
  {
    kind: 'expire_handoff',
    handoffId: preparedHandoff.handoffId,
    tenantId: preparedHandoff.tenantId,
    now: preparedHandoff.expiresAt
  }
] as const;

describe('partner handoff contracts', () => {
  it('accepts the exact maximum synthetic handoff window', () => {
    expect(PARTNER_HANDOFF_MAX_WINDOW_MS).toBe(15 * 60 * 1000);
    expect(
      partnerTimestampSchema.safeParse('2026-07-15T00:00:00.123456789+05:00')
        .success
    ).toBe(true);
    expect(
      partnerTimestampSchema.safeParse(oversizedFractionTimestamp).success
    ).toBe(false);
    expect(preparedPartnerHandoffSchema.parse(preparedHandoff)).toEqual(
      preparedHandoff
    );
  });

  it('rejects zero, over-limit, and non-normalized origin windows', () => {
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        expiresAt: preparedHandoff.issuedAt
      })
    ).toThrow();
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        expiresAt: '2026-07-15T00:15:00.001Z'
      })
    ).toThrow();
    for (const origin of [
      'http://partner.synthetic.example',
      'https://partner.synthetic.example/',
      'https://user@partner.synthetic.example',
      'https://partner.synthetic.example/path',
      'https://partner.synthetic.example?query=1',
      'https://partner.synthetic.example#fragment'
    ]) {
      expect(() => partnerOriginSchema.parse(origin)).toThrow();
    }
  });

  it('requires a completed reference and forbids it on other results', () => {
    const common = {
      handoffId: preparedHandoff.handoffId,
      tenantId: preparedHandoff.tenantId,
      partnerId: preparedHandoff.partnerId,
      offeringId: preparedHandoff.offeringId,
      opaqueSessionId: preparedHandoff.opaqueSessionId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      stateTokenHash: preparedHandoff.stateTokenHash,
      callbackNonce: 'nonce:synthetic:1',
      issuedAt: '2026-07-15T00:05:00.000Z',
      expiresAt: preparedHandoff.expiresAt
    } as const;
    expect(
      partnerCallbackPayloadSchema.parse({
        ...common,
        status: 'completed',
        opaquePartnerReference: 'reference:opaque:1'
      })
    ).toBeDefined();
    expect(() =>
      partnerCallbackPayloadSchema.parse({ ...common, status: 'completed' })
    ).toThrow();
    expect(() =>
      partnerCallbackPayloadSchema.parse({
        ...common,
        status: 'declined',
        opaquePartnerReference: 'reference:prohibited'
      })
    ).toThrow();
  });

  it('accepts every allowlisted handoff state', () => {
    for (const handoff of [
      preparedHandoff,
      redirectedHandoff,
      completedHandoff,
      declinedHandoff,
      cancelledHandoff,
      unavailableHandoff,
      expiredHandoff
    ]) {
      expect(partnerHandoffSchema.parse(handoff)).toEqual(handoff);
    }
  });

  it('accepts only the exact non-callback commands', () => {
    for (const command of commands) {
      expect(partnerHandoffCommandSchema.parse(command)).toEqual(command);
      expect(() =>
        partnerHandoffCommandSchema.parse({ ...command, unexpected: true })
      ).toThrow();
    }
  });

  it('keeps unsigned signing fields distinct from the signed envelope', () => {
    expect(
      partnerCallbackSignatureFieldsSchema.parse(callbackSignatureFields)
    ).toEqual(callbackSignatureFields);
    expect(() =>
      partnerCallbackSignatureFieldsSchema.parse(signedCallbackEnvelope)
    ).toThrow();
    expect(
      signedPartnerCallbackEnvelopeSchema.parse(signedCallbackEnvelope)
    ).toEqual(signedCallbackEnvelope);
    expect(() =>
      signedPartnerCallbackEnvelopeSchema.parse(callbackSignatureFields)
    ).toThrow();
  });

  it('rejects invalid callback and envelope windows', () => {
    for (const schemaAndFixture of [
      [partnerCallbackPayloadSchema, callbackPayload],
      [signedPartnerCallbackEnvelopeSchema, signedCallbackEnvelope]
    ] as const) {
      const [schema, fixture] = schemaAndFixture;
      expect(() =>
        schema.parse({ ...fixture, expiresAt: fixture.issuedAt })
      ).toThrow();
      expect(() =>
        schema.parse({
          ...fixture,
          expiresAt: '2026-07-15T00:20:00.001Z'
        })
      ).toThrow();
    }
  });

  it('rejects malformed public fields and production modes', () => {
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        handoffId: 'malformed identifier'
      })
    ).toThrow();
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        stateTokenHash: 'A'.repeat(64)
      })
    ).toThrow();
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        issuedAt: 'not-a-timestamp'
      })
    ).toThrow();
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        productionEnabled: true
      })
    ).toThrow();
    expect(() =>
      preparedPartnerHandoffSchema.parse({
        ...preparedHandoff,
        mode: 'production'
      })
    ).toThrow();
  });

  it('bounds every partner handoff artifact timestamp', () => {
    for (const [fixture, fields] of [
      [preparedHandoff, ['issuedAt', 'expiresAt']],
      [redirectedHandoff, ['issuedAt', 'expiresAt', 'redirectedAt']],
      [
        completedHandoff,
        [
          'issuedAt',
          'expiresAt',
          'redirectedAt',
          'callbackIssuedAt',
          'callbackExpiresAt'
        ]
      ],
      [
        declinedHandoff,
        [
          'issuedAt',
          'expiresAt',
          'redirectedAt',
          'callbackIssuedAt',
          'callbackExpiresAt'
        ]
      ],
      [
        cancelledHandoff,
        [
          'issuedAt',
          'expiresAt',
          'redirectedAt',
          'callbackIssuedAt',
          'callbackExpiresAt'
        ]
      ],
      [
        unavailableHandoff,
        ['issuedAt', 'expiresAt', 'redirectedAt', 'unavailableAt']
      ],
      [expiredHandoff, ['issuedAt', 'expiresAt', 'redirectedAt', 'expiredAt']]
    ] as const) {
      for (const field of fields) {
        expect(
          partnerHandoffSchema.safeParse({
            ...fixture,
            [field]: oversizedFractionTimestamp
          }).success
        ).toBe(false);
      }
    }
  });

  it('bounds callback, envelope, and command timestamps', () => {
    for (const [schema, fixture, fields] of [
      [
        partnerCallbackPayloadSchema,
        callbackPayload,
        ['issuedAt', 'expiresAt']
      ],
      [
        partnerCallbackSignatureFieldsSchema,
        callbackSignatureFields,
        ['issuedAt', 'expiresAt']
      ],
      [
        signedPartnerCallbackEnvelopeSchema,
        signedCallbackEnvelope,
        ['issuedAt', 'expiresAt']
      ]
    ] as const) {
      for (const field of fields) {
        expect(
          schema.safeParse({
            ...fixture,
            [field]: oversizedFractionTimestamp
          }).success
        ).toBe(false);
      }
    }

    for (const [command, field] of [
      [commands[0], 'now'],
      [commands[1], 'redirectedAt'],
      [commands[2], 'unavailableAt'],
      [commands[3], 'now']
    ] as const) {
      expect(
        partnerHandoffCommandSchema.safeParse({
          ...command,
          [field]: oversizedFractionTimestamp
        }).success
      ).toBe(false);
    }
  });

  it('rejects prohibited private fields at every untrusted boundary', () => {
    const boundaries = [
      [preparedPartnerHandoffSchema, preparedHandoff],
      [partnerHandoffSchema, redirectedHandoff],
      [partnerHandoffSchema, completedHandoff],
      [partnerHandoffSchema, declinedHandoff],
      [partnerHandoffSchema, cancelledHandoff],
      [partnerHandoffSchema, unavailableHandoff],
      [partnerHandoffSchema, expiredHandoff],
      [partnerCallbackPayloadSchema, callbackPayload],
      [partnerCallbackSignatureFieldsSchema, callbackSignatureFields],
      [signedPartnerCallbackEnvelopeSchema, signedCallbackEnvelope],
      ...commands.map(
        (command) => [partnerHandoffCommandSchema, command] as const
      )
    ] as const;
    const prohibitedFields = [
      'rawStateToken',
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
      'notes'
    ] as const;

    for (const [schema, fixture] of boundaries) {
      for (const field of prohibitedFields) {
        expect(() =>
          schema.parse({ ...fixture, [field]: 'prohibited' })
        ).toThrow();
      }
    }
  });
});
