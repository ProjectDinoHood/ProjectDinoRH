import {
  partnerHandoffSchema,
  publicIdentifierSchema,
  type PartnerHandoff
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

export interface PartnerCallbackNonceRecord {
  partnerId: string;
  signerKeyId: string;
  callbackNonce: string;
  handoffId: string;
  payloadHash: string;
  consumedAt: string;
}

export interface PartnerHandoffSnapshot {
  artifact: PartnerHandoff;
  consumedNonce: PartnerCallbackNonceRecord | null;
}

export interface PartnerHandoffCommit {
  expected: PartnerHandoff | null;
  artifact: PartnerHandoff;
}

export type PartnerHandoffCommitResult =
  'stored' | 'unchanged' | 'conflict' | 'callback_replay';

export interface PartnerHandoffRepositoryPort {
  load(handoffId: string): Promise<PartnerHandoffSnapshot | null>;
  commit(input: PartnerHandoffCommit): Promise<PartnerHandoffCommitResult>;
}

const durableTimestampFields = [
  'issuedAt',
  'expiresAt',
  'redirectedAt',
  'unavailableAt',
  'expiredAt',
  'callbackIssuedAt',
  'callbackExpiresAt'
] as const;

function requireCanonicalTimestamps(
  artifact: PartnerHandoff,
  context: z.RefinementCtx,
  pathPrefix: 'expected' | 'artifact'
): void {
  for (const field of durableTimestampFields) {
    if (field in artifact) {
      const value = artifact[field as keyof PartnerHandoff];
      if (
        typeof value === 'string' &&
        new Date(value).toISOString() !== value
      ) {
        context.addIssue({
          code: 'custom',
          path: [pathPrefix, field],
          message: 'Durable handoff timestamps must be canonical UTC.'
        });
      }
    }
  }
}

export const partnerHandoffCommitSchema = z
  .object({
    expected: partnerHandoffSchema.nullable(),
    artifact: partnerHandoffSchema
  })
  .strict()
  .superRefine((input, context) => {
    if (input.expected) {
      requireCanonicalTimestamps(input.expected, context, 'expected');
    }
    requireCanonicalTimestamps(input.artifact, context, 'artifact');
  });

export function partnerHandoffArtifactsEqual(
  left: PartnerHandoff,
  right: PartnerHandoff
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const timestampSchema = z
  .union([z.date(), z.string()])
  .transform((value) => (value instanceof Date ? value.toISOString() : value));

const nullableTimestampSchema = timestampSchema.nullable();

const consumedNonceSchema = z
  .object({
    partnerId: publicIdentifierSchema,
    signerKeyId: publicIdentifierSchema,
    callbackNonce: publicIdentifierSchema,
    handoffId: publicIdentifierSchema,
    payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
    consumedAt: timestampSchema
  })
  .strict();

const partnerHandoffRowSchema = z
  .object({
    handoff_id: z.string(),
    tenant_id: z.string(),
    partner_id: z.string(),
    offering_id: z.string(),
    opaque_session_id: z.string(),
    partner_origin: z.string(),
    state_token_sha256: z.string(),
    callback_key_id: z.string(),
    issued_at: timestampSchema,
    expires_at: timestampSchema,
    status: z.string(),
    redirected_at: nullableTimestampSchema,
    unavailable_at: nullableTimestampSchema,
    expired_at: nullableTimestampSchema,
    callback_nonce: z.string().nullable(),
    callback_issued_at: nullableTimestampSchema,
    callback_expires_at: nullableTimestampSchema,
    payload_sha256: z.string().nullable(),
    signer_key_id: z.string().nullable(),
    opaque_partner_reference: z.string().nullable(),
    mode: z.string(),
    production_enabled: z.boolean(),
    nonce_partner_id: z.string().nullable(),
    nonce_signer_key_id: z.string().nullable(),
    nonce_callback_nonce: z.string().nullable(),
    nonce_handoff_id: z.string().nullable(),
    nonce_payload_sha256: z.string().nullable(),
    nonce_consumed_at: nullableTimestampSchema
  })
  .strict();

const absentCallbackStateShape = {
  callback_nonce: z.null(),
  callback_issued_at: z.null(),
  callback_expires_at: z.null(),
  payload_sha256: z.null(),
  signer_key_id: z.null(),
  opaque_partner_reference: z.null()
} as const;

const callbackStateShape = {
  callback_nonce: z.string(),
  callback_issued_at: z.string(),
  callback_expires_at: z.string(),
  payload_sha256: z.string(),
  signer_key_id: z.string()
} as const;

const partnerHandoffStateColumnsSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('prepared'),
      redirected_at: z.null(),
      unavailable_at: z.null(),
      expired_at: z.null(),
      ...absentCallbackStateShape
    })
    .strict(),
  z
    .object({
      status: z.literal('redirected'),
      redirected_at: z.string(),
      unavailable_at: z.null(),
      expired_at: z.null(),
      ...absentCallbackStateShape
    })
    .strict(),
  z
    .object({
      status: z.literal('completed'),
      redirected_at: z.string(),
      unavailable_at: z.null(),
      expired_at: z.null(),
      ...callbackStateShape,
      opaque_partner_reference: z.string()
    })
    .strict(),
  z
    .object({
      status: z.literal('declined'),
      redirected_at: z.string(),
      unavailable_at: z.null(),
      expired_at: z.null(),
      ...callbackStateShape,
      opaque_partner_reference: z.null()
    })
    .strict(),
  z
    .object({
      status: z.literal('cancelled'),
      redirected_at: z.string(),
      unavailable_at: z.null(),
      expired_at: z.null(),
      ...callbackStateShape,
      opaque_partner_reference: z.null()
    })
    .strict(),
  z
    .object({
      status: z.literal('unavailable'),
      redirected_at: z.string().nullable(),
      unavailable_at: z.string(),
      expired_at: z.null(),
      ...absentCallbackStateShape
    })
    .strict(),
  z
    .object({
      status: z.literal('expired'),
      redirected_at: z.string().nullable(),
      unavailable_at: z.null(),
      expired_at: z.string(),
      ...absentCallbackStateShape
    })
    .strict()
]);

