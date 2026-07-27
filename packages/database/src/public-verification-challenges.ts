import {
  canonicalSha256Schema,
  publicEvidenceCategorySchema,
  publicEvidenceSchema,
  publicFindingChallengeReasonSchema,
  publicFindingChallengeSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  type PublicFinding,
  type PublicFindingChallenge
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
const challengeIdSchema = z.string().regex(/^challenge:[a-f0-9]{64}$/);
const findingIdSchema = z.string().regex(/^finding:[a-f0-9]{64}$/);
const evidenceIdSchema = z.string().regex(/^evidence:[a-f0-9]{64}$/);

const challengeRowSchema = z
  .object({
    id: challengeIdSchema,
    finding_id: findingIdSchema,
    challenger_ref: publicIdentifierSchema,
    reason_code: publicFindingChallengeReasonSchema,
    policy_version: schemaVersionSchema,
    challenged_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema,
    evidence_count: z.number().int().min(1).max(20)
  })
  .strict();

const challengeEvidenceRowSchema = z
  .object({
    challenge_id: challengeIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19),
    category: publicEvidenceCategorySchema,
    source_ref: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    published_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema
  })
  .strict();

export type PublicVerificationChallengeRepositoryErrorCode =
  | 'invalid_input'
  | 'finding_unavailable'
  | 'challenge_evidence_not_new'
  | 'stored_record_conflict'
  | 'stored_record_invalid'
  | 'persistence_unavailable';

const messages: Record<PublicVerificationChallengeRepositoryErrorCode, string> =
  {
    invalid_input: 'Public finding challenge input is invalid.',
    finding_unavailable: 'Referenced public finding is unavailable.',
    challenge_evidence_not_new:
      'Challenge evidence must include new public evidence.',
    stored_record_conflict:
      'Stored public finding challenge conflicts with the request.',
    stored_record_invalid: 'Stored public finding challenge is invalid.',
    persistence_unavailable:
      'Public finding challenge persistence is unavailable.'
  };

export class PublicVerificationChallengeRepositoryError extends Error {
  public constructor(
    public readonly code: PublicVerificationChallengeRepositoryErrorCode
  ) {
    super(messages[code]);
    this.name = 'PublicVerificationChallengeRepositoryError';
  }
}

class StoredChallengeConflictError extends Error {}
class FindingUnavailableError extends Error {}

