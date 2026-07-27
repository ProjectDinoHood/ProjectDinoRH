import {
  canonicalSha256Schema,
  publicEvidenceCategorySchema,
  publicEvidenceSchema,
  publicFindingResponseKindSchema,
  publicFindingResponseSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  type PublicFindingResponse
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { z } from 'zod';
import {
  PublicVerificationRepositoryError,
  createPublicVerificationFindingRepository
} from './public-verification.js';

export type PublicVerificationResponseRepositoryErrorCode =
  | 'invalid_input'
  | 'finding_unavailable'
  | 'stored_record_conflict'
  | 'stored_record_invalid'
  | 'persistence_unavailable';

const messages: Record<PublicVerificationResponseRepositoryErrorCode, string> =
  {
    invalid_input: 'Public verification response input is invalid.',
    finding_unavailable: 'Referenced public finding is unavailable.',
    stored_record_conflict:
      'Stored public verification response conflicts with the request.',
    stored_record_invalid: 'Stored public verification response is invalid.',
    persistence_unavailable:
      'Public verification response persistence is unavailable.'
  };

export class PublicVerificationResponseRepositoryError extends Error {
  public constructor(
    public readonly code: PublicVerificationResponseRepositoryErrorCode
  ) {
    super(messages[code]);
    this.name = 'PublicVerificationResponseRepositoryError';
  }
}

class StoredResponseConflictError extends Error {}
class FindingUnavailableError extends Error {}

export interface PublicVerificationResponseRepository {
  savePublicFindingResponse(response: unknown): Promise<void>;
  getPublicFindingResponse(
    id: string
  ): Promise<PublicFindingResponse | undefined>;
}

const canonicalTimestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value).toISOString());
const responseIdSchema = z.string().regex(/^response:[a-f0-9]{64}$/);
const findingIdSchema = z.string().regex(/^finding:[a-f0-9]{64}$/);
const evidenceIdSchema = z.string().regex(/^evidence:[a-f0-9]{64}$/);

const responseRowSchema = z
  .object({
    id: responseIdSchema,
    finding_id: findingIdSchema,
    responder_ref: publicIdentifierSchema,
    kind: publicFindingResponseKindSchema,
    policy_version: schemaVersionSchema,
    responded_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema,
    evidence_count: z.number().int().min(1).max(20)
  })
  .strict();

