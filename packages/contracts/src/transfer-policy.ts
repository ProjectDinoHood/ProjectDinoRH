import { z } from 'zod';
import { publicIdentifierSchema } from './manifests.js';
import {
  transferAuthorizationSchema,
  type TransferAuthorization
} from './transfer-authorization.js';

const addressSchema = z
  .string()
  .regex(/^0x[a-f0-9]{40}$/)
  .refine((value) => value !== '0x0000000000000000000000000000000000000000');
const timestampSchema = z.string().datetime({ offset: true, precision: 3 });

const policySignerSchema = z
  .object({
    address: addressSchema,
    validFrom: timestampSchema,
    validUntil: timestampSchema,
    revokedAt: timestampSchema.optional()
  })
  .strict();

export const transferPolicySnapshotSchema = z
  .object({
    asset: addressSchema,
    policyContract: addressSchema,
    policyVersion: publicIdentifierSchema,
    policyEpoch: z.number().int().nonnegative(),
    category: publicIdentifierSchema,
    frozen: z.boolean(),
    validFrom: timestampSchema,
    validUntil: timestampSchema,
    revokedAt: timestampSchema.optional(),
    signers: z.array(policySignerSchema).min(1).max(16),
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict();

type PolicySigner = Readonly<z.infer<typeof policySignerSchema>>;

export type TransferPolicySnapshot = Readonly<
  Omit<z.infer<typeof transferPolicySnapshotSchema>, 'signers'> & {
    signers: ReadonlyArray<PolicySigner>;
  }
>;

export type TransferPolicyResolutionResult =
  | Readonly<{ ok: true; expectedSigner: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_policy_request'
          | 'authorization_policy_mismatch'
          | 'transfer_policy_frozen'
          | 'transfer_category_unavailable'
          | 'transfer_signer_unavailable';
      }>;
    }>;

type FailureFamily = Extract<
  TransferPolicyResolutionResult,
  { ok: false }
>['error']['family'];

function failure(family: FailureFamily): TransferPolicyResolutionResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

type PolicyWindow = Readonly<{
  validFrom: string;
  validUntil: string;
  revokedAt?: string | undefined;
}>;

function hasValidWindow(value: PolicyWindow) {
  const validFrom = Date.parse(value.validFrom);
  const validUntil = Date.parse(value.validUntil);
  if (validFrom >= validUntil) return false;
  if (value.revokedAt === undefined) return true;

  const revokedAt = Date.parse(value.revokedAt);
  return revokedAt >= validFrom && revokedAt <= validUntil;
}

function hasValidPolicyInvariants(policy: TransferPolicySnapshot) {
  if (!hasValidWindow(policy)) return false;
  if (policy.signers.some((candidate) => !hasValidWindow(candidate))) {
    return false;
  }

  return (
    new Set(policy.signers.map((candidate) => candidate.address)).size ===
    policy.signers.length
  );
}

function isActive(value: PolicyWindow, now: number) {
  return (
    now >= Date.parse(value.validFrom) &&
    now < Date.parse(value.validUntil) &&
    (value.revokedAt === undefined || now < Date.parse(value.revokedAt))
  );
}

function matchesAuthorization(
  authorization: TransferAuthorization,
  policy: TransferPolicySnapshot
) {
  return (
    authorization.asset === policy.asset &&
    authorization.policyContract === policy.policyContract &&
    authorization.policyVersion === policy.policyVersion &&
    authorization.policyEpoch === policy.policyEpoch &&
    authorization.category === policy.category
  );
}

export function resolveTransferPolicySigner(
  input: unknown
): TransferPolicyResolutionResult {
  try {
    const request = z
      .object({
        authorization: z.unknown(),
        policy: z.unknown(),
        expectedSigner: z.unknown(),
        now: z.unknown()
      })
      .strict()
      .safeParse(input);
    if (!request.success) return failure('invalid_policy_request');

    const authorization = transferAuthorizationSchema.safeParse(
      request.data.authorization
    );
    const policy = transferPolicySnapshotSchema.safeParse(request.data.policy);
    const expectedSigner = addressSchema.safeParse(request.data.expectedSigner);
    const now = z.instanceof(Date).safeParse(request.data.now);
    if (
      !authorization.success ||
      !policy.success ||
      !expectedSigner.success ||
      !now.success ||
      !Number.isFinite(now.data.getTime())
    ) {
      return failure('invalid_policy_request');
    }

    if (!hasValidPolicyInvariants(policy.data)) {
      return failure('invalid_policy_request');
    }

    if (!matchesAuthorization(authorization.data, policy.data)) {
      return failure('authorization_policy_mismatch');
    }
    if (policy.data.frozen) return failure('transfer_policy_frozen');
    if (!isActive(policy.data, now.data.getTime())) {
      return failure('transfer_category_unavailable');
    }

    const activeSigner = policy.data.signers.find(
      (candidate) =>
        candidate.address === expectedSigner.data &&
        isActive(candidate, now.data.getTime())
    );
    if (!activeSigner) return failure('transfer_signer_unavailable');

    return Object.freeze({
      ok: true as const,
      expectedSigner: expectedSigner.data
    });
  } catch {
    return failure('invalid_policy_request');
  }
}
