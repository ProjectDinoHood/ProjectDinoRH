import { describe, expect, it } from 'vitest';
import { type Address } from 'viem';
import { privateKeyToAccount, sign } from 'viem/accounts';
import { hashSubscriptionPermit } from './subscription-permit-hash.js';
import { verifySubscriptionPermitSignature } from './subscription-permit-signature.js';
import type { SubscriptionPermit } from './subscription-permit.js';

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

const permit = {
  permitId: 'permit:synthetic:signature',
  nonce: 'nonce:synthetic:signature',
  offeringId: 'offering:synthetic:signature',
  investor: '0x0000000000000000000000000000000000000001',
  asset: '0x0000000000000000000000000000000000000002',
  paymentToken: '0x0000000000000000000000000000000000000003',
  proceeds: '0x0000000000000000000000000000000000000004',
  assetAmount: '100',
  paymentAmount: '250',
  cap: '1000',
  policyEpoch: 3,
  termsVersion: 'terms:synthetic:signature',
  domain: {
    name: 'PROJECT DINO Subscription',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000005'
  },
  validAfter: '2026-07-17T08:00:00.000Z',
  deadline: '2026-07-17T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

async function signPermit(candidate: SubscriptionPermit = permit) {
  return sign({
    hash: hashSubscriptionPermit(
      candidate,
      candidate.domain.verifyingContract as Address
    ),
    privateKey,
    to: 'hex'
  });
}

describe('SubscriptionPermit signature verification', () => {
  it('accepts the exact permit signed by the expected synthetic signer', async () => {
    const result = await verifySubscriptionPermitSignature({
      permit,
      signature: await signPermit(),
      expectedSigner
    });

    expect(result).toEqual({ ok: true, permit });
  });

  it('rejects a valid signature for a different expected signer', async () => {
    await expect(
      verifySubscriptionPermitSignature({
        permit,
        signature: await signPermit(),
        expectedSigner: otherSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'permit_signature_invalid' }
    });
  });

  it.each([
    ['body', { ...permit, paymentAmount: '251' }],
    [
      'domain',
      {
        ...permit,
        domain: {
          ...permit.domain,
          verifyingContract: '0x0000000000000000000000000000000000000006'
        }
      }
    ]
  ] as const)(
    'rejects a retained signature after a %s mutation',
    async (_name, candidate) => {
      await expect(
        verifySubscriptionPermitSignature({
          permit: candidate,
          signature: await signPermit(),
          expectedSigner
        })
      ).resolves.toEqual({
        ok: false,
        error: { family: 'permit_signature_invalid' }
      });
    }
  );

  it('rejects an altered recovery byte', async () => {
    const signature = await signPermit();
    const altered = `${signature.slice(0, -2)}${signature.endsWith('1b') ? '1c' : '1b'}`;

    await expect(
      verifySubscriptionPermitSignature({
        permit,
        signature: altered,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'permit_signature_invalid' }
    });
  });

  it('rejects the equivalent high-s signature with flipped recovery parity', async () => {
    const signature = await signPermit();
    const lowS = BigInt(`0x${signature.slice(66, 130)}`);
    const highS = secp256k1Order - lowS;
    const malleated = `${replaceSignatureScalar(signature, 's', highS).slice(0, -2)}${signature.endsWith('1b') ? '1c' : '1b'}`;

    await expect(
      verifySubscriptionPermitSignature({
        permit,
        signature: malleated,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
  });

  it.each([
    ['zero r', async () => replaceSignatureScalar(await signPermit(), 'r', 0n)],
    [
      'out-of-range r',
      async () =>
        replaceSignatureScalar(await signPermit(), 'r', secp256k1Order)
    ],
    ['zero s', async () => replaceSignatureScalar(await signPermit(), 's', 0n)],
    [
      'out-of-range s',
      async () =>
        replaceSignatureScalar(await signPermit(), 's', secp256k1Order)
    ],
    ['invalid v', async () => `${(await signPermit()).slice(0, -2)}1d`],
    ['wrong length', async () => (await signPermit()).slice(0, -2)],
    ['uppercase hex', async () => (await signPermit()).toUpperCase()],
    ['mixed-case expected signer', async () => await signPermit()],
    ['zero expected signer', async () => await signPermit()]
  ] as const)(
    'returns invalid request for %s',
    async (name, signatureFactory) => {
      await expect(
        verifySubscriptionPermitSignature({
          permit,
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

  it('rejects unknown request and permit fields', async () => {
    const signature = await signPermit();
    await expect(
      verifySubscriptionPermitSignature({
        permit,
        signature,
        expectedSigner,
        privateEvidence: 'not-retained'
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
    await expect(
      verifySubscriptionPermitSignature({
        permit: { ...permit, privateEvidence: 'not-retained' },
        signature,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature_request' }
    });
  });

  it('returns a frozen detached permit without retaining the signature', async () => {
    const mutablePermit = {
      ...permit,
      domain: { ...permit.domain, name: String(permit.domain.name) }
    };
    const signature = await signPermit(mutablePermit);
    const result = await verifySubscriptionPermitSignature({
      permit: mutablePermit,
      signature,
      expectedSigner
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    mutablePermit.domain.name = 'mutated after verification';
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.permit)).toBe(true);
    expect(Object.isFrozen(result.permit.domain)).toBe(true);
    expect(result.permit.domain.name).toBe('PROJECT DINO Subscription');
    expect(JSON.stringify(result)).not.toContain(signature);
  });

  it('contains hostile input in a frozen value-free failure', async () => {
    const result = await verifySubscriptionPermitSignature(
      Object.defineProperty({}, 'permit', {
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
    expect(result).not.toHaveProperty('permit');
    expect(result).not.toHaveProperty('signature');
    expect(result).not.toHaveProperty('recovered');
    expect(result).not.toHaveProperty('digest');

    const secondResult = await verifySubscriptionPermitSignature({});
    expect(secondResult).not.toBe(result);
    if (secondResult.ok) throw new Error('Expected failure.');
    expect(secondResult.error).not.toBe(result.error);
  });
});
