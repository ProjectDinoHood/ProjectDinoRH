import {
  canonicalSha256Schema,
  publicEvidenceCategorySchema,
  publicEvidenceSchema,
  publicFindingCorrectionSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  type PublicFinding,
  type PublicFindingCorrection
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { z } from 'zod';
import {
  PublicVerificationRepositoryError,
  createPublicVerificationFindingRepository
} from './public-verification.js';

const canonicalTimestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value).toISOString());
const correctionIdSchema = z.string().regex(/^correction:[a-f0-9]{64}$/);
const findingIdSchema = z.string().regex(/^finding:[a-f0-9]{64}$/);
const evidenceIdSchema = z.string().regex(/^evidence:[a-f0-9]{64}$/);

const correctionRowSchema = z
  .object({
    id: correctionIdSchema,
    finding_id: findingIdSchema,
    proposer_ref: publicIdentifierSchema,
    policy_version: schemaVersionSchema,
    proposed_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema,
    target_count: z.number().int().min(1).max(20),
    replacement_evidence_count: z.number().int().min(1).max(20)
  })
  .strict();

const targetRowSchema = z
  .object({
    correction_id: correctionIdSchema,
    finding_id: findingIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19)
  })
  .strict();

const replacementRowSchema = z
  .object({
    correction_id: correctionIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19),
    category: publicEvidenceCategorySchema,
    source_ref: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    published_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema
  })
  .strict();

export type PublicVerificationCorrectionRepositoryErrorCode =
  | 'invalid_input'
  | 'finding_unavailable'
  | 'correction_target_unavailable'
  | 'stored_record_conflict'
  | 'stored_record_invalid'
  | 'persistence_unavailable';

const messages: Record<
  PublicVerificationCorrectionRepositoryErrorCode,
  string
> = {
  invalid_input: 'Public verification correction input is invalid.',
  finding_unavailable: 'Referenced public finding is unavailable.',
  correction_target_unavailable: 'Referenced correction target is unavailable.',
  stored_record_conflict:
    'Stored public verification correction conflicts with the request.',
  stored_record_invalid: 'Stored public verification correction is invalid.',
  persistence_unavailable:
    'Public verification correction persistence is unavailable.'
};

export class PublicVerificationCorrectionRepositoryError extends Error {
  public constructor(
    public readonly code: PublicVerificationCorrectionRepositoryErrorCode
  ) {
    super(messages[code]);
    this.name = 'PublicVerificationCorrectionRepositoryError';
  }
}

class StoredCorrectionConflictError extends Error {}
class FindingUnavailableError extends Error {}
class CorrectionTargetUnavailableError extends Error {}

export interface PublicVerificationCorrectionRepository {
  savePublicFindingCorrection(correction: unknown): Promise<void>;
  getPublicFindingCorrection(
    id: string
  ): Promise<PublicFindingCorrection | undefined>;
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function reconstructCorrection(
  expectedId: string,
  rawCorrectionRow: unknown,
  rawTargetRows: unknown[],
  rawReplacementRows: unknown[]
): PublicFindingCorrection {
  const row = correctionRowSchema.parse(rawCorrectionRow);
  if (row.id !== expectedId) throw new Error('invalid stored correction id');
  const targets = rawTargetRows.map((item) => targetRowSchema.parse(item));
  const replacements = rawReplacementRows.map((item) =>
    replacementRowSchema.parse(item)
  );
  if (
    targets.length !== row.target_count ||
    replacements.length !== row.replacement_evidence_count
  ) {
    throw new Error('invalid stored correction count');
  }
  const replacesEvidenceIds = targets.map((item, expectedOrdinal) => {
    if (
      item.correction_id !== row.id ||
      item.finding_id !== row.finding_id ||
      item.ordinal !== expectedOrdinal
    ) {
      throw new Error('invalid stored correction target order');
    }
    return item.evidence_id;
  });
  if (new Set(replacesEvidenceIds).size !== replacesEvidenceIds.length) {
    throw new Error('duplicate stored correction target');
  }
  const replacementEvidence = replacements.map((item, expectedOrdinal) => {
    if (item.correction_id !== row.id || item.ordinal !== expectedOrdinal) {
      throw new Error('invalid stored correction evidence order');
    }
    return publicEvidenceSchema.parse({
      id: item.evidence_id,
      category: item.category,
      sourceRef: item.source_ref,
      digest: item.digest,
      publishedAt: item.published_at,
      evidenceHash: item.evidence_hash
    });
  });
  if (
    new Set(replacementEvidence.map(({ id }) => id)).size !==
    replacementEvidence.length
  ) {
    throw new Error('duplicate stored correction evidence');
  }
  return deepFreeze(
    publicFindingCorrectionSchema.parse({
      id: row.id,
      findingId: row.finding_id,
      proposerRef: row.proposer_ref,
      policyVersion: row.policy_version,
      proposedAt: row.proposed_at,
      replacesEvidenceIds,
      replacementEvidence,
      evidenceHash: row.evidence_hash
    })
  );
}

class PostgresPublicVerificationCorrectionRepository implements PublicVerificationCorrectionRepository {
  private readonly findingRepository;

