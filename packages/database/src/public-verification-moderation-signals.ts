import {
  canonicalSha256Schema,
  publicFindingModerationReasonSchema,
  publicFindingModerationSignalSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  type PublicFinding,
  type PublicFindingModerationSignal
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
const moderationSignalIdSchema = z
  .string()
  .regex(/^moderation-signal:[a-f0-9]{64}$/);
const findingIdSchema = z.string().regex(/^finding:[a-f0-9]{64}$/);
const evidenceIdSchema = z.string().regex(/^evidence:[a-f0-9]{64}$/);

const moderationSignalRowSchema = z
  .object({
    id: moderationSignalIdSchema,
    finding_id: findingIdSchema,
    reporter_ref: publicIdentifierSchema,
    reason_code: publicFindingModerationReasonSchema,
    policy_version: schemaVersionSchema,
    signaled_at: canonicalTimestampSchema,
    signal_hash: canonicalSha256Schema,
    target_count: z.number().int().min(1).max(20)
  })
  .strict();

const moderationSignalTargetRowSchema = z
  .object({
    moderation_signal_id: moderationSignalIdSchema,
    finding_id: findingIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19)
  })
  .strict();

export type PublicVerificationModerationSignalRepositoryErrorCode =
  | 'invalid_input'
  | 'finding_unavailable'
  | 'moderation_target_unavailable'
  | 'stored_record_conflict'
  | 'stored_record_invalid'
  | 'persistence_unavailable';

const messages: Record<
  PublicVerificationModerationSignalRepositoryErrorCode,
  string
> = {
  invalid_input: 'Public finding moderation signal input is invalid.',
  finding_unavailable: 'Referenced public finding is unavailable.',
  moderation_target_unavailable:
    'Moderation signal target evidence is unavailable.',
  stored_record_conflict:
    'Stored public finding moderation signal conflicts with the request.',
  stored_record_invalid: 'Stored public finding moderation signal is invalid.',
  persistence_unavailable:
    'Public finding moderation signal persistence is unavailable.'
};

export class PublicVerificationModerationSignalRepositoryError extends Error {
  public constructor(
    public readonly code: PublicVerificationModerationSignalRepositoryErrorCode
  ) {
    super(messages[code]);
    this.name = 'PublicVerificationModerationSignalRepositoryError';
  }
}

class StoredModerationSignalConflictError extends Error {}
class FindingUnavailableError extends Error {}

