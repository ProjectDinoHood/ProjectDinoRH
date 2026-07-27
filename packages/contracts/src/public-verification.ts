/// <reference types="node" />

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  schemaVersionSchema
} from './manifests.js';

const dateInputSchema = z
  .union([isoDateTimeSchema, z.date()])
  .transform((value) => new Date(value).toISOString());

const canonicalTimestampSchema = isoDateTimeSchema.refine(
  (value) => value === new Date(value).toISOString(),
  'Public evidence timestamps must be canonical UTC.'
);

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const publicEvidenceCategorySchema = z.enum([
  'chain_state',
  'signed_manifest',
  'public_document',
  'public_official_statement'
]);

export const publicFindingStateSchema = z.enum(['draft', 'open']);

export const publicFindingTypeSchema = z.enum([
  'source_conflict',
  'manifest_mismatch',
  'onchain_discrepancy',
  'document_inconsistency'
]);

const publicFindingSummaryCodeSchema = z.enum([
  'conflicting_public_source',
  'manifest_digest_mismatch'
]);

const publicEvidenceInputSchema = z
  .object({
    category: publicEvidenceCategorySchema,
    sourceRef: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    publishedAt: dateInputSchema
  })
  .strict();

export const publicEvidenceSchema = z
  .object({
    id: z.string().regex(/^evidence:[a-f0-9]{64}$/),
    category: publicEvidenceCategorySchema,
    sourceRef: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    publishedAt: canonicalTimestampSchema,
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `evidence:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public evidence ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Public evidence hash does not match its fields.'
      });
    }
  });

const publicFindingInputSchema = z
  .object({
    submitterRef: publicIdentifierSchema,
    type: publicFindingTypeSchema,
    summaryCode: publicFindingSummaryCodeSchema,
    policyVersion: schemaVersionSchema,
    state: publicFindingStateSchema,
    openedAt: dateInputSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20)
  })
  .strict();

export const publicFindingSchema = z
  .object({
    id: z.string().regex(/^finding:[a-f0-9]{64}$/),
    submitterRef: publicIdentifierSchema,
    type: publicFindingTypeSchema,
    summaryCode: publicFindingSummaryCodeSchema,
    policyVersion: schemaVersionSchema,
    state: publicFindingStateSchema,
    openedAt: canonicalTimestampSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20),
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `finding:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public finding ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Public finding hash does not match its fields.'
      });
    }
  });

export const publicFindingResponseKindSchema = z.enum([
  'acknowledgement',
  'evidence_submission'
]);

const publicFindingResponseInputSchema = z
  .object({
    finding: publicFindingSchema,
    responderRef: publicIdentifierSchema,
    kind: publicFindingResponseKindSchema,
    policyVersion: schemaVersionSchema,
    respondedAt: dateInputSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20)
  })
  .strict()
  .superRefine((value, context) => {
    if (value.finding.state !== 'open') {
      context.addIssue({
        code: 'custom',
        path: ['finding', 'state'],
        message: 'Responses require an open public finding.'
      });
    }
  })
  .transform(({ finding, ...response }) => ({
    findingId: finding.id,
    ...response
  }));

export const publicFindingResponseSchema = z
  .object({
    id: z.string().regex(/^response:[a-f0-9]{64}$/),
    findingId: z.string().regex(/^finding:[a-f0-9]{64}$/),
    responderRef: publicIdentifierSchema,
    kind: publicFindingResponseKindSchema,
    policyVersion: schemaVersionSchema,
    respondedAt: canonicalTimestampSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20),
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `response:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public finding response ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Public finding response hash does not match its fields.'
      });
    }
  });

export const publicFindingChallengeReasonSchema = z.enum([
  'conflicting_public_evidence',
  'material_public_evidence_omitted'
]);

const publicFindingChallengeInputSchema = z
  .object({
    finding: publicFindingSchema,
    challengerRef: publicIdentifierSchema,
    reasonCode: publicFindingChallengeReasonSchema,
    policyVersion: schemaVersionSchema,
    challengedAt: dateInputSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20)
  })
  .strict()
  .superRefine((value, context) => {
    if (value.finding.state !== 'open') {
      context.addIssue({
        code: 'custom',
        path: ['finding', 'state'],
        message: 'Challenges require an open public finding.'
      });
    }
    const challengeIds = value.evidence.map(({ id }) => id);
    if (new Set(challengeIds).size !== challengeIds.length) {
      context.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'Challenge evidence IDs must be unique.'
      });
    }
    const findingIds = new Set(value.finding.evidence.map(({ id }) => id));
    if (challengeIds.every((id) => findingIds.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'Challenges require new public evidence.'
      });
    }
  })
  .transform(({ finding, ...challenge }) => ({
    findingId: finding.id,
    ...challenge
  }));

export const publicFindingChallengeSchema = z
  .object({
    id: z.string().regex(/^challenge:[a-f0-9]{64}$/),
    findingId: z.string().regex(/^finding:[a-f0-9]{64}$/),
    challengerRef: publicIdentifierSchema,
    reasonCode: publicFindingChallengeReasonSchema,
    policyVersion: schemaVersionSchema,
    challengedAt: canonicalTimestampSchema,
    evidence: z.array(publicEvidenceSchema).min(1).max(20),
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const challengeIds = value.evidence.map(({ id }) => id);
    if (new Set(challengeIds).size !== challengeIds.length) {
      context.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'Challenge evidence IDs must be unique.'
      });
    }
    const { id, evidenceHash, ...content } = value;
    if (id !== `challenge:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public finding challenge ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Public finding challenge hash does not match its fields.'
      });
    }
  });

