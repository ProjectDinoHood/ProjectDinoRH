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

export const subscriptionPermitSchema = z
  .object({
    permitId: publicIdentifierSchema,
    nonce: publicIdentifierSchema,
    offeringId: publicIdentifierSchema,
    investor: address,
    asset: address,
    paymentToken: address,
    proceeds: address,
    assetAmount: amount,
    paymentAmount: amount,
    cap: amount,
    policyEpoch: z.number().int().nonnegative(),
    termsVersion: publicIdentifierSchema,
    domain,
    validAfter: timestamp,
    deadline: timestamp,
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict();

export type SubscriptionPermit = Readonly<
  z.infer<typeof subscriptionPermitSchema>
>;

export const subscriptionPermitExpectedContextSchema = subscriptionPermitSchema
  .omit({ validAfter: true, deadline: true })
  .extend({
    currentPolicyEpoch: z.number().int().nonnegative(),
    usedPermitIds: z.instanceof(Set)
  })
  .strict();

export type SubscriptionPermitValidationResult =
  | Readonly<{ ok: true; permit: SubscriptionPermit }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_permit'
          | 'permit_unavailable'
          | 'permit_not_current'
          | 'permit_replayed';
      }>;
    }>;

function failure(
  family: Extract<
    SubscriptionPermitValidationResult,
    { ok: false }
  >['error']['family']
): SubscriptionPermitValidationResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

export function validateSubscriptionPermit(
  input: unknown
): SubscriptionPermitValidationResult {
  try {
    const request = z
      .object({
        permit: z.unknown(),
        expected: z.unknown().optional(),
        now: z.unknown()
      })
      .strict()
      .safeParse(input);
    if (!request.success) return failure('invalid_permit');
    const permit = subscriptionPermitSchema.safeParse(request.data.permit);
    if (!permit.success) return failure('invalid_permit');
    const expected = subscriptionPermitExpectedContextSchema.safeParse(
      request.data.expected
    );
    const now = z.instanceof(Date).safeParse(request.data.now);
    if (
      !expected.success ||
      !now.success ||
      !Number.isFinite(now.data.getTime())
    ) {
      return failure('permit_unavailable');
    }
    const parsedPermit = permit.data;
    const parsedExpected = expected.data;
    const parsedNow = now.data;
    if (
      Date.parse(parsedPermit.validAfter) >=
        Date.parse(parsedPermit.deadline) ||
      Date.parse(parsedPermit.deadline) - Date.parse(parsedPermit.validAfter) >
        15 * 60 * 1000
    ) {
      return failure('invalid_permit');
    }
    if (
      parsedNow.getTime() < Date.parse(parsedPermit.validAfter) ||
      parsedNow.getTime() >= Date.parse(parsedPermit.deadline) ||
      parsedPermit.policyEpoch !== parsedExpected.currentPolicyEpoch
    ) {
      return failure('permit_not_current');
    }
    if (parsedExpected.usedPermitIds.has(parsedPermit.permitId)) {
      return failure('permit_replayed');
    }
    const keys = [
      'permitId',
      'nonce',
      'offeringId',
      'investor',
      'asset',
      'paymentToken',
      'proceeds',
      'assetAmount',
      'paymentAmount',
      'cap',
      'policyEpoch',
      'termsVersion'
    ] as const;
    if (
      keys.some((key) => parsedPermit[key] !== parsedExpected[key]) ||
      JSON.stringify(parsedPermit.domain) !==
        JSON.stringify(parsedExpected.domain)
    ) {
      return failure('invalid_permit');
    }
    return Object.freeze({
      ok: true as const,
      permit: Object.freeze({
        ...parsedPermit,
        domain: Object.freeze({ ...parsedPermit.domain })
      })
    });
  } catch {
    return failure('invalid_permit');
  }
}
