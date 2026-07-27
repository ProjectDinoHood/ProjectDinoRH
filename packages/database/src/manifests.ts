import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema,
  publicManifestSchema,
  publicAssetDossierSchema,
  base64SignatureSchema,
  type PublicAssetDossier,
  type PublicManifest
} from '@project-dino/contracts';
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import { parsePublicDossierDocumentRows } from './documents.js';

export const manifestKindSchema = z.enum(['asset', 'policy', 'capability']);
export type ManifestKind = z.infer<typeof manifestKindSchema>;

export function canonicalPublicAssetDossierHash(input: unknown): string {
  const dossier = publicAssetDossierSchema.parse(input);
  return createHash('sha256')
    .update(JSON.stringify(dossier), 'utf8')
    .digest('hex');
}

function earliestDossierExpiry(dossier: PublicAssetDossier): string {
  const expiries = [
    dossier.asset.evidence.expiresAt,
    dossier.deployment.evidence.expiresAt,
    dossier.issuer.evidence.expiresAt,
    ...dossier.roles.map((role) => role.evidence.expiresAt),
    dossier.supply.evidence.expiresAt,
    dossier.pause.evidence.expiresAt,
    dossier.policy.evidence.expiresAt,
    ...dossier.publicationRights.map((rights) => rights.evidence.expiresAt)
  ];
  return expiries.reduce((earliest, expiry) =>
    Date.parse(expiry) < Date.parse(earliest) ? expiry : earliest
  );
}

export const publicAssetDossierAcceptanceCandidateSchema = z
  .object({
    dossierId: publicIdentifierSchema,
    payloadHash: canonicalSha256Schema,
    algorithm: manifestSignatureAlgorithmSchema,
    signerKeyId: publicIdentifierSchema,
    signature: base64SignatureSchema,
    dossier: publicAssetDossierSchema
  })
  .strict()
  .superRefine((candidate, context) => {
    const signature = Buffer.from(candidate.signature, 'base64');
    if (
      signature.byteLength !== 64 ||
      signature.toString('base64') !== candidate.signature
    ) {
      context.addIssue({
        code: 'custom',
        path: ['signature'],
        message: 'Dossier signature encoding is invalid.'
      });
    }
    if (
      candidate.payloadHash !==
      canonicalPublicAssetDossierHash(candidate.dossier)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['payloadHash'],
        message: 'Dossier payload hash does not match the canonical dossier.'
      });
    }
  })
  .transform((candidate) => ({
    ...candidate,
    kind: 'asset' as const,
    subjectId: `dossier:${candidate.dossier.asset.assetId}`,
    publisherId: candidate.dossier.issuer.issuerId,
    issuedAt: candidate.dossier.generatedAt,
    expiresAt: earliestDossierExpiry(candidate.dossier)
  }));

export type PublicAssetDossierAcceptanceCandidate = z.infer<
  typeof publicAssetDossierAcceptanceCandidateSchema
>;

export function parsePublicAssetDossierAcceptanceCandidate(
  input: unknown,
  now: Date
): PublicAssetDossierAcceptanceCandidate {
  const candidate = publicAssetDossierAcceptanceCandidateSchema.parse(input);
  const currentTime = now.getTime();
  if (
    !Number.isFinite(currentTime) ||
    Date.parse(candidate.issuedAt) > currentTime ||
    Date.parse(candidate.expiresAt) <= currentTime
  ) {
    throw new Error('Public asset dossier is not current.');
  }
  return candidate;
}

function manifestIdentity(payload: PublicManifest): {
  kind: ManifestKind;
  subjectId: string;
} {
  if ('network' in payload) {
    return { kind: 'asset', subjectId: payload.assetId };
  }
  if ('policyId' in payload) {
    return { kind: 'policy', subjectId: payload.policyId };
  }
  return { kind: 'capability', subjectId: payload.publisherId };
}

