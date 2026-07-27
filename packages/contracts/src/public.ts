import { z } from 'zod';

export const sourceLabelSchema = z.enum([
  'observed_onchain',
  'declared_by_issuer',
  'attested_by_partner',
  'attested_by_recordkeeper',
  'derived_by_project_dino',
  'open_finding',
  'resolved_finding'
]);

export type SourceLabel = z.infer<typeof sourceLabelSchema>;

export const materialFactCategories = [
  'issuer',
  'contract',
  'role',
  'supply',
  'policy',
  'official_record',
  'other'
] as const;

export const materialFactCategorySchema = z.enum(materialFactCategories);

export const materialFactSchema = z
  .object({
    category: materialFactCategorySchema,
    label: z.string().min(1).max(120),
    value: z.string().min(1).max(500),
    source: sourceLabelSchema,
    observedAt: z.string().datetime().nullable(),
    reference: z.string().url().nullable()
  })
  .strict();

export const assetSummarySchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  symbol: z.string().min(1).max(24),
  chainId: z.number().int().positive(),
  contractAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  status: z.enum(['observed', 'stale', 'disputed', 'paused', 'unavailable']),
  facts: z.array(materialFactSchema).max(500)
});

export const assetsResponseSchema = z
  .object({
    data: z.array(assetSummarySchema).max(100),
    asOf: z.string().datetime(),
    qualified: z.boolean()
  })
  .superRefine((response, context) => {
    const assetIds = new Set<string>();
    const networkIdentities = new Set<string>();
    response.data.forEach((asset, index) => {
      if (assetIds.has(asset.id)) {
        context.addIssue({
          code: 'custom',
          path: ['data', index, 'id'],
          message: 'A public catalog requires unique asset IDs.'
        });
      }
      assetIds.add(asset.id);
      const networkIdentity = `${String(asset.chainId)}:${asset.contractAddress.toLowerCase()}`;
      if (networkIdentities.has(networkIdentity)) {
        context.addIssue({
          code: 'custom',
          path: ['data', index, 'contractAddress'],
          message: 'A public catalog requires unique network identities.'
        });
      }
      networkIdentities.add(networkIdentity);
    });
    if (!response.qualified) {
      return;
    }
    if (response.data.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['data'],
        message: 'A qualified catalog cannot be empty.'
      });
    }
    response.data.forEach((asset, index) => {
      if (asset.status !== 'observed') {
        context.addIssue({
          code: 'custom',
          path: ['data', index, 'status'],
          message: 'A qualified catalog requires observed assets.'
        });
      }
    });
  });

export const networkStatusSchema = z.object({
  networkName: z.string().min(1).nullable(),
  chainId: z.number().int().positive().nullable(),
  status: z.enum(['healthy', 'degraded', 'unavailable']),
  latestObservedBlock: z.number().int().nonnegative().nullable(),
  providerAgreement: z.enum(['agreed', 'disputed', 'unknown']),
  accessEnabled: z.literal(false),
  checkedAt: z.string().datetime()
});

export const walletAddressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);

export const holdingSchema = z
  .object({
    assetId: z.string().min(1).max(80),
    symbol: z.string().min(1).max(24),
    balance: z.string().regex(/^\d+$/),
    decimals: z.number().int().min(0).max(255),
    blockNumber: z.string().regex(/^\d+$/),
    finality: z.literal('final'),
    source: z.literal('observed_onchain')
  })
  .strict();

export const walletHoldingsResponseSchema = z
  .object({
    address: walletAddressSchema,
    networkName: z.string().min(1),
    chainId: z.number().int().positive(),
    blockNumber: z.string().regex(/^\d+$/),
    blockHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    holdings: z.array(holdingSchema).max(100),
    providerAgreement: z.literal('agreed'),
    qualified: z.literal(true),
    observedAt: z.string().datetime()
  })
  .strict()
  .superRefine((response, context) => {
    const assetIds = new Set<string>();
    response.holdings.forEach((holding, index) => {
      if (holding.blockNumber !== response.blockNumber) {
        context.addIssue({
          code: 'custom',
          path: ['holdings', index, 'blockNumber'],
          message: 'Holding block does not match the qualified response block.'
        });
      }
      if (assetIds.has(holding.assetId)) {
        context.addIssue({
          code: 'custom',
          path: ['holdings', index, 'assetId'],
          message: 'Holdings response contains a duplicate asset.'
        });
      }
      assetIds.add(holding.assetId);
    });
  });

export const publicDocumentSchema = z
  .object({
    id: z.string().min(1).max(100),
    assetId: z.string().min(1).max(80),
    title: z.string().min(1).max(200),
    version: z.string().min(1).max(40),
    url: z.string().url(),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
    publishedAt: z.string().datetime(),
    source: z.enum(['declared_by_issuer', 'attested_by_partner']),
    publisher: z.string().min(1).max(160),
    rightsEvidenceId: z.string().min(1).max(160)
  })
  .strict();

export const documentsResponseSchema = z
  .object({
    data: z.array(publicDocumentSchema).max(100),
    asOf: z.string().datetime()
  })
  .strict()
  .superRefine((response, context) => {
    const documentIds = new Set<string>();
    response.data.forEach((document, index) => {
      if (documentIds.has(document.id)) {
        context.addIssue({
          code: 'custom',
          path: ['data', index, 'id'],
          message: 'A public document response requires unique IDs.'
        });
      }
      documentIds.add(document.id);
    });
  });

export type MaterialFact = z.infer<typeof materialFactSchema>;
export type MaterialFactCategory = z.infer<typeof materialFactCategorySchema>;
export type AssetSummary = z.infer<typeof assetSummarySchema>;
export type AssetsResponse = z.infer<typeof assetsResponseSchema>;
export type NetworkStatus = z.infer<typeof networkStatusSchema>;
export type WalletHoldingsResponse = z.infer<
  typeof walletHoldingsResponseSchema
>;
export type PublicDocument = z.infer<typeof publicDocumentSchema>;
