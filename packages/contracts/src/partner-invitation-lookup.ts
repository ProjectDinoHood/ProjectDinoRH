import { z } from 'zod';
import { publicIdentifierSchema } from './manifests.js';
import {
  partnerInvitationSchema,
  signedPartnerInvitationEnvelopeSchema
} from './partner-invitation.js';

export const partnerInvitationLookupRecordSchema = z
  .object({
    lookupId: publicIdentifierSchema,
    handoffId: publicIdentifierSchema,
    invitation: partnerInvitationSchema,
    envelope: signedPartnerInvitationEnvelopeSchema
  })
  .strict()
  .superRefine((record, context) => {
    if (
      record.lookupId === record.invitation.invitationId ||
      record.lookupId === record.handoffId
    ) {
      context.addIssue({
        code: 'custom',
        path: ['lookupId'],
        message: 'Lookup identity must be independent.'
      });
    }
    if (record.handoffId !== record.invitation.handoffId) {
      context.addIssue({
        code: 'custom',
        path: ['handoffId'],
        message: 'Mapped handoff identity must match the invitation.'
      });
    }
    if (
      record.envelope.issuedAt !== record.invitation.issuedAt ||
      record.envelope.expiresAt !== record.invitation.expiresAt
    ) {
      context.addIssue({
        code: 'custom',
        path: ['envelope'],
        message: 'Envelope window must match the invitation.'
      });
    }
  });

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type PartnerInvitationLookupRecord = DeepReadonly<
  z.infer<typeof partnerInvitationLookupRecordSchema>
>;