export const manifestAcceptanceCandidateSchema = z
  .object({
    kind: manifestKindSchema,
    subjectId: publicIdentifierSchema,
    manifestId: publicIdentifierSchema,
    publisherId: publicIdentifierSchema,
    issuedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema,
    payloadHash: canonicalSha256Schema,
    algorithm: manifestSignatureAlgorithmSchema,
    signerKeyId: publicIdentifierSchema,
    signature: base64SignatureSchema,
    payload: publicManifestSchema
  })
  .strict()
  .superRefine((candidate, context) => {
    if (candidate.subjectId.startsWith('dossier:')) {
      context.addIssue({
        code: 'custom',
        path: ['subjectId'],
        message: 'Dossier subjects require public dossier acceptance.'
      });
    }
    const signature = Buffer.from(candidate.signature, 'base64');
    if (
      signature.byteLength !== 64 ||
      signature.toString('base64') !== candidate.signature
    ) {
      context.addIssue({
        code: 'custom',
        path: ['signature'],
        message: 'Manifest signature encoding is invalid.'
      });
    }
    if (Date.parse(candidate.expiresAt) <= Date.parse(candidate.issuedAt)) {
      context.addIssue({
        code: 'custom',
        path: ['expiresAt'],
        message: 'Manifest expiration must follow issuance.'
      });
    }

    const identity = manifestIdentity(candidate.payload);
    const expected = {
      kind: identity.kind,
      subjectId: identity.subjectId,
      manifestId: candidate.payload.manifestId,
      publisherId: candidate.payload.publisherId,
      issuedAt: candidate.payload.issuedAt,
      expiresAt: candidate.payload.expiresAt
    };

    for (const [field, expectedValue] of Object.entries(expected)) {
      if (candidate[field as keyof typeof expected] !== expectedValue) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `Manifest ${field} does not match the payload.`
        });
      }
    }
  });

export type ManifestAcceptanceCandidate = z.infer<
  typeof manifestAcceptanceCandidateSchema
>;

export interface ManifestAcceptanceResult {
  record: ManifestAcceptanceCandidate;
  status: 'accepted' | 'unchanged';
}

export type PublicAssetDossierAcceptanceResult =
  | {
      ok: true;
      status: 'accepted' | 'unchanged';
      dossier: PublicAssetDossier;
    }
  | {
      ok: false;
      error: {
        family:
          | 'public_asset_dossier_conflict'
          | 'public_asset_dossier_rollback'
          | 'public_asset_dossier_unavailable';
      };
    };

export type PublicAssetDossierReadResult =
  | { ok: true; dossier: PublicAssetDossier }
  | {
      ok: false;
      error: { family: 'public_asset_dossier_unavailable' };
    };

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function successfulDossierResult(
  status: 'accepted' | 'unchanged',
  dossier: PublicAssetDossier
): PublicAssetDossierAcceptanceResult {
  return deepFreeze({
    ok: true,
    status,
    dossier: structuredClone(dossier)
  });
}

function failedDossierResult(
  family:
    | 'public_asset_dossier_conflict'
    | 'public_asset_dossier_rollback'
    | 'public_asset_dossier_unavailable'
): PublicAssetDossierAcceptanceResult {
  return deepFreeze({ ok: false, error: { family } });
}

function unavailableDossierReadResult(): PublicAssetDossierReadResult {
  return deepFreeze({
    ok: false,
    error: { family: 'public_asset_dossier_unavailable' }
  });
}

function hasExactDocumentProjection(
  rows: readonly unknown[],
  dossier: PublicAssetDossier,
  manifestId: string
): boolean {
  const documents = parsePublicDossierDocumentRows(rows, manifestId).sort(
    (left, right) => left.id.localeCompare(right.id)
  );
  const expected = [...dossier.documents].sort((left, right) =>
    left.id.localeCompare(right.id)
  );
  return JSON.stringify(documents) === JSON.stringify(expected);
}

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const persistedDossierSnapshotSchema = z
  .object({
    manifest_id: publicIdentifierSchema,
    publisher_id: publicIdentifierSchema,
    issued_at: timestampSchema,
    expires_at: timestampSchema,
    payload_sha256: canonicalSha256Schema,
    signature_algorithm: manifestSignatureAlgorithmSchema,
    signer_key_id: publicIdentifierSchema,
    signature: base64SignatureSchema,
    payload: publicAssetDossierSchema
  })
  .strict();