const responseEvidenceRowSchema = z
  .object({
    response_id: responseIdSchema,
    evidence_id: evidenceIdSchema,
    ordinal: z.number().int().min(0).max(19),
    category: publicEvidenceCategorySchema,
    source_ref: publicIdentifierSchema,
    digest: canonicalSha256Schema,
    published_at: canonicalTimestampSchema,
    evidence_hash: canonicalSha256Schema
  })
  .strict();

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function reconstructResponse(
  expectedId: string,
  rawResponseRow: unknown,
  rawEvidenceRows: unknown[]
): PublicFindingResponse {
  const row = responseRowSchema.parse(rawResponseRow);
  if (row.id !== expectedId) throw new Error('invalid stored response id');
  const evidenceRows = rawEvidenceRows.map((item) =>
    responseEvidenceRowSchema.parse(item)
  );
  if (evidenceRows.length !== row.evidence_count) {
    throw new Error('invalid stored response count');
  }
  const evidence = evidenceRows.map((item, expectedOrdinal) => {
    if (item.response_id !== row.id || item.ordinal !== expectedOrdinal) {
      throw new Error('invalid stored response evidence order');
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
    publicFindingResponseSchema.parse({
      id: row.id,
      findingId: row.finding_id,
      responderRef: row.responder_ref,
      kind: row.kind,
      policyVersion: row.policy_version,
      respondedAt: row.responded_at,
      evidence,
      evidenceHash: row.evidence_hash
    })
  );
}

function sameResponse(
  left: PublicFindingResponse,
  right: PublicFindingResponse
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

class PostgresPublicVerificationResponseRepository implements PublicVerificationResponseRepository {
  private readonly findingRepository;

  public constructor(private readonly sql: postgres.Sql) {
    this.findingRepository = createPublicVerificationFindingRepository(sql);
  }

  public async savePublicFindingResponse(input: unknown): Promise<void> {
    const parsed = publicFindingResponseSchema.safeParse(input);
    if (!parsed.success) {
      throw new PublicVerificationResponseRepositoryError('invalid_input');
    }
    const response = parsed.data;
    await this.requireFindingForSave(response.findingId);
    try {
      await this.sql.begin(async (tx) => {
        const inserted = await tx`
          insert into public_verification_response (
            id, finding_id, responder_ref, kind, policy_version, responded_at,
            evidence_hash, evidence_count
          ) values (
            ${response.id}, ${response.findingId}, ${response.responderRef},
            ${response.kind}, ${response.policyVersion}, ${response.respondedAt},
            ${response.evidenceHash}, ${response.evidence.length}
          ) on conflict (id) do nothing returning id
        `;
        if (inserted[0]) {
          for (const [ordinal, item] of response.evidence.entries()) {
            const evidenceInserted = await tx`
              insert into public_verification_response_evidence (
                response_id, evidence_id, ordinal, category, source_ref,
                digest, published_at, evidence_hash
              ) values (
                ${response.id}, ${item.id}, ${ordinal}, ${item.category},
                ${item.sourceRef}, ${item.digest}, ${item.publishedAt},
                ${item.evidenceHash}
              ) on conflict (response_id, evidence_id) do nothing
              returning evidence_id
            `;
            if (!evidenceInserted[0]) throw new StoredResponseConflictError();
          }
        }
        const stored = await this.selectAggregate(tx, response.id);
        if (!stored) throw new StoredResponseConflictError();
        let retained: PublicFindingResponse;
        try {
          retained = reconstructResponse(
            response.id,
            stored.responseRow,
            stored.evidenceRows
          );
        } catch {
          throw new StoredResponseConflictError();
        }
        if (!sameResponse(retained, response)) {
          throw new StoredResponseConflictError();
        }
      });
    } catch (error) {
      if (error instanceof StoredResponseConflictError) {
        throw new PublicVerificationResponseRepositoryError(
          'stored_record_conflict'
        );
      }
      throw new PublicVerificationResponseRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  public async getPublicFindingResponse(
    id: string
  ): Promise<PublicFindingResponse | undefined> {
    const parsedId = responseIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new PublicVerificationResponseRepositoryError('invalid_input');
    }
    let stored: { responseRow: unknown; evidenceRows: unknown[] } | undefined;
    try {
      stored = await this.selectAggregate(this.sql, parsedId.data);
    } catch {
      throw new PublicVerificationResponseRepositoryError(
        'persistence_unavailable'
      );
    }
    if (!stored) return undefined;
    let response: PublicFindingResponse;
    try {
      response = reconstructResponse(
        parsedId.data,
        stored.responseRow,
        stored.evidenceRows
      );
    } catch {
      throw new PublicVerificationResponseRepositoryError(
        'stored_record_invalid'
      );
    }
    await this.requireFindingForRead(response.findingId);
    return response;
  }

  private async requireFindingForSave(findingId: string): Promise<void> {
    try {
      const finding = await this.findingRepository.getPublicFinding(findingId);
      if (!finding || finding.id !== findingId) {
        throw new FindingUnavailableError();
      }
    } catch (error) {
      if (error instanceof FindingUnavailableError) {
        throw new PublicVerificationResponseRepositoryError(
          'finding_unavailable'
        );
      }
      if (error instanceof PublicVerificationRepositoryError) {
        if (error.code === 'persistence_unavailable') {
          throw new PublicVerificationResponseRepositoryError(
            'persistence_unavailable'
          );
        }
        throw new PublicVerificationResponseRepositoryError(
          'finding_unavailable'
        );
      }
      throw new PublicVerificationResponseRepositoryError(
        'persistence_unavailable'
      );
    }
  }

  private async requireFindingForRead(findingId: string): Promise<void> {
    try {
      const finding = await this.findingRepository.getPublicFinding(findingId);
      if (!finding || finding.id !== findingId) {
        throw new FindingUnavailableError();
      }
    } catch (error) {
      if (
        error instanceof PublicVerificationRepositoryError &&
        error.code === 'persistence_unavailable'
      ) {
        throw new PublicVerificationResponseRepositoryError(
          'persistence_unavailable'
        );
      }
      throw new PublicVerificationResponseRepositoryError(
        'stored_record_invalid'
      );
    }
  }

  private async selectAggregate(
    sql: postgres.Sql | postgres.TransactionSql,
    id: string
  ): Promise<{ responseRow: unknown; evidenceRows: unknown[] } | undefined> {
    const responseRows = await sql`
      select id, finding_id, responder_ref, kind, policy_version, responded_at,
        evidence_hash, evidence_count
      from public_verification_response where id = ${id}
    `;
    if (!responseRows[0]) return undefined;
    const evidenceRows = await sql`
      select response_id, evidence_id, ordinal, category, source_ref, digest,
        published_at, evidence_hash
      from public_verification_response_evidence
      where response_id = ${id}
      order by ordinal
    `;
    return { responseRow: responseRows[0], evidenceRows: [...evidenceRows] };
  }
}

export function createPublicVerificationResponseRepository(
  sql: postgres.Sql
): PublicVerificationResponseRepository {
  return new PostgresPublicVerificationResponseRepository(sql);
}
