import { z } from 'zod';
import {
  materialFactSchema,
  publicDocumentSchema,
  sourceLabelSchema
} from './public.js';

export const publicIdentifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);

export const schemaVersionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
export const isoDateTimeSchema = z.string().datetime({ offset: true });
export const sha256Schema = z.string().regex(/^[a-fA-F0-9]{64}$/);
export const canonicalSha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
export const evmAddressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
export const manifestSignatureAlgorithmSchema = z.literal('Ed25519');
export const base64SignatureSchema = z
  .string()
  .min(4)
  .max(4096)
  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);

export const targetNetworkSchema = z
  .object({
    name: z.enum(['Robinhood Chain', 'Robinhood Chain Testnet']),
    chainId: z.union([z.literal(4663), z.literal(46630)]),
    gasAsset: z.literal('ETH')
  })
  .strict()
  .superRefine((network, context) => {
    const validPair =
      (network.name === 'Robinhood Chain' && network.chainId === 4663) ||
      (network.name === 'Robinhood Chain Testnet' && network.chainId === 46630);
    if (!validPair) {
      context.addIssue({
        code: 'custom',
        message: 'Robinhood network name and chain ID do not match.'
      });
    }
  });

const publicDossierUrlSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.username === '' &&
        url.password === ''
      );
    } catch {
      return false;
    }
  });

export const publicDossierEvidenceSchema = z
  .object({
    source: sourceLabelSchema,
    reference: publicDossierUrlSchema,
    observedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema
  })
  .strict();

const issuerDossierEvidenceSchema = publicDossierEvidenceSchema.extend({
  source: z.literal('declared_by_issuer')
});

const observedDossierEvidenceSchema = publicDossierEvidenceSchema.extend({
  source: z.literal('observed_onchain')
});

const publicationRightsEvidenceSchema = publicDossierEvidenceSchema.extend({
  source: z.enum(['declared_by_issuer', 'attested_by_partner'])
});

export const publicAssetDeclarationSchema = z
  .object({
    assetId: publicIdentifierSchema,
    name: z.string().min(1).max(120),
    symbol: z.string().min(1).max(24),
    network: targetNetworkSchema,
    contractAddress: evmAddressSchema,
    evidence: issuerDossierEvidenceSchema
  })
  .strict();

export const publicDeploymentEvidenceSchema = z
  .object({
    assetId: publicIdentifierSchema,
    contractAddress: evmAddressSchema,
    codeHash: canonicalSha256Schema,
    evidence: observedDossierEvidenceSchema
  })
  .strict();

export const publicIssuerDeclarationSchema = z
  .object({
    assetId: publicIdentifierSchema,
    issuerId: publicIdentifierSchema,
    name: z.string().min(1).max(160),
    evidence: issuerDossierEvidenceSchema
  })
  .strict();

export const publicRoleEvidenceSchema = z
  .object({
    id: publicIdentifierSchema,
    assetId: publicIdentifierSchema,
    role: publicIdentifierSchema.max(100),
    address: evmAddressSchema,
    evidence: observedDossierEvidenceSchema
  })
  .strict();

export const publicSupplyEvidenceSchema = z
  .object({
    assetId: publicIdentifierSchema,
    totalSupply: z.string().max(500).regex(/^\d+$/),
    decimals: z.number().int().min(0).max(255),
    evidence: observedDossierEvidenceSchema
  })
  .strict();

export const publicPauseEvidenceSchema = z
  .object({
    assetId: publicIdentifierSchema,
    status: z.enum(['observed', 'paused']),
    evidence: observedDossierEvidenceSchema
  })
  .strict();

export const publicPolicyEvidenceSchema = z
  .object({
    assetId: publicIdentifierSchema,
    policyId: publicIdentifierSchema,
    rulesHash: canonicalSha256Schema,
    evidence: issuerDossierEvidenceSchema
  })
  .strict();

export const publicDossierDocumentSchema = publicDocumentSchema.extend({
  sha256: canonicalSha256Schema,
  url: publicDossierUrlSchema
});