const persistedDossierReadSchema = z
  .object({
    manifest_id: publicIdentifierSchema,
    publisher_id: publicIdentifierSchema,
    issued_at: timestampSchema,
    expires_at: timestampSchema,
    payload_sha256: canonicalSha256Schema,
    signature_algorithm: manifestSignatureAlgorithmSchema,
    signer_key_id: publicIdentifierSchema,
    signature: base64SignatureSchema,
    payload: publicAssetDossierSchema
  })
  .strict();

function isValidPersistedDossierSnapshot(
  snapshot: z.infer<typeof persistedDossierSnapshotSchema>,
  subjectId: string
): boolean {
  const signature = Buffer.from(snapshot.signature, 'base64');
  return (
    canonicalPublicAssetDossierHash(snapshot.payload) ===
      snapshot.payload_sha256 &&
    snapshot.issued_at === snapshot.payload.generatedAt &&
    `dossier:${snapshot.payload.asset.assetId}` === subjectId &&
    snapshot.publisher_id === snapshot.payload.issuer.issuerId &&
    earliestDossierExpiry(snapshot.payload) === snapshot.expires_at &&
    signature.byteLength === 64 &&
    signature.toString('base64') === snapshot.signature
  );
}

const publicDossierManifestRowSchema = z
  .object({
    id: publicIdentifierSchema,
    asset_id: publicIdentifierSchema,
    schema_version: z.literal('1.0.0'),
    version: timestampSchema,
    publisher: publicIdentifierSchema,
    issued_at: timestampSchema,
    expires_at: timestampSchema,
    content_sha256: canonicalSha256Schema,
    signature: base64SignatureSchema
  })
  .strict();

function hasExactPublicManifest(
  rows: readonly unknown[],
  snapshot: z.infer<typeof persistedDossierReadSchema>
): boolean {
  if (rows.length !== 1) return false;
  const manifest = publicDossierManifestRowSchema.parse(rows[0]);
  return (
    manifest.id === snapshot.manifest_id &&
    manifest.asset_id === snapshot.payload.asset.assetId &&
    manifest.schema_version === snapshot.payload.schemaVersion &&
    manifest.version === snapshot.issued_at &&
    manifest.publisher === snapshot.publisher_id &&
    manifest.issued_at === snapshot.issued_at &&
    manifest.expires_at === snapshot.expires_at &&
    manifest.content_sha256 === snapshot.payload_sha256 &&
    manifest.signature === snapshot.signature
  );
}

const manifestAcceptanceRowSchema = z
  .object({
    manifest_kind: manifestKindSchema,
    subject_id: publicIdentifierSchema,
    manifest_id: publicIdentifierSchema,
    publisher_id: publicIdentifierSchema,
    issued_at: timestampSchema,
    expires_at: timestampSchema,
    payload_sha256: canonicalSha256Schema,
    signature_algorithm: manifestSignatureAlgorithmSchema,
    signer_key_id: publicIdentifierSchema,
    signature: base64SignatureSchema,
    payload: publicManifestSchema
  })
  .strict();

function parseRow(row: unknown): ManifestAcceptanceCandidate {
  const parsed = manifestAcceptanceRowSchema.parse(row);
  return manifestAcceptanceCandidateSchema.parse({
    kind: parsed.manifest_kind,
    subjectId: parsed.subject_id,
    manifestId: parsed.manifest_id,
    publisherId: parsed.publisher_id,
    issuedAt: parsed.issued_at,
    expiresAt: parsed.expires_at,
    payloadHash: parsed.payload_sha256,
    algorithm: parsed.signature_algorithm,
    signerKeyId: parsed.signer_key_id,
    signature: parsed.signature,
    payload: parsed.payload
  });
}

