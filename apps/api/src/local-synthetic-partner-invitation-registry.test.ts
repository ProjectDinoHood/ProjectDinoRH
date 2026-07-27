import { generateKeyPairSync, sign as signMessage } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload
} from './partner-invitation-verifier.js';
import { resolvePartnerInvitation } from './partner-invitation-resolver.js';
import { createLocalSyntheticPartnerInvitationRegistry } from './local-synthetic-partner-invitation-registry.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({
  type: 'spki',
  format: 'pem'
});

const invitation = {
  invitationId: 'invitation:synthetic:1',
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  partnerOrigin: 'https://partner.example',
  issuedAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-01-01T00:10:00.000Z',
  mode: 'local_synthetic' as const,
  productionEnabled: false as const
};

const payloadHashResult = hashPartnerInvitationPayload(invitation);
if (!payloadHashResult.ok) throw new Error('Test invitation hash failed.');
const signatureMessageResult = createPartnerInvitationSignatureMessage({
  algorithm: 'Ed25519',
  payloadHash: payloadHashResult.payloadHash,
  signerKeyId: 'key:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt
});
if (!signatureMessageResult.ok) {
  throw new Error('Test signature message failed.');
}

const lookupRecord = {
  lookupId: 'lookup:synthetic:1',
  handoffId: invitation.handoffId,
  invitation,
  envelope: {
    algorithm: 'Ed25519' as const,
    payloadHash: payloadHashResult.payloadHash,
    signerKeyId: 'key:synthetic:1',
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt,
    signature: signMessage(
      null,
      signatureMessageResult.message,
      privateKey
    ).toString('base64')
  }
};

const preparedHandoff = {
  handoffId: invitation.handoffId,
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  opaqueSessionId: 'session:synthetic:1',
  partnerOrigin: invitation.partnerOrigin,
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'callback-key:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt,
  mode: 'local_synthetic' as const,
  productionEnabled: false as const,
  status: 'prepared' as const
};

const directoryEntry = {
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  partnerOrigin: invitation.partnerOrigin,
  invitationKey: {
    keyId: lookupRecord.envelope.signerKeyId,
    algorithm: 'Ed25519' as const,
    tenantId: invitation.tenantId,
    offeringId: invitation.offeringId,
    publicKeyPem,
    validFrom: '2029-12-31T23:59:00.000Z',
    validUntil: '2030-01-01T00:11:00.000Z',
    mode: 'local_synthetic' as const,
    productionEnabled: false as const
  },
  validFrom: '2029-12-31T23:59:00.000Z',
  validUntil: '2030-01-01T00:11:00.000Z',
  mode: 'local_synthetic' as const,
  productionEnabled: false as const
};

type Mutable<T> = T extends string
  ? string
  : T extends boolean
    ? boolean
    : T extends readonly (infer Item)[]
      ? Mutable<Item>[]
      : T extends object
        ? { -readonly [Key in keyof T]: Mutable<T[Key]> } & Record<
            string,
            unknown
          >
        : T;

type MutableRegistryInput = {
  lookupRecords: [
    Mutable<typeof lookupRecord>,
    ...Array<Mutable<typeof lookupRecord>>
  ];
  handoffs: [
    Mutable<typeof preparedHandoff>,
    ...Array<Mutable<typeof preparedHandoff>>
  ];
  directoryEntries: [
    Mutable<typeof directoryEntry>,
    ...Array<Mutable<typeof directoryEntry>>
  ];
};

function validInput(): MutableRegistryInput {
  return {
    lookupRecords: [structuredClone(lookupRecord)],
    handoffs: [structuredClone(preparedHandoff)],
    directoryEntries: [structuredClone(directoryEntry)]
  };
}

function expectInvalid(input: unknown): void {
  try {
    createLocalSyntheticPartnerInvitationRegistry(
      input as MutableRegistryInput
    );
    throw new Error('Expected registry construction to fail.');
  } catch (error) {
    expect(error).toEqual(new Error('Invalid local synthetic registry.'));
    expect(Object.hasOwn(error as object, 'cause')).toBe(false);
  }
}

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const nested of Object.values(value)) expectDeepFrozen(nested);
}