export const publicPublicationRightsSchema = z
  .object({
    id: publicIdentifierSchema,
    assetId: publicIdentifierSchema,
    documentId: publicIdentifierSchema,
    publisher: z.string().min(1).max(160),
    scope: z.literal('public_display'),
    evidence: publicationRightsEvidenceSchema
  })
  .strict();

const partialPublicAssetDossierInputBaseSchema = z
  .object({
    asset: publicAssetDeclarationSchema.optional(),
    deployment: publicDeploymentEvidenceSchema.optional(),
    issuer: publicIssuerDeclarationSchema.optional(),
    roles: z.array(publicRoleEvidenceSchema).max(50).optional(),
    supply: publicSupplyEvidenceSchema.optional(),
    pause: publicPauseEvidenceSchema.optional(),
    policy: publicPolicyEvidenceSchema.optional(),
    documents: z.array(publicDossierDocumentSchema).max(100).optional(),
    publicationRights: z
      .array(publicPublicationRightsSchema)
      .max(100)
      .optional()
  })
  .strict();

type RefinablePublicAssetDossier = z.infer<
  typeof partialPublicAssetDossierInputBaseSchema
>;

function refinePublicAssetDossier(
  dossier: RefinablePublicAssetDossier,
  context: z.RefinementCtx
): void {
  const collections = [
    ['roles', dossier.roles ?? []],
    ['documents', dossier.documents ?? []],
    ['publicationRights', dossier.publicationRights ?? []]
  ] as const;

  collections.forEach(([name, records]) => {
    const ids = new Set<string>();
    records.forEach((record, index) => {
      if (ids.has(record.id)) {
        context.addIssue({
          code: 'custom',
          path: [name, index, 'id'],
          message: `Public dossier ${name} IDs must be unique.`
        });
      }
      ids.add(record.id);
    });
  });

  const assetId = dossier.asset?.assetId;
  if (assetId !== undefined) {
    const sections = [
      ['deployment', dossier.deployment],
      ['issuer', dossier.issuer],
      ['supply', dossier.supply],
      ['pause', dossier.pause],
      ['policy', dossier.policy]
    ] as const;

    sections.forEach(([name, section]) => {
      if (section !== undefined && section.assetId !== assetId) {
        context.addIssue({
          code: 'custom',
          path: [name, 'assetId'],
          message: 'Public dossier evidence must match the declared asset.'
        });
      }
    });

    collections.forEach(([name, records]) => {
      records.forEach((record, index) => {
        if (record.assetId !== assetId) {
          context.addIssue({
            code: 'custom',
            path: [name, index, 'assetId'],
            message: 'Public dossier evidence must match the declared asset.'
          });
        }
      });
    });
  }

  if (
    dossier.asset !== undefined &&
    dossier.deployment !== undefined &&
    dossier.asset.contractAddress.toLowerCase() !==
      dossier.deployment.contractAddress.toLowerCase()
  ) {
    context.addIssue({
      code: 'custom',
      path: ['deployment', 'contractAddress'],
      message: 'Public dossier contract addresses conflict.'
    });
  }

  if (
    dossier.documents !== undefined &&
    dossier.documents.length > 0 &&
    dossier.publicationRights !== undefined &&
    dossier.publicationRights.length > 0
  ) {
    const rightsById = new Map(
      dossier.publicationRights.map((rights) => [rights.id, rights])
    );
    const documentIds = new Set(
      dossier.documents.map((document) => document.id)
    );

    dossier.documents.forEach((document, index) => {
      const rights = rightsById.get(document.rightsEvidenceId);
      if (
        rights === undefined ||
        rights.documentId !== document.id ||
        rights.assetId !== document.assetId ||
        rights.publisher !== document.publisher
      ) {
        context.addIssue({
          code: 'custom',
          path: ['documents', index, 'rightsEvidenceId'],
          message: 'Public document rights do not match the document.'
        });
      }
    });

    dossier.publicationRights.forEach((rights, index) => {
      if (!documentIds.has(rights.documentId)) {
        context.addIssue({
          code: 'custom',
          path: ['publicationRights', index, 'documentId'],
          message: 'Publication rights must reference a dossier document.'
        });
      }
    });
  }
}