const selection = `
  manifest_kind,
  subject_id,
  manifest_id,
  publisher_id,
  issued_at,
  expires_at,
  payload_sha256,
  signature_algorithm,
  signer_key_id,
  signature,
  payload
`;

export class PostgresManifestAcceptanceRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async find(
    kind: ManifestKind,
    subjectId: string
  ): Promise<ManifestAcceptanceCandidate | null> {
    const validKind = manifestKindSchema.parse(kind);
    const validSubjectId = publicIdentifierSchema.parse(subjectId);
    const rows = await this.#sql.unsafe(
      `select ${selection}
       from manifest_acceptance
       where manifest_kind = $1 and subject_id = $2
       limit 1`,
      [validKind, validSubjectId]
    );
    return rows[0] ? parseRow(rows[0]) : null;
  }

  public async accept(
    input: ManifestAcceptanceCandidate
  ): Promise<ManifestAcceptanceResult> {
    const candidate = manifestAcceptanceCandidateSchema.parse(input);
    const rows = await this.#sql`
      insert into manifest_acceptance (
        manifest_kind,
        subject_id,
        manifest_id,
        publisher_id,
        issued_at,
        expires_at,
        payload_sha256,
        signature_algorithm,
        signer_key_id,
        signature,
        payload
      ) values (
        ${candidate.kind},
        ${candidate.subjectId},
        ${candidate.manifestId},
        ${candidate.publisherId},
        ${candidate.issuedAt},
        ${candidate.expiresAt},
        ${candidate.payloadHash},
        ${candidate.algorithm},
        ${candidate.signerKeyId},
        ${candidate.signature},
        ${this.#sql.json(candidate.payload)}
      )
      on conflict (manifest_kind, subject_id) do update set
        manifest_id = excluded.manifest_id,
        publisher_id = excluded.publisher_id,
        issued_at = excluded.issued_at,
        expires_at = excluded.expires_at,
        payload_sha256 = excluded.payload_sha256,
        signature_algorithm = excluded.signature_algorithm,
        signer_key_id = excluded.signer_key_id,
        signature = excluded.signature,
        payload = excluded.payload,
        accepted_at = now()
      where excluded.issued_at > manifest_acceptance.issued_at
      returning ${this.#sql.unsafe(selection)}
    `;

    if (rows[0]) {
      return { record: parseRow(rows[0]), status: 'accepted' };
    }

    const current = await this.find(candidate.kind, candidate.subjectId);
    if (!current) {
      throw new Error('Manifest acceptance state could not be read.');
    }
    const candidateTime = Date.parse(candidate.issuedAt);
    const currentTime = Date.parse(current.issuedAt);
    if (candidateTime < currentTime) {
      throw new Error('Manifest release would roll back persisted state.');
    }
    if (
      candidateTime === currentTime &&
      candidate.payloadHash !== current.payloadHash
    ) {
      throw new Error('Manifest release conflicts at the persisted timestamp.');
    }
    if (
      candidateTime === currentTime &&
      candidate.payloadHash === current.payloadHash
    ) {
      return { record: current, status: 'unchanged' };
    }
    throw new Error('Manifest acceptance state changed concurrently.');
  }

  public async acceptPublicAssetDossier(
    input: unknown,
    now: Date
  ): Promise<PublicAssetDossierAcceptanceResult> {
    try {
      const candidate = parsePublicAssetDossierAcceptanceCandidate(input, now);

      return await this.#sql.begin(async (transaction) => {
        await transaction`
        select pg_advisory_xact_lock(hashtextextended(${candidate.subjectId}, 0))
      `;
        const currentRows = await transaction`
        select
          manifest_id,
          publisher_id,
          issued_at,
          expires_at,
          payload_sha256,
          signature_algorithm,
          signer_key_id,
          signature,
          payload
        from manifest_acceptance
        where manifest_kind = ${candidate.kind}
          and subject_id = ${candidate.subjectId}
        for update
      `;
        if (currentRows.length > 1) {
          return failedDossierResult('public_asset_dossier_unavailable');
        }
        if (currentRows[0]) {
          const current = persistedDossierSnapshotSchema.safeParse(
            currentRows[0]
          );
          if (!current.success) {
            return failedDossierResult('public_asset_dossier_unavailable');
          }
          if (
            !isValidPersistedDossierSnapshot(current.data, candidate.subjectId)
          ) {
            return failedDossierResult('public_asset_dossier_unavailable');
          }
          const publicManifestRows = await transaction`
            select
              id,
              asset_id,
              schema_version,
              version,
              publisher,
              issued_at,
              expires_at,
              content_sha256,
              signature
            from public_manifest
            where id = ${current.data.manifest_id}
            limit 2
          `;
          if (!hasExactPublicManifest(publicManifestRows, current.data)) {
            return failedDossierResult('public_asset_dossier_unavailable');
          }
          const documentRows = await transaction`
            select
              id,
              asset_id,
              manifest_id,
              title,
              version,
              public_url,
              sha256,
              published_at,
              source_label,
              publisher,
              rights_evidence_id
            from public_document
            where asset_id = ${current.data.payload.asset.assetId}
            order by id asc
          `;
          if (
            !hasExactDocumentProjection(
              documentRows,
              current.data.payload,
              current.data.manifest_id
            )
          ) {
            return failedDossierResult('public_asset_dossier_unavailable');
          }
          const candidateTime = Date.parse(candidate.issuedAt);
          const currentTime = Date.parse(current.data.issued_at);
          if (candidateTime < currentTime) {
            return failedDossierResult('public_asset_dossier_rollback');
          }
          if (
            candidateTime === currentTime &&
            candidate.payloadHash !== current.data.payload_sha256
          ) {
            return failedDossierResult('public_asset_dossier_conflict');
          }
          if (candidateTime === currentTime) {
            if (
              current.data.manifest_id !== candidate.dossierId ||
              current.data.publisher_id !== candidate.publisherId ||
              current.data.signature_algorithm !== candidate.algorithm ||
              current.data.signer_key_id !== candidate.signerKeyId ||
              current.data.signature !== candidate.signature
            ) {
              return failedDossierResult('public_asset_dossier_conflict');
            }
            return successfulDossierResult('unchanged', current.data.payload);
          }
        }
        const acceptedRows = await transaction`
          insert into manifest_acceptance (
            manifest_kind,
            subject_id,
            manifest_id,
            publisher_id,
            issued_at,
            expires_at,
            payload_sha256,
            signature_algorithm,
            signer_key_id,
            signature,
            payload
          ) values (
            ${candidate.kind},
            ${candidate.subjectId},
            ${candidate.dossierId},
            ${candidate.publisherId},
            ${candidate.issuedAt},
            ${candidate.expiresAt},
            ${candidate.payloadHash},
            ${candidate.algorithm},
            ${candidate.signerKeyId},
            ${candidate.signature},
            ${transaction.json(candidate.dossier)}
          )
          on conflict (manifest_kind, subject_id) do update set
            manifest_id = excluded.manifest_id,
            publisher_id = excluded.publisher_id,
            issued_at = excluded.issued_at,
            expires_at = excluded.expires_at,
            payload_sha256 = excluded.payload_sha256,
            signature_algorithm = excluded.signature_algorithm,
            signer_key_id = excluded.signer_key_id,
            signature = excluded.signature,
            payload = excluded.payload,
            accepted_at = now()
          where excluded.issued_at > manifest_acceptance.issued_at
          returning manifest_id
        `;
        if (
          acceptedRows.length !== 1 ||
          acceptedRows[0]?.manifest_id !== candidate.dossierId
        ) {
          return failedDossierResult('public_asset_dossier_unavailable');
        }
        await transaction`
        insert into public_manifest (
          id,
          asset_id,
          schema_version,
          version,
          publisher,
          issued_at,
          expires_at,
          content_sha256,
          signature
        ) values (
          ${candidate.dossierId},
          ${candidate.dossier.asset.assetId},
          ${candidate.dossier.schemaVersion},
          ${candidate.issuedAt},
          ${candidate.publisherId},
          ${candidate.issuedAt},
          ${candidate.expiresAt},
          ${candidate.payloadHash},
          ${candidate.signature}
        )
      `;
        await transaction`
        delete from public_document
        where asset_id = ${candidate.dossier.asset.assetId}
      `;
        for (const document of candidate.dossier.documents) {
          await transaction`
          insert into public_document (
            id,
            asset_id,
            manifest_id,
            title,
            version,
            public_url,
            sha256,
            source_label,
            publisher,
            rights_evidence_id,
            published_at
          ) values (
            ${document.id},
            ${document.assetId},
            ${candidate.dossierId},
            ${document.title},
            ${document.version},
            ${document.url},
            ${document.sha256},
            ${document.source},
            ${document.publisher},
            ${document.rightsEvidenceId},
            ${document.publishedAt}
          )
        `;
        }
        return successfulDossierResult('accepted', candidate.dossier);
      });
    } catch {
      return failedDossierResult('public_asset_dossier_unavailable');
    }
  }

  public async findPublicAssetDossier(
    assetId: string,
    now: Date
  ): Promise<PublicAssetDossierReadResult> {
    try {
      const validAssetId = publicIdentifierSchema.parse(assetId);
      const currentTime = now.getTime();
      if (!Number.isFinite(currentTime)) {
        throw new Error('Invalid dossier read time.');
      }
      return await this.#sql.begin(async (transaction) => {
        await transaction`set transaction isolation level repeatable read`;
        const snapshots = await transaction`
          select
            manifest_id,
            publisher_id,
            issued_at,
            expires_at,
            payload_sha256,
            signature_algorithm,
            signer_key_id,
            signature,
            payload
          from manifest_acceptance
          where manifest_kind = 'asset'
            and subject_id = ${`dossier:${validAssetId}`}
          limit 2
        `;
        if (snapshots.length !== 1) {
          return unavailableDossierReadResult();
        }
        const snapshot = persistedDossierReadSchema.parse(snapshots[0]);
        if (
          snapshot.payload.asset.assetId !== validAssetId ||
          snapshot.publisher_id !== snapshot.payload.issuer.issuerId ||
          snapshot.issued_at !== snapshot.payload.generatedAt ||
          snapshot.expires_at !== earliestDossierExpiry(snapshot.payload) ||
          snapshot.payload_sha256 !==
            canonicalPublicAssetDossierHash(snapshot.payload) ||
          Date.parse(snapshot.expires_at) <= currentTime
        ) {
          return unavailableDossierReadResult();
        }
        const publicManifestRows = await transaction`
          select
            id,
            asset_id,
            schema_version,
            version,
            publisher,
            issued_at,
            expires_at,
            content_sha256,
            signature
          from public_manifest
          where id = ${snapshot.manifest_id}
          limit 2
        `;
        if (!hasExactPublicManifest(publicManifestRows, snapshot)) {
          return unavailableDossierReadResult();
        }
        const rows = await transaction`
          select
            id,
            asset_id,
            manifest_id,
            title,
            version,
            public_url,
            sha256,
            published_at,
            source_label,
            publisher,
            rights_evidence_id
          from public_document
          where asset_id = ${validAssetId}
          order by id asc
        `;
        if (
          !hasExactDocumentProjection(
            rows,
            snapshot.payload,
            snapshot.manifest_id
          )
        ) {
          return unavailableDossierReadResult();
        }
        return deepFreeze({
          ok: true as const,
          dossier: structuredClone(snapshot.payload)
        });
      });
    } catch {
      return unavailableDossierReadResult();
    }
  }
}

export interface ManifestAcceptanceRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresManifestAcceptanceRepository;
}

export function connectManifestAcceptanceRepository(
  databaseUrl: string
): ManifestAcceptanceRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });

  return {
    repository: new PostgresManifestAcceptanceRepository(sql),
    close: async () => sql.end()
  };
}