describe('createLocalSyntheticPartnerInvitationRegistry', () => {
  it('constructs the three lookup ports and resolves owned values', async () => {
    const registry = createLocalSyntheticPartnerInvitationRegistry({
      lookupRecords: [lookupRecord],
      handoffs: [preparedHandoff],
      directoryEntries: [directoryEntry]
    });

    expect(await registry.invitationLookup.load(lookupRecord.lookupId)).toEqual(
      lookupRecord
    );
    expect(
      await registry.handoffLookup.load(preparedHandoff.handoffId)
    ).toEqual(preparedHandoff);
    expect(
      await registry.partnerDirectory.find({
        tenantId: preparedHandoff.tenantId,
        partnerId: preparedHandoff.partnerId,
        offeringId: preparedHandoff.offeringId
      })
    ).toEqual(directoryEntry);
    expect(await registry.invitationLookup.load('lookup:missing')).toBeNull();
    expect(await registry.handoffLookup.load('handoff:missing')).toBeNull();
    expect(
      await registry.partnerDirectory.find({
        tenantId: preparedHandoff.tenantId,
        partnerId: preparedHandoff.partnerId,
        offeringId: 'offering:missing'
      })
    ).toBeNull();
  });

  it.each([
    [
      'duplicate lookup IDs',
      (input: MutableRegistryInput) => {
        input.lookupRecords.push(structuredClone(input.lookupRecords[0]));
      }
    ],
    [
      'duplicate invitation IDs',
      (input: MutableRegistryInput) => {
        const duplicate = structuredClone(input.lookupRecords[0]);
        duplicate.lookupId = 'lookup:synthetic:2';
        duplicate.handoffId = 'handoff:synthetic:2';
        duplicate.invitation.handoffId = duplicate.handoffId;
        input.lookupRecords.push(duplicate);
      }
    ],
    [
      'duplicate handoff IDs',
      (input: MutableRegistryInput) => {
        input.handoffs.push(structuredClone(input.handoffs[0]));
      }
    ],
    [
      'duplicate directory scopes',
      (input: MutableRegistryInput) => {
        input.directoryEntries.push(structuredClone(input.directoryEntries[0]));
      }
    ],
    [
      'a lookup ID colliding with an invitation ID',
      (input: MutableRegistryInput) => {
        const record = structuredClone(input.lookupRecords[0]);
        record.lookupId = lookupRecord.invitation.invitationId;
        record.invitation.invitationId = 'invitation:synthetic:2';
        record.handoffId = 'handoff:synthetic:2';
        record.invitation.handoffId = record.handoffId;
        input.lookupRecords.push(record);
      }
    ],
    [
      'a lookup ID colliding with a handoff ID',
      (input: MutableRegistryInput) => {
        const record = structuredClone(input.lookupRecords[0]);
        record.lookupId = preparedHandoff.handoffId;
        record.invitation.invitationId = 'invitation:synthetic:2';
        record.handoffId = 'handoff:synthetic:2';
        record.invitation.handoffId = record.handoffId;
        input.lookupRecords.push(record);
      }
    ],
    [
      'an invitation ID colliding with a handoff ID',
      (input: MutableRegistryInput) => {
        const record = structuredClone(input.lookupRecords[0]);
        record.lookupId = 'lookup:synthetic:2';
        record.invitation.invitationId = preparedHandoff.handoffId;
        record.handoffId = 'handoff:synthetic:2';
        record.invitation.handoffId = record.handoffId;
        input.lookupRecords.push(record);
      }
    ],
    [
      'a mismatched handoff mapping',
      (input: MutableRegistryInput) => {
        input.lookupRecords[0].handoffId = 'handoff:synthetic:2';
      }
    ],
    [
      'a handoff tenant mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].tenantId = 'tenant:synthetic:2';
      }
    ],
    [
      'a handoff partner mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].partnerId = 'partner:synthetic:2';
      }
    ],
    [
      'a handoff offering mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].offeringId = 'offering:synthetic:2';
      }
    ],
    [
      'a handoff origin mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].partnerOrigin = 'https://other.example';
      }
    ],
    [
      'a handoff issued-at mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].issuedAt = '2030-01-01T00:01:00.000Z';
      }
    ],
    [
      'a handoff expiry mismatch',
      (input: MutableRegistryInput) => {
        input.handoffs[0].expiresAt = '2030-01-01T00:09:00.000Z';
      }
    ],
    [
      'a directory origin mismatch',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].partnerOrigin = 'https://other.example';
      }
    ],
    [
      'a signer key ID mismatch',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.keyId = 'key:synthetic:2';
      }
    ],
    [
      'a key tenant mismatch',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.tenantId = 'tenant:synthetic:2';
      }
    ],
    [
      'a key offering mismatch',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.offeringId =
          'offering:synthetic:2';
      }
    ],
    [
      'directory validity starting after invitation issue',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].validFrom = '2030-01-01T00:00:00.001Z';
      }
    ],
    [
      'directory validity ending before invitation expiry',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].validUntil = '2030-01-01T00:09:59.999Z';
      }
    ],
    [
      'directory revocation before invitation expiry',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].revokedAt = '2030-01-01T00:09:59.999Z';
      }
    ],
    [
      'key validity starting after invitation issue',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.validFrom =
          '2030-01-01T00:00:00.001Z';
      }
    ],
    [
      'key validity ending before invitation expiry',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.validUntil =
          '2030-01-01T00:09:59.999Z';
      }
    ],
    [
      'key revocation before invitation expiry',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.revokedAt =
          '2030-01-01T00:09:59.999Z';
      }
    ],
    [
      'an inverted key window on an unreferenced directory entry',
      (input: MutableRegistryInput) => {
        const entry = structuredClone(input.directoryEntries[0]);
        entry.partnerId = 'partner:synthetic:2';
        entry.invitationKey.validFrom = '2030-01-01T00:12:00.000Z';
        entry.invitationKey.validUntil = '2030-01-01T00:11:00.000Z';
        input.directoryEntries.push(entry);
      }
    ],
    [
      'a pre-validity key revocation on an unreferenced directory entry',
      (input: MutableRegistryInput) => {
        const entry = structuredClone(input.directoryEntries[0]);
        entry.partnerId = 'partner:synthetic:2';
        entry.invitationKey.revokedAt = '2029-12-31T23:58:59.999Z';
        input.directoryEntries.push(entry);
      }
    ],
    [
      'a key tenant mismatch on an unreferenced directory entry',
      (input: MutableRegistryInput) => {
        const entry = structuredClone(input.directoryEntries[0]);
        entry.partnerId = 'partner:synthetic:2';
        entry.invitationKey.tenantId = 'tenant:synthetic:2';
        input.directoryEntries.push(entry);
      }
    ],
    [
      'a key offering mismatch on an unreferenced directory entry',
      (input: MutableRegistryInput) => {
        const entry = structuredClone(input.directoryEntries[0]);
        entry.partnerId = 'partner:synthetic:2';
        entry.invitationKey.offeringId = 'offering:synthetic:2';
        input.directoryEntries.push(entry);
      }
    ],
    [
      'an unknown lookup field',
      (input: MutableRegistryInput) => {
        input.lookupRecords[0].unknown = true;
      }
    ],
    [
      'an unknown handoff field',
      (input: MutableRegistryInput) => {
        input.handoffs[0].unknown = true;
      }
    ],
    [
      'an unknown directory field',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].unknown = true;
      }
    ],
    [
      'an unknown invitation key field',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.unknown = true;
      }
    ],
    [
      'a production-enabled invitation',
      (input: MutableRegistryInput) => {
        input.lookupRecords[0].invitation.productionEnabled = true;
      }
    ],
    [
      'a production-enabled handoff',
      (input: MutableRegistryInput) => {
        input.handoffs[0].productionEnabled = true;
      }
    ],
    [
      'a production-enabled directory entry',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].productionEnabled = true;
      }
    ],
    [
      'a production-enabled invitation key',
      (input: MutableRegistryInput) => {
        input.directoryEntries[0].invitationKey.productionEnabled = true;
      }
    ]
  ])('rejects %s', (_name, mutate) => {
    const input = validInput();
    mutate(input);
    expectInvalid(input);
  });

  it('accepts validity and revocation exactly on invitation boundaries', () => {
    const input = validInput();
    input.directoryEntries[0].validFrom = invitation.issuedAt;
    input.directoryEntries[0].validUntil = invitation.expiresAt;
    input.directoryEntries[0].revokedAt = invitation.expiresAt;
    input.directoryEntries[0].invitationKey.validFrom = invitation.issuedAt;
    input.directoryEntries[0].invitationKey.validUntil = invitation.expiresAt;
    input.directoryEntries[0].invitationKey.revokedAt = invitation.expiresAt;

    expect(() =>
      createLocalSyntheticPartnerInvitationRegistry(input)
    ).not.toThrow();
  });

  it('redacts proxy and throwing-getter failures without retaining causes', () => {
    const sentinel = 'sentinel registry exception';
    const proxy = new Proxy(validInput(), {
      get() {
        throw new Error(sentinel);
      }
    });
    expectInvalid(proxy);

    const throwingGetter = {
      get lookupRecords(): never {
        throw new Error(sentinel);
      },
      handoffs: [preparedHandoff],
      directoryEntries: [directoryEntry]
    };
    expectInvalid(throwingGetter);
  });

  it('owns construction input and returns fresh deeply frozen values', async () => {
    const input = validInput();
    const lookupSnapshot = structuredClone(input.lookupRecords[0]);
    const handoffSnapshot = structuredClone(input.handoffs[0]);
    const directorySnapshot = structuredClone(input.directoryEntries[0]);
    const registry = createLocalSyntheticPartnerInvitationRegistry(input);

    input.lookupRecords[0].lookupId = 'lookup:mutated';
    input.lookupRecords[0].invitation.tenantId = 'tenant:mutated';
    input.lookupRecords[0].envelope.signerKeyId = 'key:mutated';
    input.handoffs[0].partnerId = 'partner:mutated';
    input.directoryEntries[0].partnerOrigin = 'https://mutated.example';
    input.directoryEntries[0].invitationKey.publicKeyPem = 'mutated';
    input.lookupRecords.splice(0, 1);
    input.handoffs.splice(0, 1);
    input.directoryEntries.splice(0, 1);

    const firstLookup = await registry.invitationLookup.load(
      lookupRecord.lookupId
    );
    const secondLookup = await registry.invitationLookup.load(
      lookupRecord.lookupId
    );
    const firstHandoff = await registry.handoffLookup.load(
      preparedHandoff.handoffId
    );
    const secondHandoff = await registry.handoffLookup.load(
      preparedHandoff.handoffId
    );
    const scope = {
      tenantId: preparedHandoff.tenantId,
      partnerId: preparedHandoff.partnerId,
      offeringId: preparedHandoff.offeringId
    };
    const firstDirectory = await registry.partnerDirectory.find(scope);
    const secondDirectory = await registry.partnerDirectory.find(scope);

    expect(firstLookup).toEqual(lookupSnapshot);
    expect(firstHandoff).toEqual(handoffSnapshot);
    expect(firstDirectory).toEqual(directorySnapshot);
    expect(secondLookup).toEqual(firstLookup);
    expect(secondHandoff).toEqual(firstHandoff);
    expect(secondDirectory).toEqual(firstDirectory);
    expect(secondLookup).not.toBe(firstLookup);
    expect(secondHandoff).not.toBe(firstHandoff);
    expect(secondDirectory).not.toBe(firstDirectory);
    expectDeepFrozen(firstLookup);
    expectDeepFrozen(secondLookup);
    expectDeepFrozen(firstHandoff);
    expectDeepFrozen(secondHandoff);
    expectDeepFrozen(firstDirectory);
    expectDeepFrozen(secondDirectory);
  });

  it('exposes only three independently frozen port adapters', () => {
    const registry =
      createLocalSyntheticPartnerInvitationRegistry(validInput());

    expect(Reflect.ownKeys(registry).sort()).toEqual([
      'handoffLookup',
      'invitationLookup',
      'partnerDirectory'
    ]);
    expect(Reflect.ownKeys(registry.invitationLookup)).toEqual(['load']);
    expect(Reflect.ownKeys(registry.handoffLookup)).toEqual(['load']);
    expect(Reflect.ownKeys(registry.partnerDirectory)).toEqual(['find']);
    expect(Object.isFrozen(registry)).toBe(true);
    expect(Object.isFrozen(registry.invitationLookup)).toBe(true);
    expect(Object.isFrozen(registry.handoffLookup)).toBe(true);
    expect(Object.isFrozen(registry.partnerDirectory)).toBe(true);
  });

  it('composes with repeat resolver calls without changing its adapters', async () => {
    const registry =
      createLocalSyntheticPartnerInvitationRegistry(validInput());
    const adapters = [
      registry.invitationLookup,
      registry.handoffLookup,
      registry.partnerDirectory
    ];

    const first = await resolvePartnerInvitation({
      lookupId: lookupRecord.lookupId,
      now: new Date(lookupRecord.invitation.issuedAt),
      invitationLookup: registry.invitationLookup,
      handoffLookup: registry.handoffLookup,
      partnerDirectory: registry.partnerDirectory
    });
    const second = await resolvePartnerInvitation({
      lookupId: lookupRecord.lookupId,
      now: new Date(lookupRecord.invitation.issuedAt),
      invitationLookup: registry.invitationLookup,
      handoffLookup: registry.handoffLookup,
      partnerDirectory: registry.partnerDirectory
    });

    const expected = {
      ok: true,
      lookupId: lookupRecord.lookupId,
      invitation: {
        ...lookupRecord.invitation,
        signerKeyId: lookupRecord.envelope.signerKeyId
      }
    };
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
    expect(second).not.toBe(first);
    if (first.ok && second.ok) {
      expect(second.invitation).not.toBe(first.invitation);
    }
    expect(adapters).toEqual([
      registry.invitationLookup,
      registry.handoffLookup,
      registry.partnerDirectory
    ]);
    expect(adapters.every(Object.isFrozen)).toBe(true);
  });
});