export const partialPublicAssetDossierInputSchema =
  partialPublicAssetDossierInputBaseSchema.superRefine(
    refinePublicAssetDossier
  );

export const publicAssetDossierInputSchema = z
  .object({
    asset: publicAssetDeclarationSchema,
    deployment: publicDeploymentEvidenceSchema,
    issuer: publicIssuerDeclarationSchema,
    roles: z.array(publicRoleEvidenceSchema).min(1).max(50),
    supply: publicSupplyEvidenceSchema,
    pause: publicPauseEvidenceSchema,
    policy: publicPolicyEvidenceSchema,
    documents: z.array(publicDossierDocumentSchema).min(1).max(100),
    publicationRights: z.array(publicPublicationRightsSchema).min(1).max(100)
  })
  .strict()
  .superRefine(refinePublicAssetDossier);

export const officialRecordAvailabilitySchema = z
  .object({
    status: z.literal('unavailable'),
    decisionReference: z.literal('A-03')
  })
  .strict();

export const publicAssetDossierCategories = [
  'asset',
  'deployment',
  'issuer',
  'roles',
  'supply',
  'pause',
  'policy',
  'documents',
  'publication_rights'
] as const;

export const publicAssetDossierCategorySchema = z.enum(
  publicAssetDossierCategories
);

export const publicAssetDossierSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
    generatedAt: isoDateTimeSchema,
    asset: publicAssetDeclarationSchema,
    deployment: publicDeploymentEvidenceSchema,
    issuer: publicIssuerDeclarationSchema,
    roles: z.array(publicRoleEvidenceSchema).min(1).max(50),
    supply: publicSupplyEvidenceSchema,
    pause: publicPauseEvidenceSchema,
    policy: publicPolicyEvidenceSchema,
    documents: z.array(publicDossierDocumentSchema).min(1).max(100),
    publicationRights: z.array(publicPublicationRightsSchema).min(1).max(100),
    officialRecord: officialRecordAvailabilitySchema
  })
  .strict()
  .superRefine((dossier, context) => {
    const result = publicAssetDossierInputSchema.safeParse({
      asset: dossier.asset,
      deployment: dossier.deployment,
      issuer: dossier.issuer,
      roles: dossier.roles,
      supply: dossier.supply,
      pause: dossier.pause,
      policy: dossier.policy,
      documents: dossier.documents,
      publicationRights: dossier.publicationRights
    });

    if (!result.success) {
      context.addIssue({
        code: 'custom',
        message: 'Public dossier output contains invalid evidence.'
      });
    }
  });

export const capabilityFlagNames = [
  'OBSERVE_MAINNET_ENABLED',
  'PARTNER_PASSPORT_ENABLED',
  'ISSUER_STUDIO_ENABLED',
  'RESTRICTED_ASSET_DEPLOYMENT_ENABLED',
  'PARTNER_HANDOFF_ENABLED',
  'INLINE_PERMIT_DVP_ENABLED',
  'AUTHORIZED_TRANSFERS_ENABLED',
  'RECORDKEEPER_SYNC_ENABLED',
  'PUBLIC_VERIFICATION_ENABLED',
  'VERIFIER_STAKING_ENABLED',
  'VERIFIER_REWARDS_ENABLED',
  'DINO_TOKEN_INTEGRATION_ENABLED',
  'ROBINHOOD_APP_INTEGRATION_ENABLED',
  'PUBLIC_PERMANENT_STORAGE_ENABLED'
] as const;

export const economicCapabilityNames = [
  'RETAIL_ECONOMIC_ACCESS_ENABLED',
  'ASSET_WRAPPING_ENABLED',
  'EMBEDDED_TRADING_ENABLED',
  'PROTOCOL_FEES_ENABLED',
  'DINO_STAKING_ENABLED',
  'DINO_FEE_SHARING_ENABLED'
] as const;