export const publicFindingModerationReasonSchema = z.enum([
  'spam_or_duplicate',
  'harassment_or_doxxing_risk',
  'private_data_exposure_risk',
  'manipulation_indicator'
]);

const moderationTargetEvidenceIdSchema = z
  .string()
  .regex(/^evidence:[a-f0-9]{64}$/);

const publicFindingModerationSignalInputSchema = z
  .object({
    finding: publicFindingSchema,
    reporterRef: publicIdentifierSchema,
    reasonCode: publicFindingModerationReasonSchema,
    policyVersion: schemaVersionSchema,
    signaledAt: dateInputSchema,
    targetEvidenceIds: z.array(moderationTargetEvidenceIdSchema).min(1).max(20)
  })
  .strict()
  .superRefine((value, context) => {
    if (value.finding.state !== 'open') {
      context.addIssue({
        code: 'custom',
        path: ['finding', 'state'],
        message: 'Moderation signals require an open public finding.'
      });
    }
    const targetIds = new Set(value.targetEvidenceIds);
    if (targetIds.size !== value.targetEvidenceIds.length) {
      context.addIssue({
        code: 'custom',
        path: ['targetEvidenceIds'],
        message: 'Moderation signal target evidence IDs must be unique.'
      });
    }
    const findingEvidenceIds = new Set(
      value.finding.evidence.map(({ id }) => id)
    );
    if ([...targetIds].some((id) => !findingEvidenceIds.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['targetEvidenceIds'],
        message: 'Moderation signal targets must belong to the public finding.'
      });
    }
  })
  .transform(({ finding, ...signal }) => ({
    findingId: finding.id,
    ...signal
  }));

