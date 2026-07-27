import { z } from 'zod';
import {
  validateTransferAuthorization,
  type TransferAuthorization,
  type TransferAuthorizationValidationResult
} from './transfer-authorization.js';
import {
  verifyTransferAuthorizationSignature,
  type TransferAuthorizationSignatureVerificationResult
} from './transfer-authorization-signature.js';
import {
  resolveTransferPolicySigner,
  type TransferPolicyResolutionResult
} from './transfer-policy.js';

type AuthorizationFamily = Extract<
  TransferAuthorizationValidationResult,
  { ok: false }
>['error']['family'];
type PolicyFamily = Extract<
  TransferPolicyResolutionResult,
  { ok: false }
>['error']['family'];
type SignatureFamily = Extract<
  TransferAuthorizationSignatureVerificationResult,
  { ok: false }
>['error']['family'];

export type TransferAuthorizationCoordinationResult =
  | Readonly<{ ok: true; authorization: TransferAuthorization }>
  | Readonly<{
      ok: false;
      stage: 'authorization';
      family: AuthorizationFamily;
    }>
  | Readonly<{ ok: false; stage: 'policy'; family: PolicyFamily }>
  | Readonly<{ ok: false; stage: 'signature'; family: SignatureFamily }>;

type CoordinationFailure = Extract<
  TransferAuthorizationCoordinationResult,
  { ok: false }
>;

const requestSchema = z
  .object({
    authorization: z.unknown(),
    expected: z.unknown(),
    policy: z.unknown(),
    expectedSigner: z.unknown(),
    signature: z.unknown(),
    now: z.unknown()
  })
  .strict();

function failure(value: CoordinationFailure): CoordinationFailure {
  return Object.freeze({ ...value });
}

export async function coordinateTransferAuthorization(
  input: unknown
): Promise<TransferAuthorizationCoordinationResult> {
  let request: z.infer<typeof requestSchema>;
  try {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) {
      return failure({
        ok: false,
        stage: 'authorization',
        family: 'invalid_authorization'
      });
    }
    request = parsed.data;
  } catch {
    return failure({
      ok: false,
      stage: 'authorization',
      family: 'invalid_authorization'
    });
  }

  let authorizationResult: TransferAuthorizationValidationResult;
  try {
    authorizationResult = validateTransferAuthorization({
      authorization: request.authorization,
      expected: request.expected,
      now: request.now
    });
  } catch {
    return failure({
      ok: false,
      stage: 'authorization',
      family: 'invalid_authorization'
    });
  }
  if (!authorizationResult.ok) {
    return failure({
      ok: false,
      stage: 'authorization',
      family: authorizationResult.error.family
    });
  }

  let policyResult: TransferPolicyResolutionResult;
  try {
    policyResult = resolveTransferPolicySigner({
      authorization: authorizationResult.authorization,
      policy: request.policy,
      expectedSigner: request.expectedSigner,
      now: request.now
    });
  } catch {
    return failure({
      ok: false,
      stage: 'policy',
      family: 'invalid_policy_request'
    });
  }
  if (!policyResult.ok) {
    return failure({
      ok: false,
      stage: 'policy',
      family: policyResult.error.family
    });
  }

  let signatureResult: TransferAuthorizationSignatureVerificationResult;
  try {
    signatureResult = await verifyTransferAuthorizationSignature({
      authorization: authorizationResult.authorization,
      signature: request.signature,
      expectedSigner: policyResult.expectedSigner
    });
  } catch {
    return failure({
      ok: false,
      stage: 'signature',
      family: 'invalid_signature_request'
    });
  }
  if (!signatureResult.ok) {
    return failure({
      ok: false,
      stage: 'signature',
      family: signatureResult.error.family
    });
  }

  return Object.freeze({
    ok: true as const,
    authorization: Object.freeze({
      ...signatureResult.authorization,
      domain: Object.freeze({ ...signatureResult.authorization.domain })
    })
  });
}
