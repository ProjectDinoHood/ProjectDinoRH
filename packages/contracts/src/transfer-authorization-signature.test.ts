import { describe, expect, it } from 'vitest';
import { type Address } from 'viem';
import { privateKeyToAccount, sign } from 'viem/accounts';
import { hashTransferAuthorization } from './transfer-authorization-hash.js';
import { verifyTransferAuthorizationSignature } from './transfer-authorization-signature.js';
import type { TransferAuthorization } from './transfer-authorization.js';

const privateKey =
  '0x0000000000000000000000000000000000000000000000000000000000000001' as const;
const account = privateKeyToAccount(privateKey);
const expectedSigner = account.address.toLowerCase();
const otherSigner = '0x0000000000000000000000000000000000000006';
const secp256k1Order =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function replaceSignatureScalar(
  signature: string,
  scalar: 'r' | 's',
  value: bigint
) {
  const hex = value.toString(16).padStart(64, '0');
  return scalar === 'r'
    ? `0x${hex}${signature.slice(66)}`
    : `${signature.slice(0, 66)}${hex}${signature.slice(130)}`;
}

const authorization = {
  authorizationId: 'transfer:synthetic:signature',
  nonce: 'nonce:synthetic:signature',
  offeringId: 'offering:synthetic:signature',
  sender: '0x0000000000000000000000000000000000000001',
  recipient: '0x0000000000000000000000000000000000000002',
  asset: '0x0000000000000000000000000000000000000003',
  policyContract: '0x0000000000000000000000000000000000000005',
  amount: '100',
  category: 'category:synthetic:signature',
  caseId: 'case:synthetic:signature',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:signature',
  policyVersion: 'policy:synthetic:signature',
  termsVersion: 'terms:synthetic:signature',
  domain: {
    name: 'PROJECT DINO Transfer',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000004'
  },
  validAfter: '2026-07-18T00:00:00.000Z',
  deadline: '2026-07-18T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

async function signAuthorization(
  candidate: TransferAuthorization = authorization
) {
  return sign({
    hash: hashTransferAuthorization(
      candidate,
      candidate.domain.verifyingContract as Address
    ),
    privateKey,
    to: 'hex'
  });
}

describe('TransferAuthorization signature verification', () => {
  it('accepts the exact authorization signed by the expected synthetic signer', async () => {
    const result = await verifyTransferAuthorizationSignature({
      authorization,
      signature: await signAuthorization(),
      expectedSigner
    });

    expect(result).toEqual({ ok: true, authorization });
  });

  it('rejects a valid signature for a different expected signer', async () => {
    await expect(
      verifyTransferAuthorizationSignature({
        authorization,
        signature: await signAuthorization(),
        expectedSigner: otherSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'authorization_signature_invalid' }
    });
  });

  it.each([
    ['amount', { ...authorization, amount: '101' }],
    ['category', { ...authorization, category: 'category:synthetic:changed' }],
    [
      'recordkeeper reference',
      {
        ...authorization,
        recordkeeperRef: 'recordkeeper:synthetic:changed'
      }
    ],
    [
      'domain',
      {
        ...authorization,
        domain: {
          ...authorization.domain,
          verifyingContract: '0x0000000000000000000000000000000000000006'
        }
      }
    ]
  ] as const)(
    'rejects a retained signature after a %s mutation',
    async (_name, candidate) => {
      await expect(
        verifyTransferAuthorizationSignature({
          authorization: candidate,
          signature: await signAuthorization(),
          expectedSigner
        })
      ).resolves.toEqual({
        ok: false,
        error: { family: 'authorization_signature_invalid' }
      });
    }
  );

  it('rejects an altered recovery byte', async () => {
    const signature = await signAuthorization();
    const altered = `${signature.slice(0, -2)}${signature.endsWith('1b') ? '1c' : '1b'}`;

    await expect(
      verifyTransferAuthorizationSignature({
        authorization,
        signature: altered,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'authorization_signature_invalid' }
    });
  });

  it('rejects the equivalent high-s signature with flipped recovery parity', async () => {
    const signature = await signAuthorization();
    const lowS = BigInt(`0x${signature.slice(66, 130)}`);
    const highS = secp256k1Order - lowS;
    const malleated = `${replaceSignatureScalar(signature, 's', highS).slice(0, -2)}${signature.endsWith('1b') ? '1c' : '1b'}`;

    await expect(
      verifyTransferAuthorizationSignature({
        authorization,
        signature: malleated,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
  });

  it.each([
    [
      'zero r',
      async () => replaceSignatureScalar(await signAuthorization(), 'r', 0n)
    ],
    [
      'out-of-range r',
      async () =>
        replaceSignatureScalar(await signAuthorization(), 'r', secp256k1Order)
    ],
    [
      'zero s',
      async () => replaceSignatureScalar(await signAuthorization(), 's', 0n)
    ],
    [
      'out-of-range s',
      async () =>
        replaceSignatureScalar(await signAuthorization(), 's', secp256k1Order)
    ],
    ['invalid v', async () => `${(await signAuthorization()).slice(0, -2)}1d`],
    ['wrong length', async () => (await signAuthorization()).slice(0, -2)],
    ['uppercase hex', async () => (await signAuthorization()).toUpperCase()],
    ['mixed-case expected signer', async () => await signAuthorization()],
    ['zero expected signer', async () => await signAuthorization()]
  ] as const)(
    'returns invalid request for %s',
    async (name, signatureFactory) => {
      await expect(
        verifyTransferAuthorizationSignature({
          authorization,
          signature: await signatureFactory(),
          expectedSigner:
            name === 'zero expected signer'
              ? '0x0000000000000000000000000000000000000000'
              : name === 'mixed-case expected signer'
                ? account.address
                : expectedSigner
        })
      ).resolves.toEqual({
        ok: false,
        error: { family: 'invalid_signature_request' }
      });
    }
  );

  it('rejects unknown request and authorization fields', async () => {
    const signature = await signAuthorization();
    await expect(
      verifyTransferAuthorizationSignature({
        authorization,
        signature,
        expectedSigner,
        privateEvidence: 'not-retained'
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
    await expect(
      verifyTransferAuthorizationSignature({
        authorization: { ...authorization, privateEvidence: 'not-retained' },
        signature,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
  });

  it('returns a frozen detached authorization without retaining the signature', async () => {
    const mutableAuthorization = {
      ...authorization,
      domain: {
        ...authorization.domain,
        name: String(authorization.domain.name)
      }
    };
    const signature = await signAuthorization(mutableAuthorization);
    const result = await verifyTransferAuthorizationSignature({
      authorization: mutableAuthorization,
      signature,
      expectedSigner
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    mutableAuthorization.domain.name = 'mutated after verification';
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.authorization)).toBe(true);
    expect(Object.isFrozen(result.authorization.domain)).toBe(true);
    expect(result.authorization.domain.name).toBe('PROJECT DINO Transfer');
    expect(JSON.stringify(result)).not.toContain(signature);
  });

  it('contains hostile input in a frozen value-free failure', async () => {
    const result = await verifyTransferAuthorizationSignature(
      Object.defineProperty({}, 'authorization', {
        enumerable: true,
        get: () => {
          throw new Error('private-sentinel');
        }
      })
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
    if (result.ok) throw new Error('Expected failure.');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-sentinel');
    expect(result).not.toHaveProperty('authorization');
    expect(result).not.toHaveProperty('signature');
    expect(result).not.toHaveProperty('recovered');
    expect(result).not.toHaveProperty('digest');

    const secondResult = await verifyTransferAuthorizationSignature({});
    expect(secondResult).not.toBe(result);
    if (secondResult.ok) throw new Error('Expected failure.');
    expect(secondResult.error).not.toBe(result.error);
  });
});
