import {
  hexToBigInt,
  parseSignature,
  recoverAddress,
  type Address,
  type Hex
} from 'viem';
import { z } from 'zod';
import { hashSubscriptionPermit } from './subscription-permit-hash.js';
import {
  subscriptionPermitSchema,
  type SubscriptionPermit
} from './subscription-permit.js';

const expectedSignerSchema = z
  .string()
  .regex(/^0x[a-f0-9]{40}$/)
  .refine((value) => value !== '0x0000000000000000000000000000000000000000');
const signatureSchema = z.string().regex(/^0x[a-f0-9]{130}$/);
const secp256k1Order =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const maximumCanonicalS =
  0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

export type SubscriptionPermitSignatureVerificationResult =
  | Readonly<{ ok: true; permit: SubscriptionPermit }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family: 'invalid_signature_request' | 'permit_signature_invalid';
      }>;
    }>;

type FailureFamily = Extract<
  SubscriptionPermitSignatureVerificationResult,
  { ok: false }
>['error']['family'];

function failure(
  family: FailureFamily
): SubscriptionPermitSignatureVerificationResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

export async function verifySubscriptionPermitSignature(
  input: unknown
): Promise<SubscriptionPermitSignatureVerificationResult> {
  try {
    const request = z
      .object({
        permit: z.unknown(),
        signature: z.unknown(),
        expectedSigner: z.unknown()
      })
      .strict()
      .safeParse(input);
    if (!request.success) return failure('invalid_signature_request');

    const permit = subscriptionPermitSchema.safeParse(request.data.permit);
    const signature = signatureSchema.safeParse(request.data.signature);
    const expectedSigner = expectedSignerSchema.safeParse(
      request.data.expectedSigner
    );
    if (!permit.success || !signature.success || !expectedSigner.success) {
      return failure('invalid_signature_request');
    }
    if (!signature.data.endsWith('1b') && !signature.data.endsWith('1c')) {
      return failure('invalid_signature_request');
    }

    try {
      const parsedSignature = parseSignature(signature.data as Hex);
      const r = hexToBigInt(parsedSignature.r);
      const s = hexToBigInt(parsedSignature.s);
      if (
        r === 0n ||
        r >= secp256k1Order ||
        s === 0n ||
        s >= secp256k1Order ||
        s > maximumCanonicalS
      ) {
        return failure('invalid_signature_request');
      }
    } catch {
      return failure('invalid_signature_request');
    }

    let recovered: Address;
    try {
      recovered = await recoverAddress({
        hash: hashSubscriptionPermit(
          permit.data,
          permit.data.domain.verifyingContract as Address
        ),
        signature: signature.data as Hex
      });
    } catch {
      return failure('permit_signature_invalid');
    }
    if (recovered.toLowerCase() !== expectedSigner.data) {
      return failure('permit_signature_invalid');
    }

    return Object.freeze({
      ok: true as const,
      permit: Object.freeze({
        ...permit.data,
        domain: Object.freeze({ ...permit.data.domain })
      })
    });
  } catch {
    return failure('invalid_signature_request');
  }
}
