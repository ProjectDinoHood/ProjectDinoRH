import { z } from 'zod';
import { publicIdentifierSchema } from './manifests.js';

const address = z.string().regex(/^0x[a-f0-9]{40}$/);
const amount = z.string().regex(/^[1-9]\d{0,77}$/);
const timestamp = z.string().datetime({ offset: true });
const domain = z
  .object({
    name: z.string().min(1).max(120),
    version: z.string().min(1).max(32),
    chainId: z.literal(4663),
    verifyingContract: address
  })
  .strict();

export const transferAuthorizationSchema = z
  .object({
    authorizationId: publicIdentifierSchema,
    nonce: publicIdentifierSchema,
    offeringId: publicIdentifierSchema,
    sender: address,
    recipient: address,
    asset: address,
    policyContract: address,
    amount,
    category: publicIdentifierSchema,
    caseId: publicIdentifierSchema,
    policyEpoch: z.number().int().nonnegative(),
    recordkeeperRef: publicIdentifierSchema,
    policyVersion: publicIdentifierSchema,
    termsVersion: publicIdentifierSchema,
    domain,
    validAfter: timestamp,
    deadline: timestamp,
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict();

export type TransferAuthorization = Readonly<
  z.infer<typeof transferAuthorizationSchema>
>;

export const transferAuthorizationExpectedContextSchema =
  transferAuthorizationSchema
    .omit({ validAfter: true, deadline: true })
    .extend({
      currentPolicyEpoch: z.number().int().nonnegative(),
      usedAuthorizationIds: z.instanceof(Set)
    })
    .strict();

export type TransferAuthorizationValidationResult =
  | Readonly<{ ok: true; authorization: TransferAuthorization }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_authorization'
          | 'authorization_unavailable'
          | 'authorization_not_current'
          | 'authorization_replayed';
      }>;
    }>;

function failure(
  family: Extract<
    TransferAuthorizationValidationResult,
    { ok: false }
  >['error']['family']
): TransferAuthorizationValidationResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

export function validateTransferAuthorization(
  input: unknown
): TransferAuthorizationValidationResult {
  try {
    const request = z
      .object({
        authorization: z.unknown(),
        expected: z.unknown(),
        now: z.unknown()
      })
      .strict()
      .safeParse(input);
    if (!request.success) return failure('invalid_authorization');
    const authorization = transferAuthorizationSchema.safeParse(
      request.data.authorization
    );
    if (!authorization.success) return failure('invalid_authorization');
    const expected = transferAuthorizationExpectedContextSchema.safeParse(
      request.data.expected
    );
    const now = z.instanceof(Date).safeParse(request.data.now);
    if (
      !expected.success ||
      !now.success ||
      !Number.isFinite(now.data.getTime())
    ) {
      return failure('authorization_unavailable');
    }
    const parsedAuthorization = authorization.data;
    const parsedExpected = expected.data;
    const parsedNow = now.data;
    if (
      Date.parse(parsedAuthorization.validAfter) >=
        Date.parse(parsedAuthorization.deadline) ||
      Date.parse(parsedAuthorization.deadline) -
        Date.parse(parsedAuthorization.validAfter) >
        15 * 60 * 1000
    ) {
      return failure('invalid_authorization');
    }
    if (
      parsedNow.getTime() < Date.parse(parsedAuthorization.validAfter) ||
      parsedNow.getTime() >= Date.parse(parsedAuthorization.deadline) ||
      parsedAuthorization.policyEpoch !== parsedExpected.currentPolicyEpoch
    ) {
      return failure('authorization_not_current');
    }
    if (
      parsedExpected.usedAuthorizationIds.has(
        parsedAuthorization.authorizationId
      )
    ) {
      return failure('authorization_replayed');
    }
    const keys = [
      'authorizationId',
      'nonce',
      'offeringId',
      'sender',
      'recipient',
      'asset',
      'policyContract',
      'amount',
      'category',
      'caseId',
      'policyEpoch',
      'recordkeeperRef',
      'policyVersion',
      'termsVersion'
    ] as const;
    if (
      keys.some((key) => parsedAuthorization[key] !== parsedExpected[key]) ||
      JSON.stringify(parsedAuthorization.domain) !==
        JSON.stringify(parsedExpected.domain)
    ) {
      return failure('invalid_authorization');
    }
    return Object.freeze({
      ok: true as const,
      authorization: Object.freeze({
        ...parsedAuthorization,
        domain: Object.freeze({ ...parsedAuthorization.domain })
      })
    });
  } catch {
    return failure('invalid_authorization');
  }
}
