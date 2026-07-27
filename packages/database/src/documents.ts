import {
  publicDocumentSchema,
  publicIdentifierSchema,
  type PublicDocument
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

const timestampSchema = z
  .union([z.date(), z.string().datetime()])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const assetIdSchema = publicDocumentSchema.shape.assetId.and(
  publicIdentifierSchema
);

const documentQuerySchema = z
  .object({
    assetId: assetIdSchema,
    limit: z.number().int().min(1).max(100)
  })
  .strict();

const documentRowSchema = z
  .object({
    id: publicDocumentSchema.shape.id,
    asset_id: assetIdSchema,
    title: publicDocumentSchema.shape.title,
    version: publicDocumentSchema.shape.version,
    public_url: publicDocumentSchema.shape.url,
    sha256: publicDocumentSchema.shape.sha256,
    published_at: timestampSchema,
    source_label: publicDocumentSchema.shape.source,
    publisher: publicDocumentSchema.shape.publisher,
    rights_evidence_id: publicDocumentSchema.shape.rightsEvidenceId
  })
  .strict();

const dossierDocumentRowSchema = documentRowSchema.extend({
  manifest_id: publicIdentifierSchema
});

function projectPublicDocument(
  parsed: z.infer<typeof documentRowSchema>
): PublicDocument {
  return publicDocumentSchema.parse({
    id: parsed.id,
    assetId: parsed.asset_id,
    title: parsed.title,
    version: parsed.version,
    url: parsed.public_url,
    sha256: parsed.sha256,
    publishedAt: parsed.published_at,
    source: parsed.source_label,
    publisher: parsed.publisher,
    rightsEvidenceId: parsed.rights_evidence_id
  });
}

export function parsePublicDocumentRows(
  rows: readonly unknown[]
): PublicDocument[] {
  const documents = rows.map((row) =>
    projectPublicDocument(documentRowSchema.parse(row))
  );
  if (
    new Set(documents.map((document) => document.id)).size !== documents.length
  ) {
    throw new Error('Public document rows contain duplicate identities.');
  }
  return documents;
}

export function parsePublicDossierDocumentRows(
  rows: readonly unknown[],
  manifestId: string
): PublicDocument[] {
  const validManifestId = publicIdentifierSchema.parse(manifestId);
  const parsed = rows.map((row) => dossierDocumentRowSchema.parse(row));
  return parsePublicDocumentRows(
    parsed.map(({ manifest_id: rowManifestId, ...document }) => {
      if (rowManifestId !== validManifestId) {
        throw new Error(
          'Public document rows do not match the accepted dossier.'
        );
      }
      return document;
    })
  );
}

export class PostgresPublicDocumentRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async listForAsset(input: {
    assetId: string;
    limit: number;
  }): Promise<PublicDocument[]> {
    const query = documentQuerySchema.parse(input);
    const rows = await this.#sql`
      select
        id,
        asset_id,
        title,
        version,
        public_url,
        sha256,
        published_at,
        source_label,
        publisher,
        rights_evidence_id
      from public_document
      where asset_id = ${query.assetId}
      order by published_at desc, id asc
      limit ${query.limit}
    `;

    return parsePublicDocumentRows(rows);
  }
}

export interface PublicDocumentRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresPublicDocumentRepository;
}

export function connectPublicDocumentRepository(
  databaseUrl: string
): PublicDocumentRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });

  return {
    repository: new PostgresPublicDocumentRepository(sql),
    close: async () => sql.end()
  };
}