export interface PublicVerificationChallengeRepository {
  savePublicFindingChallenge(challenge: unknown): Promise<void>;
  getPublicFindingChallenge(
    id: string
  ): Promise<PublicFindingChallenge | undefined>;
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function hasUniqueEvidence(challenge: PublicFindingChallenge): boolean {
  const ids = challenge.evidence.map(({ id }) => id);
  return new Set(ids).size === ids.length;
}

function hasNewEvidence(
  challenge: PublicFindingChallenge,
  finding: PublicFinding
): boolean {
  const findingIds = new Set(finding.evidence.map(({ id }) => id));
  return challenge.evidence.some(({ id }) => !findingIds.has(id));
}

function sameChallenge(
  left: PublicFindingChallenge,
  right: PublicFindingChallenge
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function reconstructChallenge(
  expectedId: string,
  challengeRow: unknown,
  rawEvidenceRows: unknown[]
): PublicFindingChallenge {
  const row = challengeRowSchema.parse(challengeRow);
  if (row.id !== expectedId) throw new Error('invalid stored challenge id');
  const evidenceRows = rawEvidenceRows.map((item) =>
    challengeEvidenceRowSchema.parse(item)
  );
  if (evidenceRows.length !== row.evidence_count) {
    throw new Error('invalid stored challenge count');
  }
  const ids = new Set<string>();
  const evidence = evidenceRows.map((item, expectedOrdinal) => {
    if (
      item.challenge_id !== row.id ||
      item.ordinal !== expectedOrdinal ||
      ids.has(item.evidence_id)
    ) {
      throw new Error('invalid stored challenge evidence relationship');
    }
    ids.add(item.evidence_id);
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
    publicFindingChallengeSchema.parse({
      id: row.id,
      findingId: row.finding_id,
      challengerRef: row.challenger_ref,
      reasonCode: row.reason_code,
      policyVersion: row.policy_version,
      challengedAt: row.challenged_at,
      evidence,
      evidenceHash: row.evidence_hash
    })
  );
}

class PostgresPublicVerificationChallengeRepository implements PublicVerificationChallengeRepository {
  private readonly findingRepository;

  public constructor(private readonly sql: postgres.Sql) {
    this.findingRepository = createPublicVerificationFindingRepository(sql);
  }

  public async savePublicFindingChallenge(input: unknown): Promise<void> {
    const parsed = publicFindingChallengeSchema.safeParse(input);
    if (!parsed.success || !hasUniqueEvidence(parsed.data)) {
      throw new PublicVerificationChallengeRepositoryError('invalid_input');
    }
    const challenge = parsed.data;
    const finding = await this.requireFindingForSave(challenge.findingId);
    if (!hasNewEvidence(challenge, finding)) {
      throw new PublicVerificationChallengeRepositoryError(
        'challenge_evidence_not_new'
      );
    }
    try {
      await this.sql.begin(async (tx) => {
        const inserted = await tx`
          insert into public_verification_challenge (
            id, finding_id, challenger_ref, reason_code, policy_version,
            challenged_at, evidence_hash, evidence_count
          ) values (
            ${challenge.id}, ${challenge.findingId}, ${challenge.challengerRef},
            ${challenge.reasonCode}, ${challenge.policyVersion},
            ${challenge.challengedAt}, ${challenge.evidenceHash},
            ${challenge.evidence.length}
          ) on conflict (id) do nothing returning id
        `;
        if (inserted[0]) {
          for (const [ordinal, item] of challenge.evidence.entries()) {
            const evidenceInserted = await tx`
              insert into public_verification_challenge_evidence (
                challenge_id, evidence_id, ordinal, category, source_ref,
                digest, published_at, evidence_hash
              ) values (
                ${challenge.id}, ${item.id}, ${ordinal}, ${item.category},
                ${item.sourceRef}, ${item.digest}, ${item.publishedAt},
                ${item.evidenceHash}
              ) on conflict (challenge_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!evidenceInserted[0]) {
              throw new StoredChallengeConflictError();
            }
          }
        }
        const stored = await this.selectAggregate(tx, challenge.id);
        if (!stored) throw new StoredChallengeConflictError();
        let retained: PublicFindingChallenge;
        try {
          retained = reconstructChallenge(
            challenge.id,
            stored.challengeRow,
            stored.evidenceRows
          );
        } catch {
          throw new StoredChallengeConflictError();
        }
        if (!sameChallenge(retained, challenge)) {
          throw new StoredChallengeConflictError();
        }
      });
    } catch (error) {
      if (error instanceof StoredChallengeConflictError) {
        throw new PublicVerificationChallengeRepositoryError(
          'stored_record_conflict'
        );
      }
      throw new PublicVerificationChallengeRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  public async getPublicFindingChallenge(
    id: string
  ): Promise<PublicFindingChallenge | undefined> {
    const parsedId = challengeIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new PublicVerificationChallengeRepositoryError('invalid_input');
    }
    let stored: { challengeRow: unknown; evidenceRows: unknown[] } | undefined;
    try {
      stored = await this.selectAggregate(this.sql, parsedId.data);
    } catch {
      throw new PublicVerificationChallengeRepositoryError(
        'persistence_unavailable'
      );
    }
    if (!stored) return undefined;
    let challenge: PublicFindingChallenge;
    try {
      challenge = reconstructChallenge(
        parsedId.data,
        stored.challengeRow,
        stored.evidenceRows
      );
    } catch {
      throw new PublicVerificationChallengeRepositoryError(
        'stored_record_invalid'
      );
    }
    const finding = await this.requireFindingForRead(challenge.findingId);
    if (!hasNewEvidence(challenge, finding)) {
      throw new PublicVerificationChallengeRepositoryError(
        'stored_record_invalid'
      );
    }
    return challenge;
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
        throw new PublicVerificationChallengeRepositoryError(
          'finding_unavailable'
        );
      }
      if (error instanceof PublicVerificationRepositoryError) {
        if (error.code === 'persistence_unavailable') {
          throw new PublicVerificationChallengeRepositoryError(
            'persistence_unavailable'
          );
        }
        throw new PublicVerificationChallengeRepositoryError(
          'finding_unavailable'
        );
      }
      throw new PublicVerificationChallengeRepositoryError(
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
        throw new PublicVerificationChallengeRepositoryError(
          'persistence_unavailable'
        );
      }
      throw new PublicVerificationChallengeRepositoryError(
        'stored_record_invalid'
      );
    }
  }

  private async selectAggregate(
    sql: postgres.Sql | postgres.TransactionSql,
    id: string
  ): Promise<{ challengeRow: unknown; evidenceRows: unknown[] } | undefined> {
    const challengeRows = await sql`
      select id, finding_id, challenger_ref, reason_code, policy_version,
        challenged_at, evidence_hash, evidence_count
      from public_verification_challenge where id = ${id}
    `;
    if (!challengeRows[0]) return undefined;
    const evidenceRows = await sql`
      select challenge_id, evidence_id, ordinal, category, source_ref, digest,
        published_at, evidence_hash
      from public_verification_challenge_evidence
      where challenge_id = ${id}
      order by ordinal
    `;
    return {
      challengeRow: challengeRows[0],
      evidenceRows: [...evidenceRows]
    };
  }
}

export function createPublicVerificationChallengeRepository(
  sql: postgres.Sql
): PublicVerificationChallengeRepository {
  return new PostgresPublicVerificationChallengeRepository(sql);
}
