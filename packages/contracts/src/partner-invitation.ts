import { z } from 'zod';
import {
  base64SignatureSchema,
  canonicalSha256Schema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema
} from './manifests.js';
import {
  PARTNER_HANDOFF_MAX_WINDOW_MS,
  partnerOriginSchema,
  partnerTimestampSchema
} from './partner-handoff.js';

function requirePositiveMaximumWindow(
  window: Readonly<{ issuedAt: string; expiresAt: string }>,
  context: z.RefinementCtx
): void {
  const duration = Date.parse(window.expiresAt) - Date.parse(window.issuedAt);
  if (duration <= 0 || duration > PARTNER_HANDOFF_MAX_WINDOW_MS) {
    context.addIssue({
      code: 'custom',
      path: ['expiresAt'],
      message:
        'Invitation window must be positive and no longer than 15 minutes.'
    });
  }
}

export const partnerInvitationSchema = z
  .object({
    invitationId: publicIdentifierSchema,
    handoffId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    partnerId: publicIdentifierSchema,
    offeringId: publicIdentifierSchema,
    partnerOrigin: partnerOriginSchema,
    issuedAt: partnerTimestampSchema,
    expiresAt: partnerTimestampSchema,
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

const partnerInvitationSignatureShape = {
  algorithm: manifestSignatureAlgorithmSchema,
  payloadHash: canonicalSha256Schema,
  signerKeyId: publicIdentifierSchema,
  issuedAt: partnerTimestampSchema,
  expiresAt: partnerTimestampSchema
} as const;

export const partnerInvitationSignatureFieldsSchema = z
  .object(partnerInvitationSignatureShape)
  .strict()
  .superRefine(requirePositiveMaximumWindow);

export const signedPartnerInvitationEnvelopeSchema = z
  .object({
    ...partnerInvitationSignatureShape,
    signature: base64SignatureSchema
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type PartnerInvitation = DeepReadonly<
  z.infer<typeof partnerInvitationSchema>
>;
export type PartnerInvitationSignatureFields = DeepReadonly<
  z.infer<typeof partnerInvitationSignatureFieldsSchema>
>;
export type SignedPartnerInvitationEnvelope = DeepReadonly<
  z.infer<typeof signedPartnerInvitationEnvelopeSchema>
>;