export interface PublicVerificationModerationSignalRepository {
  savePublicFindingModerationSignal(signal: unknown): Promise<void>;
  getPublicFindingModerationSignal(
    id: string
  ): Promise<PublicFindingModerationSignal | undefined>;
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function hasUniqueTargets(signal: PublicFindingModerationSignal): boolean {
  return (
    new Set(signal.targetEvidenceIds).size === signal.targetEvidenceIds.length
  );
}

function targetsBelongToFinding(
  signal: PublicFindingModerationSignal,
  finding: PublicFinding
): boolean {
  const findingIds = new Set(finding.evidence.map(({ id }) => id));
  return signal.targetEvidenceIds.every((id) => findingIds.has(id));
}

function sameSignal(
  left: PublicFindingModerationSignal,
  right: PublicFindingModerationSignal
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function reconstructModerationSignal(
  expectedId: string,
  signalRow: unknown,
  rawTargetRows: unknown[]
): PublicFindingModerationSignal {
  const row = moderationSignalRowSchema.parse(signalRow);
  if (row.id !== expectedId) throw new Error('invalid stored signal id');
  const targetRows = rawTargetRows.map((item) =>
    moderationSignalTargetRowSchema.parse(item)
  );
  if (targetRows.length !== row.target_count) {
    throw new Error('invalid stored target count');
  }
  const ids = new Set<string>();
  const targetEvidenceIds = targetRows.map((item, expectedOrdinal) => {
    if (
      item.moderation_signal_id !== row.id ||
      item.finding_id !== row.finding_id ||
      item.ordinal !== expectedOrdinal ||
      ids.has(item.evidence_id)
    ) {
      throw new Error('invalid stored target relationship');
    }
    ids.add(item.evidence_id);
    return item.evidence_id;
  });
  return deepFreeze(
    publicFindingModerationSignalSchema.parse({
      id: row.id,
      findingId: row.finding_id,
      reporterRef: row.reporter_ref,
      reasonCode: row.reason_code,
      policyVersion: row.policy_version,
      signaledAt: row.signaled_at,
      targetEvidenceIds,
      signalHash: row.signal_hash
    })
  );
}

class PostgresPublicVerificationModerationSignalRepository implements PublicVerificationModerationSignalRepository {
  private readonly findingRepository;

  public constructor(private readonly sql: postgres.Sql) {
    this.findingRepository = createPublicVerificationFindingRepository(sql);
  }

  public async savePublicFindingModerationSignal(
    input: unknown
  ): Promise<void> {
    const parsed = publicFindingModerationSignalSchema.safeParse(input);
    if (!parsed.success || !hasUniqueTargets(parsed.data)) {
      throw new PublicVerificationModerationSignalRepositoryError(
        'invalid_input'
      );
    }
    const signal = parsed.data;
    const finding = await this.requireFindingForSave(signal.findingId);
    if (!targetsBelongToFinding(signal, finding)) {
      throw new PublicVerificationModerationSignalRepositoryError(
        'moderation_target_unavailable'
      );
    }

    try {
      await this.sql.begin(async (tx) => {
        const inserted = await tx`
          insert into public_verification_moderation_signal (
            id, finding_id, reporter_ref, reason_code, policy_version,
            signaled_at, signal_hash, target_count
          ) values (
            ${signal.id}, ${signal.findingId}, ${signal.reporterRef},
            ${signal.reasonCode}, ${signal.policyVersion}, ${signal.signaledAt},
            ${signal.signalHash}, ${signal.targetEvidenceIds.length}
          ) on conflict (id) do nothing returning id
        `;
        if (inserted[0]) {
          for (const [
            ordinal,
            evidenceId
          ] of signal.targetEvidenceIds.entries()) {
            const targetInserted = await tx`
              insert into public_verification_moderation_signal_target (
                moderation_signal_id, finding_id, evidence_id, ordinal
              ) values (
                ${signal.id}, ${signal.findingId}, ${evidenceId}, ${ordinal}
              ) on conflict (moderation_signal_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!targetInserted[0]) {
              throw new StoredModerationSignalConflictError();
            }
          }
        }
        const stored = await this.selectAggregate(tx, signal.id);
        if (!stored) throw new StoredModerationSignalConflictError();
        let retained: PublicFindingModerationSignal;
        try {
          retained = reconstructModerationSignal(
            signal.id,
            stored.signalRow,
            stored.targetRows
          );
        } catch {
          throw new StoredModerationSignalConflictError();
        }
        if (!sameSignal(retained, signal)) {
          throw new StoredModerationSignalConflictError();
        }
      });
    } catch (error) {
      if (error instanceof StoredModerationSignalConflictError) {
        throw new PublicVerificationModerationSignalRepositoryError(
          'stored_record_conflict'
        );
      }
      throw new PublicVerificationModerationSignalRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  public async getPublicFindingModerationSignal(
    id: string
  ): Promise<PublicFindingModerationSignal | undefined> {
    const parsedId = moderationSignalIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new PublicVerificationModerationSignalRepositoryError(
        'invalid_input'
      );
    }
    let stored: StoredModerationSignalAggregate | undefined;
    try {
      stored = await this.selectAggregate(this.sql, parsedId.data);
    } catch {
      throw new PublicVerificationModerationSignalRepositoryError(
        'persistence_unavailable'
      );
    }
    if (!stored) return undefined;
    let signal: PublicFindingModerationSignal;
    try {
      signal = reconstructModerationSignal(
        parsedId.data,
        stored.signalRow,
        stored.targetRows
      );
    } catch {
      throw new PublicVerificationModerationSignalRepositoryError(
        'stored_record_invalid'
      );
    }
    const finding = await this.requireFindingForRead(signal.findingId);
    if (!targetsBelongToFinding(signal, finding)) {
      throw new PublicVerificationModerationSignalRepositoryError(
        'stored_record_invalid'
      );
    }
    return signal;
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
        throw new PublicVerificationModerationSignalRepositoryError(
          'finding_unavailable'
        );
      }
      if (error instanceof PublicVerificationRepositoryError) {
        throw new PublicVerificationModerationSignalRepositoryError(
          error.code === 'persistence_unavailable'
            ? 'persistence_unavailable'
            : 'finding_unavailable'
        );
      }
      throw new PublicVerificationModerationSignalRepositoryError(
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
        throw new PublicVerificationModerationSignalRepositoryError(
          'persistence_unavailable'
        );
      }
      throw new PublicVerificationModerationSignalRepositoryError(
        'stored_record_invalid'
      );
    }
  }

  private async selectAggregate(
    sql: postgres.Sql | postgres.TransactionSql,
    id: string
  ): Promise<StoredModerationSignalAggregate | undefined> {
    const signalRows = await sql`
      select id, finding_id, reporter_ref, reason_code, policy_version,
        signaled_at, signal_hash, target_count
      from public_verification_moderation_signal where id = ${id}
    `;
    if (!signalRows[0]) return undefined;
    const targetRows = await sql`
      select moderation_signal_id, finding_id, evidence_id, ordinal
      from public_verification_moderation_signal_target
      where moderation_signal_id = ${id}
      order by ordinal
    `;
    return { signalRow: signalRows[0], targetRows: [...targetRows] };
  }
}

type StoredModerationSignalAggregate = {
  signalRow: unknown;
  targetRows: unknown[];
};

export function createPublicVerificationModerationSignalRepository(
  sql: postgres.Sql
): PublicVerificationModerationSignalRepository {
  return new PostgresPublicVerificationModerationSignalRepository(sql);
}