  public constructor(private readonly sql: postgres.Sql) {
    this.findingRepository = createPublicVerificationFindingRepository(sql);
  }

  public async savePublicFindingCorrection(input: unknown): Promise<void> {
    const parsed = publicFindingCorrectionSchema.safeParse(input);
    if (!parsed.success) {
      throw new PublicVerificationCorrectionRepositoryError('invalid_input');
    }
    const correction = parsed.data;
    if (
      new Set(correction.replacesEvidenceIds).size !==
        correction.replacesEvidenceIds.length ||
      new Set(correction.replacementEvidence.map(({ id }) => id)).size !==
        correction.replacementEvidence.length
    ) {
      throw new PublicVerificationCorrectionRepositoryError('invalid_input');
    }
    const finding = await this.requireFindingForSave(correction.findingId);
    this.requireTargetsForSave(finding, correction.replacesEvidenceIds);

    try {
      await this.sql.begin(async (tx) => {
        const inserted = await tx`
          insert into public_verification_correction (
            id, finding_id, proposer_ref, policy_version, proposed_at,
            evidence_hash, target_count, replacement_evidence_count
          ) values (
            ${correction.id}, ${correction.findingId}, ${correction.proposerRef},
            ${correction.policyVersion}, ${correction.proposedAt},
            ${correction.evidenceHash}, ${correction.replacesEvidenceIds.length},
            ${correction.replacementEvidence.length}
          ) on conflict (id) do nothing returning id
        `;
        if (inserted[0]) {
          for (const [
            ordinal,
            evidenceId
          ] of correction.replacesEvidenceIds.entries()) {
            const targetInserted = await tx`
              insert into public_verification_correction_target (
                correction_id, finding_id, evidence_id, ordinal
              ) values (
                ${correction.id}, ${correction.findingId}, ${evidenceId}, ${ordinal}
              ) on conflict (correction_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!targetInserted[0]) throw new StoredCorrectionConflictError();
          }
          for (const [
            ordinal,
            item
          ] of correction.replacementEvidence.entries()) {
            const evidenceInserted = await tx`
              insert into public_verification_correction_evidence (
                correction_id, evidence_id, ordinal, category, source_ref,
                digest, published_at, evidence_hash
              ) values (
                ${correction.id}, ${item.id}, ${ordinal}, ${item.category},
                ${item.sourceRef}, ${item.digest}, ${item.publishedAt},
                ${item.evidenceHash}
              ) on conflict (correction_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!evidenceInserted[0]) {
              throw new StoredCorrectionConflictError();
            }
          }
        }
        const stored = await this.selectAggregate(tx, correction.id);
        if (!stored) throw new StoredCorrectionConflictError();
        let retained: PublicFindingCorrection;
        try {
          retained = reconstructCorrection(
            correction.id,
            stored.correctionRow,
            stored.targetRows,
            stored.replacementRows
          );
        } catch {
          throw new StoredCorrectionConflictError();
        }
        if (JSON.stringify(retained) !== JSON.stringify(correction)) {
          throw new StoredCorrectionConflictError();
        }
      });
    } catch (error) {
      if (error instanceof StoredCorrectionConflictError) {
        throw new PublicVerificationCorrectionRepositoryError(
          'stored_record_conflict'
        );
      }
      throw new PublicVerificationCorrectionRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  public async getPublicFindingCorrection(
    id: string
  ): Promise<PublicFindingCorrection | undefined> {
    const parsedId = correctionIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new PublicVerificationCorrectionRepositoryError('invalid_input');
    }
    let stored: StoredCorrectionAggregate | undefined;
    try {
      stored = await this.selectAggregate(this.sql, parsedId.data);
    } catch {
      throw new PublicVerificationCorrectionRepositoryError(
        'persistence_unavailable'
      );
    }
    if (!stored) return undefined;
    let correction: PublicFindingCorrection;
    try {
      correction = reconstructCorrection(
        parsedId.data,
        stored.correctionRow,
        stored.targetRows,
        stored.replacementRows
      );
    } catch {
      throw new PublicVerificationCorrectionRepositoryError(
        'stored_record_invalid'
      );
    }
    const finding = await this.requireFindingForRead(correction.findingId);
    const evidenceIds = new Set(
      finding.evidence.map(({ id: itemId }) => itemId)
    );
    if (
      correction.replacesEvidenceIds.some((itemId) => !evidenceIds.has(itemId))
    ) {
      throw new PublicVerificationCorrectionRepositoryError(
        'stored_record_invalid'
      );
    }
    return correction;
  }

  private async requireFindingForSave(
    findingId: string
  ): Promise<PublicFinding> {
    try {
      const finding = await this.findingRepository.getPublicFinding(findingId);
      if (!finding || finding.id !== findingId) {
        throw new FindingUnavailableError();
      }
      return finding;
    } catch (error) {
      if (error instanceof FindingUnavailableError) {
        throw new PublicVerificationCorrectionRepositoryError(
          'finding_unavailable'
        );
      }
      if (error instanceof PublicVerificationRepositoryError) {
        throw new PublicVerificationCorrectionRepositoryError(
          error.code === 'persistence_unavailable'
            ? 'persistence_unavailable'
            : 'finding_unavailable'
        );
      }
      throw new PublicVerificationCorrectionRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  private requireTargetsForSave(
    finding: PublicFinding,
    targetIds: string[]
  ): void {
    try {
      const evidenceIds = new Set(finding.evidence.map(({ id }) => id));
      if (targetIds.some((id) => !evidenceIds.has(id))) {
        throw new CorrectionTargetUnavailableError();
      }
    } catch (error) {
      if (error instanceof CorrectionTargetUnavailableError) {
        throw new PublicVerificationCorrectionRepositoryError(
          'correction_target_unavailable'
        );
      }
      throw new PublicVerificationCorrectionRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  private async requireFindingForRead(
    findingId: string
  ): Promise<PublicFinding> {
    try {
      const finding = await this.findingRepository.getPublicFinding(findingId);
      if (!finding || finding.id !== findingId) {
        throw new FindingUnavailableError();
      }
      return finding;
    } catch (error) {
      if (
        error instanceof PublicVerificationRepositoryError &&
        error.code === 'persistence_unavailable'
      ) {
        throw new PublicVerificationCorrectionRepositoryError(
          'persistence_unavailable'
        );
      }
      throw new PublicVerificationCorrectionRepositoryError(
        'stored_record_invalid'
      );
    }
  }

  private async selectAggregate(
    sql: postgres.Sql | postgres.TransactionSql,
    id: string
  ): Promise<StoredCorrectionAggregate | undefined> {
    const correctionRows = await sql`
      select id, finding_id, proposer_ref, policy_version, proposed_at,
        evidence_hash, target_count, replacement_evidence_count
      from public_verification_correction where id = ${id}
    `;
    if (!correctionRows[0]) return undefined;
    const targetRows = await sql`
      select correction_id, finding_id, evidence_id, ordinal
      from public_verification_correction_target
      where correction_id = ${id}
      order by ordinal
    `;
    const replacementRows = await sql`
      select correction_id, evidence_id, ordinal, category, source_ref, digest,
        published_at, evidence_hash
      from public_verification_correction_evidence
      where correction_id = ${id}
      order by ordinal
    `;
    return {
      correctionRow: correctionRows[0],
      targetRows: [...targetRows],
      replacementRows: [...replacementRows]
    };
  }
}

type StoredCorrectionAggregate = {
  correctionRow: unknown;
  targetRows: unknown[];
  replacementRows: unknown[];
};

export function createPublicVerificationCorrectionRepository(
  sql: postgres.Sql
): PublicVerificationCorrectionRepository {
  return new PostgresPublicVerificationCorrectionRepository(sql);
}