function parseRow(row: unknown): PartnerHandoffSnapshot {
  const parsed = partnerHandoffRowSchema.parse(row);
  partnerHandoffStateColumnsSchema.parse({
    status: parsed.status,
    redirected_at: parsed.redirected_at,
    unavailable_at: parsed.unavailable_at,
    expired_at: parsed.expired_at,
    callback_nonce: parsed.callback_nonce,
    callback_issued_at: parsed.callback_issued_at,
    callback_expires_at: parsed.callback_expires_at,
    payload_sha256: parsed.payload_sha256,
    signer_key_id: parsed.signer_key_id,
    opaque_partner_reference: parsed.opaque_partner_reference
  });
  const identity = {
    handoffId: parsed.handoff_id,
    tenantId: parsed.tenant_id,
    partnerId: parsed.partner_id,
    offeringId: parsed.offering_id,
    opaqueSessionId: parsed.opaque_session_id,
    partnerOrigin: parsed.partner_origin,
    stateTokenHash: parsed.state_token_sha256,
    callbackKeyId: parsed.callback_key_id,
    issuedAt: parsed.issued_at,
    expiresAt: parsed.expires_at
  };
  let candidate: unknown;

  switch (parsed.status) {
    case 'prepared':
      candidate = {
        ...identity,
        status: parsed.status,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    case 'redirected':
      candidate = {
        ...identity,
        status: parsed.status,
        redirectedAt: parsed.redirected_at,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    case 'completed':
      candidate = {
        ...identity,
        status: parsed.status,
        redirectedAt: parsed.redirected_at,
        callbackNonce: parsed.callback_nonce,
        callbackIssuedAt: parsed.callback_issued_at,
        callbackExpiresAt: parsed.callback_expires_at,
        payloadHash: parsed.payload_sha256,
        signerKeyId: parsed.signer_key_id,
        opaquePartnerReference: parsed.opaque_partner_reference,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    case 'declined':
    case 'cancelled':
      candidate = {
        ...identity,
        status: parsed.status,
        redirectedAt: parsed.redirected_at,
        callbackNonce: parsed.callback_nonce,
        callbackIssuedAt: parsed.callback_issued_at,
        callbackExpiresAt: parsed.callback_expires_at,
        payloadHash: parsed.payload_sha256,
        signerKeyId: parsed.signer_key_id,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    case 'unavailable':
      candidate = {
        ...identity,
        status: parsed.status,
        ...(parsed.redirected_at ? { redirectedAt: parsed.redirected_at } : {}),
        unavailableAt: parsed.unavailable_at,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    case 'expired':
      candidate = {
        ...identity,
        status: parsed.status,
        ...(parsed.redirected_at ? { redirectedAt: parsed.redirected_at } : {}),
        expiredAt: parsed.expired_at,
        mode: parsed.mode,
        productionEnabled: parsed.production_enabled
      };
      break;
    default:
      candidate = { ...identity, status: parsed.status };
  }

  const artifact = Object.freeze(partnerHandoffSchema.parse(candidate));
  const nonceCandidate = {
    partnerId: parsed.nonce_partner_id,
    signerKeyId: parsed.nonce_signer_key_id,
    callbackNonce: parsed.nonce_callback_nonce,
    handoffId: parsed.nonce_handoff_id,
    payloadHash: parsed.nonce_payload_sha256,
    consumedAt: parsed.nonce_consumed_at
  };
  const nonceValues = Object.values(nonceCandidate);
  const hasNonce = nonceValues.some((value) => value !== null);
  const allNonceFieldsPresent = nonceValues.every((value) => value !== null);
  if (hasNonce !== allNonceFieldsPresent) {
    throw new Error('Partner handoff nonce state is malformed.');
  }
  const consumedNonce: PartnerCallbackNonceRecord | null = allNonceFieldsPresent
    ? Object.freeze(consumedNonceSchema.parse(nonceCandidate))
    : null;
  const callbackTerminal = ['completed', 'declined', 'cancelled'].includes(
    artifact.status
  );
  if (callbackTerminal !== Boolean(consumedNonce)) {
    throw new Error('Partner handoff nonce state is malformed.');
  }
  if (consumedNonce) {
    if (
      !('callbackNonce' in artifact) ||
      consumedNonce.handoffId !== artifact.handoffId ||
      consumedNonce.partnerId !== artifact.partnerId ||
      consumedNonce.signerKeyId !== artifact.signerKeyId ||
      consumedNonce.callbackNonce !== artifact.callbackNonce ||
      consumedNonce.payloadHash !== artifact.payloadHash
    ) {
      throw new Error('Partner handoff nonce state is malformed.');
    }
  }

  return Object.freeze({ artifact, consumedNonce });
}

const selection = `
  partner_handoff.handoff_id,
  partner_handoff.tenant_id,
  partner_handoff.partner_id,
  partner_handoff.offering_id,
  partner_handoff.opaque_session_id,
  partner_handoff.partner_origin,
  partner_handoff.state_token_sha256,
  partner_handoff.callback_key_id,
  partner_handoff.issued_at,
  partner_handoff.expires_at,
  partner_handoff.status,
  partner_handoff.redirected_at,
  partner_handoff.unavailable_at,
  partner_handoff.expired_at,
  partner_handoff.callback_nonce,
  partner_handoff.callback_issued_at,
  partner_handoff.callback_expires_at,
  partner_handoff.payload_sha256,
  partner_handoff.signer_key_id,
  partner_handoff.opaque_partner_reference,
  partner_handoff.mode,
  partner_handoff.production_enabled,
  partner_callback_nonce.partner_id as nonce_partner_id,
  partner_callback_nonce.signer_key_id as nonce_signer_key_id,
  partner_callback_nonce.callback_nonce as nonce_callback_nonce,
  partner_callback_nonce.handoff_id as nonce_handoff_id,
  partner_callback_nonce.payload_sha256 as nonce_payload_sha256,
  partner_callback_nonce.consumed_at as nonce_consumed_at
`;

type Queryable = postgres.Sql | postgres.TransactionSql;

async function selectSnapshot(
  sql: Queryable,
  handoffId: string,
  lock: boolean
): Promise<PartnerHandoffSnapshot | null> {
  const rows = await sql.unsafe(
    `
      select ${selection}
      from partner_handoff
      left join partner_callback_nonce on
        partner_callback_nonce.handoff_id = partner_handoff.handoff_id
      where partner_handoff.handoff_id = $1
      ${lock ? 'for update of partner_handoff' : ''}
    `,
    [handoffId]
  );
  return rows[0] ? parseRow(rows[0]) : null;
}

function columnValues(artifact: PartnerHandoff) {
  return {
    redirectedAt:
      'redirectedAt' in artifact ? (artifact.redirectedAt ?? null) : null,
    unavailableAt: 'unavailableAt' in artifact ? artifact.unavailableAt : null,
    expiredAt: 'expiredAt' in artifact ? artifact.expiredAt : null,
    callbackNonce: 'callbackNonce' in artifact ? artifact.callbackNonce : null,
    callbackIssuedAt:
      'callbackIssuedAt' in artifact ? artifact.callbackIssuedAt : null,
    callbackExpiresAt:
      'callbackExpiresAt' in artifact ? artifact.callbackExpiresAt : null,
    payloadHash: 'payloadHash' in artifact ? artifact.payloadHash : null,
    signerKeyId: 'signerKeyId' in artifact ? artifact.signerKeyId : null,
    opaquePartnerReference:
      'opaquePartnerReference' in artifact
        ? artifact.opaquePartnerReference
        : null
  };
}

export class PostgresPartnerHandoffRepository implements PartnerHandoffRepositoryPort {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async load(handoffId: string): Promise<PartnerHandoffSnapshot | null> {
    const validHandoffId = publicIdentifierSchema.parse(handoffId);
    return selectSnapshot(this.#sql, validHandoffId, false);
  }

  public async commit(
    input: PartnerHandoffCommit
  ): Promise<PartnerHandoffCommitResult> {
    const commit = partnerHandoffCommitSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const lockedRows = await transaction`
        select handoff_id
        from partner_handoff
        where handoff_id = ${commit.artifact.handoffId}
        for update of partner_handoff
      `;
      const callbackTerminal = ['completed', 'declined', 'cancelled'].includes(
        commit.artifact.status
      );

      if (callbackTerminal && 'callbackNonce' in commit.artifact) {
        const existingNonce = await transaction`
          select handoff_id
          from partner_callback_nonce
          where partner_id = ${commit.artifact.partnerId}
            and signer_key_id = ${commit.artifact.signerKeyId}
            and callback_nonce = ${commit.artifact.callbackNonce}
        `;
        if (existingNonce[0]) {
          return 'callback_replay';
        }
      }

      const currentSnapshot = lockedRows[0]
        ? await selectSnapshot(transaction, commit.artifact.handoffId, false)
        : null;

      if (commit.expected === null) {
        if (callbackTerminal) {
          return 'conflict';
        }
        if (currentSnapshot) {
          return partnerHandoffArtifactsEqual(
            currentSnapshot.artifact,
            commit.artifact
          ) && !callbackTerminal
            ? 'unchanged'
            : 'conflict';
        }
        const values = columnValues(commit.artifact);
        const inserted = await transaction`
          insert into partner_handoff (
            handoff_id, tenant_id, partner_id, offering_id, opaque_session_id,
            partner_origin, state_token_sha256, callback_key_id, issued_at,
            expires_at, status, redirected_at, unavailable_at, expired_at,
            callback_nonce, callback_issued_at, callback_expires_at,
            payload_sha256, signer_key_id, opaque_partner_reference, mode,
            production_enabled
          ) values (
            ${commit.artifact.handoffId}, ${commit.artifact.tenantId},
            ${commit.artifact.partnerId}, ${commit.artifact.offeringId},
            ${commit.artifact.opaqueSessionId}, ${commit.artifact.partnerOrigin},
            ${commit.artifact.stateTokenHash},
            ${commit.artifact.callbackKeyId}, ${commit.artifact.issuedAt},
            ${commit.artifact.expiresAt}, ${commit.artifact.status},
            ${values.redirectedAt}, ${values.unavailableAt},
            ${values.expiredAt}, ${values.callbackNonce},
            ${values.callbackIssuedAt}, ${values.callbackExpiresAt},
            ${values.payloadHash}, ${values.signerKeyId},
            ${values.opaquePartnerReference}, ${commit.artifact.mode},
            ${commit.artifact.productionEnabled}
          )
          on conflict (handoff_id) do nothing
          returning handoff_id
        `;
        if (inserted[0]) {
          return 'stored';
        }
        const winner = await selectSnapshot(
          transaction,
          commit.artifact.handoffId,
          true
        );
        return winner &&
          partnerHandoffArtifactsEqual(winner.artifact, commit.artifact)
          ? 'unchanged'
          : 'conflict';
      }

      if (
        !currentSnapshot ||
        !partnerHandoffArtifactsEqual(currentSnapshot.artifact, commit.expected)
      ) {
        return 'conflict';
      }
      if (
        currentSnapshot.consumedNonce &&
        !partnerHandoffArtifactsEqual(currentSnapshot.artifact, commit.artifact)
      ) {
        return 'conflict';
      }
      if (
        !callbackTerminal &&
        partnerHandoffArtifactsEqual(currentSnapshot.artifact, commit.artifact)
      ) {
        return 'unchanged';
      }

      if (callbackTerminal && 'callbackNonce' in commit.artifact) {
        const nonceRows = await transaction`
          insert into partner_callback_nonce (
            partner_id, signer_key_id, callback_nonce, handoff_id,
            payload_sha256
          ) values (
            ${commit.artifact.partnerId}, ${commit.artifact.signerKeyId},
            ${commit.artifact.callbackNonce}, ${commit.artifact.handoffId},
            ${commit.artifact.payloadHash}
          )
          on conflict do nothing
          returning callback_nonce
        `;
        if (!nonceRows[0]) {
          return 'callback_replay';
        }
      }

      const values = columnValues(commit.artifact);
      await transaction`
        insert into partner_handoff (
          handoff_id, tenant_id, partner_id, offering_id, opaque_session_id,
          partner_origin, state_token_sha256, callback_key_id, issued_at,
          expires_at, status, redirected_at, unavailable_at, expired_at,
          callback_nonce, callback_issued_at, callback_expires_at,
          payload_sha256, signer_key_id, opaque_partner_reference, mode,
          production_enabled
        ) values (
          ${commit.artifact.handoffId}, ${commit.artifact.tenantId},
          ${commit.artifact.partnerId}, ${commit.artifact.offeringId},
          ${commit.artifact.opaqueSessionId}, ${commit.artifact.partnerOrigin},
          ${commit.artifact.stateTokenHash}, ${commit.artifact.callbackKeyId},
          ${commit.artifact.issuedAt}, ${commit.artifact.expiresAt},
          ${commit.artifact.status}, ${values.redirectedAt},
          ${values.unavailableAt}, ${values.expiredAt},
          ${values.callbackNonce}, ${values.callbackIssuedAt},
          ${values.callbackExpiresAt}, ${values.payloadHash},
          ${values.signerKeyId}, ${values.opaquePartnerReference},
          ${commit.artifact.mode}, ${commit.artifact.productionEnabled}
        )
        on conflict (handoff_id) do update set
          tenant_id = excluded.tenant_id,
          partner_id = excluded.partner_id,
          offering_id = excluded.offering_id,
          opaque_session_id = excluded.opaque_session_id,
          partner_origin = excluded.partner_origin,
          state_token_sha256 = excluded.state_token_sha256,
          callback_key_id = excluded.callback_key_id,
          issued_at = excluded.issued_at,
          expires_at = excluded.expires_at,
          status = excluded.status,
          redirected_at = excluded.redirected_at,
          unavailable_at = excluded.unavailable_at,
          expired_at = excluded.expired_at,
          callback_nonce = excluded.callback_nonce,
          callback_issued_at = excluded.callback_issued_at,
          callback_expires_at = excluded.callback_expires_at,
          payload_sha256 = excluded.payload_sha256,
          signer_key_id = excluded.signer_key_id,
          opaque_partner_reference = excluded.opaque_partner_reference,
          mode = excluded.mode,
          production_enabled = excluded.production_enabled
      `;
      return 'stored';
    });
  }
}

export function connectPartnerHandoffRepository(databaseUrl: string) {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresPartnerHandoffRepository(sql),
    close: async () => sql.end()
  };
}
