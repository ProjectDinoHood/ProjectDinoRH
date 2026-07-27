import {
  canonicalSha256Schema,
  publicEvidenceCategorySchema,
  publicEvidenceSchema,
  publicFindingSchema,
  publicFindingTypeSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  type PublicFinding
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { z } from 'zod';

const canonicalTimestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value).toISOString());

const findingIdSchema = z.string().regex(/^finding:[a-f0-9]{64}$/);
const evidenceIdSchema = z.string().regex(/^evidence:[a-f0-9]{64}$/);
const findingRowSchema = z
  .object({
    id: findingIdSchema,
    submitter_ref: publicIdentifierSchema,
    type: publicFindingTypeSchema,
    summary_code: z.enum([
      'conflicting_public_source',
      'manifest_digest_mismatch'
    ]),
    policy_version: schemaVersionSchema,
    state: z.literal('open'),
    opened_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema,
    evidence_count: z.number().int().min(1).max(20)
  })
  .strict();

const evidenceRowSchema = z
  .object({
    finding_id: findingIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19),
    category: publicEvidenceCategorySchema,
    source_ref: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    published_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema
  })
  .strict();

export type PublicVerificationRepositoryErrorCode =
  | 'invalid_input'
  | 'finding_not_open'
  | 'stored_record_conflict'
  | 'stored_record_invalid'
  | 'persistence_unavailable';

const messages: Record<PublicVerificationRepositoryErrorCode, string> = {
  invalid_input: 'Public verification input is invalid.',
  finding_not_open: 'Only open public findings can be persisted.',
  stored_record_conflict:
    'Stored public verification record conflicts with the request.',
  stored_record_invalid: 'Stored public verification record is invalid.',
  persistence_unavailable: 'Public verification persistence is unavailable.'
};

export class PublicVerificationRepositoryError extends Error {
  public constructor(
    public readonly code: PublicVerificationRepositoryErrorCode
  ) {
    super(messages[code]);
    this.name = 'PublicVerificationRepositoryError';
  }
}

class StoredRecordConflictError extends Error {}

export interface PublicVerificationFindingRepository {
  savePublicFinding(finding: unknown): Promise<void>;
  getPublicFinding(id: string): Promise<PublicFinding | undefined>;
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function sameFinding(left: PublicFinding, right: PublicFinding): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function reconstructFinding(
  expectedId: string,
  findingRow: unknown,
  rawEvidenceRows: unknown[]
): PublicFinding {
  const row = findingRowSchema.parse(findingRow);
  if (row.id !== expectedId) {
    throw new Error('invalid stored finding id');
  }
  const evidenceRows = rawEvidenceRows.map((item) =>
    evidenceRowSchema.parse(item)
  );
  if (evidenceRows.length !== row.evidence_count) {
    throw new Error('invalid stored count');
  }
  const evidence = evidenceRows.map((item, expectedOrdinal) => {
    if (item.finding_id !== row.id || item.ordinal !== expectedOrdinal) {
      throw new Error('invalid stored order');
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
  return deepFreeze(
    publicFindingSchema.parse({
      id: row.id,
      submitterRef: row.submitter_ref,
      type: row.type,
      summaryCode: row.summary_code,
      policyVersion: row.policy_version,
      state: row.state,
      openedAt: row.opened_at,
      evidence,
      evidenceHash: row.evidence_hash
    })
  );
}

class PostgresPublicVerificationFindingRepository implements PublicVerificationFindingRepository {
  public constructor(private readonly sql: postgres.Sql) {}

  public async savePublicFinding(input: unknown): Promise<void> {
    const parsed = publicFindingSchema.safeParse(input);
    if (!parsed.success) {
      throw new PublicVerificationRepositoryError('invalid_input');
    }
    const finding = parsed.data;
    if (finding.state !== 'open') {
      throw new PublicVerificationRepositoryError('finding_not_open');
    }
    try {
      await this.sql.begin(async (tx) => {
        const inserted = await tx`
          insert into public_verification_finding (
            id, submitter_ref, type, summary_code, policy_version, state,
            opened_at, evidence_hash, evidence_count
          ) values (
            ${finding.id}, ${finding.submitterRef}, ${finding.type},
            ${finding.summaryCode}, ${finding.policyVersion}, ${finding.state},
            ${finding.openedAt}, ${finding.evidenceHash}, ${finding.evidence.length}
          ) on conflict (id) do nothing returning id
        `;
        if (inserted[0]) {
          for (const [ordinal, item] of finding.evidence.entries()) {
            const evidenceInserted = await tx`
              insert into public_verification_evidence (
                finding_id, evidence_id, ordinal, category, source_ref,
                digest, published_at, evidence_hash
              ) values (
                ${finding.id}, ${item.id}, ${ordinal}, ${item.category},
                ${item.sourceRef}, ${item.digest}, ${item.publishedAt},
                ${item.evidenceHash}
              ) on conflict (finding_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!evidenceInserted[0]) {
              throw new StoredRecordConflictError();
            }
          }
        }
        const stored = await this.selectAggregate(tx, finding.id);
        if (!stored) {
          throw new StoredRecordConflictError();
        }
        let retained: PublicFinding;
        try {
          retained = reconstructFinding(
            finding.id,
            stored.findingRow,
            stored.evidenceRows
          );
        } catch {
          throw new StoredRecordConflictError();
        }
        if (!sameFinding(retained, finding)) {
          throw new StoredRecordConflictError();
        }
      });
    } catch (error) {
      if (error instanceof StoredRecordConflictError) {
        throw new PublicVerificationRepositoryError('stored_record_conflict');
      }
      throw new PublicVerificationRepositoryError('persistence_unavailable');
    }
  }

  public async getPublicFinding(
    id: string
  ): Promise<PublicFinding | undefined> {
    const parsedId = findingIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new PublicVerificationRepositoryError('invalid_input');
    }
    let stored: { findingRow: unknown; evidenceRows: unknown[] } | undefined;
    try {
      stored = await this.selectAggregate(this.sql, parsedId.data);
    } catch {
      throw new PublicVerificationRepositoryError('persistence_unavailable');
    }
    if (!stored) return undefined;
    try {
      return reconstructFinding(
        parsedId.data,
        stored.findingRow,
        stored.evidenceRows
      );
    } catch {
      throw new PublicVerificationRepositoryError('stored_record_invalid');
    }
  }

  private async selectAggregate(
    sql: postgres.Sql | postgres.TransactionSql,
    id: string
  ): Promise<{ findingRow: unknown; evidenceRows: unknown[] } | undefined> {
    const findingRows = await sql`
      select id, submitter_ref, type, summary_code, policy_version, state,
        opened_at, evidence_hash, evidence_count
      from public_verification_finding where id = ${id}
    `;
    if (!findingRows[0]) return undefined;
    const childRows = await sql`
      select finding_id, evidence_id, ordinal, category, source_ref, digest,
        published_at, evidence_hash
      from public_verification_evidence
      where finding_id = ${id}
      order by ordinal
    `;
    return { findingRow: findingRows[0], evidenceRows: [...childRows] };
  }
}

export function createPublicVerificationFindingRepository(
  sql: postgres.Sql
): PublicVerificationFindingRepository {
  return new PostgresPublicVerificationFindingRepository(sql);
}