export const publicFindingModerationSignalSchema = z
  .object({
    id: z.string().regex(/^moderation-signal:[a-f0-9]{64}$/),
    findingId: z.string().regex(/^finding:[a-f0-9]{64}$/),
    reporterRef: publicIdentifierSchema,
    reasonCode: publicFindingModerationReasonSchema,
    policyVersion: schemaVersionSchema,
    signaledAt: canonicalTimestampSchema,
    targetEvidenceIds: z.array(moderationTargetEvidenceIdSchema).min(1).max(20),
    signalHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    if (
      new Set(value.targetEvidenceIds).size !== value.targetEvidenceIds.length
    ) {
      context.addIssue({
        code: 'custom',
        path: ['targetEvidenceIds'],
        message: 'Moderation signal target evidence IDs must be unique.'
      });
    }
    const { id, signalHash, ...content } = value;
    if (id !== `moderation-signal:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public finding moderation signal ID is invalid.'
      });
    }
    if (signalHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['signalHash'],
        message:
          'Public finding moderation signal hash does not match its fields.'
      });
    }
  });

const publicFindingCorrectionInputSchema = z
  .object({
    finding: publicFindingSchema,
    proposerRef: publicIdentifierSchema,
    policyVersion: schemaVersionSchema,
    proposedAt: dateInputSchema,
    replacesEvidenceIds: z
      .array(z.string().regex(/^evidence:[a-f0-9]{64}$/))
      .min(1)
      .max(20),
    replacementEvidence: z.array(publicEvidenceSchema).min(1).max(20)
  })
  .strict()
  .superRefine((value, context) => {
    if (value.finding.state !== 'open') {
      context.addIssue({
        code: 'custom',
        path: ['finding', 'state'],
        message: 'Corrections require an open public finding.'
      });
    }
    const targetIds = new Set(value.replacesEvidenceIds);
    if (targetIds.size !== value.replacesEvidenceIds.length) {
      context.addIssue({
        code: 'custom',
        path: ['replacesEvidenceIds'],
        message: 'Correction target evidence IDs must be unique.'
      });
    }
    const findingEvidenceIds = new Set(
      value.finding.evidence.map(({ id }) => id)
    );
    if ([...targetIds].some((id) => !findingEvidenceIds.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['replacesEvidenceIds'],
        message: 'Correction targets must belong to the public finding.'
      });
    }
    if (value.replacementEvidence.some(({ id }) => targetIds.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['replacementEvidence'],
        message: 'Replacement evidence cannot retain a target evidence ID.'
      });
    }
  })
  .transform(({ finding, ...correction }) => ({
    findingId: finding.id,
    ...correction
  }));

export const publicFindingCorrectionSchema = z
  .object({
    id: z.string().regex(/^correction:[a-f0-9]{64}$/),
    findingId: z.string().regex(/^finding:[a-f0-9]{64}$/),
    proposerRef: publicIdentifierSchema,
    policyVersion: schemaVersionSchema,
    proposedAt: canonicalTimestampSchema,
    replacesEvidenceIds: z
      .array(z.string().regex(/^evidence:[a-f0-9]{64}$/))
      .min(1)
      .max(20),
    replacementEvidence: z.array(publicEvidenceSchema).min(1).max(20),
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `correction:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public finding correction ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Public finding correction hash does not match its fields.'
      });
    }
  });

export type PublicEvidence = Readonly<z.infer<typeof publicEvidenceSchema>>;
export type PublicFinding = Readonly<z.infer<typeof publicFindingSchema>>;
export type PublicFindingResponse = Readonly<
  z.infer<typeof publicFindingResponseSchema>
>;
export type PublicFindingChallenge = Readonly<
  z.infer<typeof publicFindingChallengeSchema>
>;
export type PublicFindingModerationSignal = Readonly<
  z.infer<typeof publicFindingModerationSignalSchema>
>;
export type PublicFindingCorrection = Readonly<
  z.infer<typeof publicFindingCorrectionSchema>
>;
export type PublicFindingDuplicateResult = Readonly<
  | { kind: 'new'; finding: PublicFinding }
  | { kind: 'duplicate'; finding: PublicFinding }
>;

export function createPublicEvidence(input: unknown): PublicEvidence {
  const content = publicEvidenceInputSchema.parse(input);
  const id = `evidence:${sha256(content)}`;
  return deepFreeze(
    publicEvidenceSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createPublicFinding(input: unknown): PublicFinding {
  const content = publicFindingInputSchema.parse(input);
  const id = `finding:${sha256(content)}`;
  return deepFreeze(
    publicFindingSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createPublicFindingResponse(
  input: unknown
): PublicFindingResponse {
  const content = publicFindingResponseInputSchema.parse(input);
  const id = `response:${sha256(content)}`;
  return deepFreeze(
    publicFindingResponseSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createPublicFindingChallenge(
  input: unknown
): PublicFindingChallenge {
  const content = publicFindingChallengeInputSchema.parse(input);
  const id = `challenge:${sha256(content)}`;
  return deepFreeze(
    publicFindingChallengeSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createPublicFindingModerationSignal(
  input: unknown
): PublicFindingModerationSignal {
  const content = publicFindingModerationSignalInputSchema.parse(input);
  const id = `moderation-signal:${sha256(content)}`;
  return deepFreeze(
    publicFindingModerationSignalSchema.parse({
      id,
      ...content,
      signalHash: sha256({ id, ...content })
    })
  );
}

export function createPublicFindingCorrection(
  input: unknown
): PublicFindingCorrection {
  const content = publicFindingCorrectionInputSchema.parse(input);
  const id = `correction:${sha256(content)}`;
  return deepFreeze(
    publicFindingCorrectionSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export class PublicFindingDuplicateDetector {
  private readonly identities = new Set<string>();

  public check(input: unknown): PublicFindingDuplicateResult {
    const finding = deepFreeze(publicFindingSchema.parse(input));
    const kind = this.identities.has(finding.id) ? 'duplicate' : 'new';
    this.identities.add(finding.id);
    return deepFreeze({ kind, finding });
  }
}
