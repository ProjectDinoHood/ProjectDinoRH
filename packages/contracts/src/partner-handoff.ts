import { z } from 'zod';
import {
  base64SignatureSchema,
  canonicalSha256Schema,
  isoDateTimeSchema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema
} from './manifests.js';

type URL = Readonly<{
  protocol: string;
  username: string;
  password: string;
  pathname: string;
  search: string;
  hash: string;
  origin: string;
}>;

declare const URL: new (value: string) => URL;

export const PARTNER_HANDOFF_MAX_WINDOW_MS = 15 * 60 * 1000;
export const partnerTimestampSchema = isoDateTimeSchema.max(35);

export const partnerOriginSchema = z
  .string()
  .max(2048)
  .superRefine((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'Origin is invalid.' });
      return;
    }
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.pathname !== '/' ||
      url.search !== '' ||
      url.hash !== '' ||
      url.origin !== value
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Origin is not normalized.'
      });
    }
  });

const handoffIdentityShape = {
  handoffId: publicIdentifierSchema,
  tenantId: publicIdentifierSchema,
  partnerId: publicIdentifierSchema,
  offeringId: publicIdentifierSchema,
  opaqueSessionId: publicIdentifierSchema,
  partnerOrigin: partnerOriginSchema,
  stateTokenHash: canonicalSha256Schema,
  callbackKeyId: publicIdentifierSchema,
  issuedAt: partnerTimestampSchema,
  expiresAt: partnerTimestampSchema,
  mode: z.literal('local_synthetic'),
  productionEnabled: z.literal(false)
} as const;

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
        'Expiration window must be positive and no longer than 15 minutes.'
    });
  }
}

function requirePositiveMaximumCallbackWindow(
  window: Readonly<{ callbackIssuedAt: string; callbackExpiresAt: string }>,
  context: z.RefinementCtx
): void {
  const duration =
    Date.parse(window.callbackExpiresAt) - Date.parse(window.callbackIssuedAt);
  if (duration <= 0 || duration > PARTNER_HANDOFF_MAX_WINDOW_MS) {
    context.addIssue({
      code: 'custom',
      path: ['callbackExpiresAt'],
      message: 'Callback window must be positive and no longer than 15 minutes.'
    });
  }
}