export type CapabilityFlagName = (typeof capabilityFlagNames)[number];
export type EconomicCapabilityName = (typeof economicCapabilityNames)[number];

const disabledCapabilityShape = Object.fromEntries(
  [...capabilityFlagNames, ...economicCapabilityNames].map((name) => [
    name,
    z.literal(false)
  ])
) as Record<CapabilityFlagName | EconomicCapabilityName, z.ZodLiteral<false>>;

export const capabilityFlagsSchema = z.object(disabledCapabilityShape).strict();

const manifestMetadataShape = {
  manifestId: publicIdentifierSchema,
  schemaVersion: schemaVersionSchema,
  issuedAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  publisherId: publicIdentifierSchema,
  approvalReferenceIds: z.array(publicIdentifierSchema).min(1).max(50)
} as const;

export const assetManifestSchema = z
  .object({
    ...manifestMetadataShape,
    assetId: publicIdentifierSchema,
    name: z.string().min(1).max(120),
    symbol: z.string().min(1).max(24),
    network: targetNetworkSchema,
    contractAddress: evmAddressSchema,
    codeHash: sha256Schema,
    facts: z.array(materialFactSchema).min(1).max(500),
    documentVersionIds: z.array(publicIdentifierSchema).min(1).max(100)
  })
  .strict();

export const policyManifestSchema = z
  .object({
    ...manifestMetadataShape,
    policyId: publicIdentifierSchema,
    assetId: publicIdentifierSchema,
    rulesHash: sha256Schema,
    signerKeyIds: z.array(publicIdentifierSchema).min(1).max(20),
    policyEpoch: z.number().int().nonnegative(),
    effectiveAt: isoDateTimeSchema,
    enabled: z.literal(false)
  })
  .strict();

export const capabilityManifestSchema = z
  .object({
    ...manifestMetadataShape,
    capabilities: capabilityFlagsSchema
  })
  .strict();

export const signedManifestEnvelopeSchema = z
  .object({
    algorithm: manifestSignatureAlgorithmSchema,
    payloadHash: canonicalSha256Schema,
    signerKeyId: publicIdentifierSchema,
    signature: base64SignatureSchema,
    issuedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema
  })
  .strict();

export const publicManifestSchema = z.union([
  assetManifestSchema,
  policyManifestSchema,
  capabilityManifestSchema
]);

export const manifestWindowSchema = z
  .object({
    issuedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema
  })
  .strict();

export type ManifestWindow = z.infer<typeof manifestWindowSchema>;

export function validateManifestWindow(input: ManifestWindow, now: Date): void {
  const window = manifestWindowSchema.parse(input);
  const issuedAt = Date.parse(window.issuedAt);
  const expiresAt = Date.parse(window.expiresAt);
  const currentTime = now.getTime();

  if (!Number.isFinite(currentTime)) {
    throw new Error('Current time is invalid.');
  }
  if (expiresAt <= issuedAt) {
    throw new Error('Manifest expiration must follow issuance.');
  }
  if (issuedAt > currentTime) {
    throw new Error('Manifest issuance is in the future.');
  }
  if (expiresAt <= currentTime) {
    throw new Error('Manifest is expired.');
  }
}

export type AssetManifest = z.infer<typeof assetManifestSchema>;
export type PolicyManifest = z.infer<typeof policyManifestSchema>;
export type CapabilityManifest = z.infer<typeof capabilityManifestSchema>;
export type PublicManifest = z.infer<typeof publicManifestSchema>;
export type SignedManifestEnvelope = z.infer<
  typeof signedManifestEnvelopeSchema
>;
export type PublicDossierEvidence = z.infer<typeof publicDossierEvidenceSchema>;
export type PublicAssetDossierInput = z.infer<
  typeof publicAssetDossierInputSchema
>;
export type PublicAssetDossier = z.infer<typeof publicAssetDossierSchema>;
export type PublicAssetDossierCategory = z.infer<
  typeof publicAssetDossierCategorySchema
>;