export const preparedPartnerHandoffSchema = z
  .object({
    ...handoffIdentityShape,
    status: z.literal('prepared')
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

export const redirectedPartnerHandoffSchema = z
  .object({
    ...handoffIdentityShape,
    status: z.literal('redirected'),
    redirectedAt: partnerTimestampSchema
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

const terminalCallbackStateShape = {
  ...handoffIdentityShape,
  redirectedAt: partnerTimestampSchema,
  callbackNonce: publicIdentifierSchema,
  callbackIssuedAt: partnerTimestampSchema,
  callbackExpiresAt: partnerTimestampSchema,
  payloadHash: canonicalSha256Schema,
  signerKeyId: publicIdentifierSchema
} as const;

export const completedPartnerHandoffSchema = z
  .object({
    ...terminalCallbackStateShape,
    status: z.literal('completed'),
    opaquePartnerReference: publicIdentifierSchema
  })
  .strict()
  .superRefine((handoff, context) => {
    requirePositiveMaximumWindow(handoff, context);
    requirePositiveMaximumCallbackWindow(handoff, context);
  });

export const declinedPartnerHandoffSchema = z
  .object({
    ...terminalCallbackStateShape,
    status: z.literal('declined')
  })
  .strict()
  .superRefine((handoff, context) => {
    requirePositiveMaximumWindow(handoff, context);
    requirePositiveMaximumCallbackWindow(handoff, context);
  });

export const cancelledPartnerHandoffSchema = z
  .object({
    ...terminalCallbackStateShape,
    status: z.literal('cancelled')
  })
  .strict()
  .superRefine((handoff, context) => {
    requirePositiveMaximumWindow(handoff, context);
    requirePositiveMaximumCallbackWindow(handoff, context);
  });

export const unavailablePartnerHandoffSchema = z
  .object({
    ...handoffIdentityShape,
    status: z.literal('unavailable'),
    redirectedAt: partnerTimestampSchema.optional(),
    unavailableAt: partnerTimestampSchema
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

export const expiredPartnerHandoffSchema = z
  .object({
    ...handoffIdentityShape,
    status: z.literal('expired'),
    redirectedAt: partnerTimestampSchema.optional(),
    expiredAt: partnerTimestampSchema
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

export const partnerHandoffSchema = z.discriminatedUnion('status', [
  preparedPartnerHandoffSchema,
  redirectedPartnerHandoffSchema,
  completedPartnerHandoffSchema,
  declinedPartnerHandoffSchema,
  cancelledPartnerHandoffSchema,
  unavailablePartnerHandoffSchema,
  expiredPartnerHandoffSchema
]);

const callbackIdentityShape = {
  handoffId: publicIdentifierSchema,
  tenantId: publicIdentifierSchema,
  partnerId: publicIdentifierSchema,
  offeringId: publicIdentifierSchema,
  opaqueSessionId: publicIdentifierSchema,
  partnerOrigin: partnerOriginSchema,
  stateTokenHash: canonicalSha256Schema,
  callbackNonce: publicIdentifierSchema,
  issuedAt: partnerTimestampSchema,
  expiresAt: partnerTimestampSchema
} as const;

export const partnerCallbackPayloadSchema = z
  .discriminatedUnion('status', [
    z
      .object({
        ...callbackIdentityShape,
        status: z.literal('completed'),
        opaquePartnerReference: publicIdentifierSchema
      })
      .strict(),
    z
      .object({ ...callbackIdentityShape, status: z.literal('declined') })
      .strict(),
    z
      .object({ ...callbackIdentityShape, status: z.literal('cancelled') })
      .strict()
  ])
  .superRefine(requirePositiveMaximumWindow);

const partnerCallbackSignatureShape = {
  algorithm: manifestSignatureAlgorithmSchema,
  payloadHash: canonicalSha256Schema,
  signerKeyId: publicIdentifierSchema,
  issuedAt: partnerTimestampSchema,
  expiresAt: partnerTimestampSchema
} as const;

export const partnerCallbackSignatureFieldsSchema = z
  .object(partnerCallbackSignatureShape)
  .strict();

export const signedPartnerCallbackEnvelopeSchema = z
  .object({
    ...partnerCallbackSignatureShape,
    signature: base64SignatureSchema
  })
  .strict()
  .superRefine(requirePositiveMaximumWindow);

export const preparePartnerHandoffCommandSchema = z
  .object({
    kind: z.literal('prepare_handoff'),
    handoff: preparedPartnerHandoffSchema,
    now: partnerTimestampSchema
  })
  .strict();

export const recordPartnerRedirectCommandSchema = z
  .object({
    kind: z.literal('record_redirect'),
    handoffId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    partnerOrigin: partnerOriginSchema,
    stateTokenHash: canonicalSha256Schema,
    redirectedAt: partnerTimestampSchema
  })
  .strict();

export const markPartnerUnavailableCommandSchema = z
  .object({
    kind: z.literal('mark_unavailable'),
    handoffId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    unavailableAt: partnerTimestampSchema
  })
  .strict();

export const expirePartnerHandoffCommandSchema = z
  .object({
    kind: z.literal('expire_handoff'),
    handoffId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    now: partnerTimestampSchema
  })
  .strict();

export const partnerHandoffCommandSchema = z.discriminatedUnion('kind', [
  preparePartnerHandoffCommandSchema,
  recordPartnerRedirectCommandSchema,
  markPartnerUnavailableCommandSchema,
  expirePartnerHandoffCommandSchema
]);

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type PreparedPartnerHandoff = DeepReadonly<
  z.infer<typeof preparedPartnerHandoffSchema>
>;
export type RedirectedPartnerHandoff = DeepReadonly<
  z.infer<typeof redirectedPartnerHandoffSchema>
>;
export type PartnerHandoff = DeepReadonly<z.infer<typeof partnerHandoffSchema>>;
export type PartnerCallbackPayload = DeepReadonly<
  z.infer<typeof partnerCallbackPayloadSchema>
>;
export type PartnerCallbackSignatureFields = DeepReadonly<
  z.infer<typeof partnerCallbackSignatureFieldsSchema>
>;
export type SignedPartnerCallbackEnvelope = DeepReadonly<
  z.infer<typeof signedPartnerCallbackEnvelopeSchema>
>;
export type PartnerHandoffCommand = DeepReadonly<
  z.infer<typeof partnerHandoffCommandSchema>
>;
