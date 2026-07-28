import { z } from 'zod';

const httpsUrlSchema = z
  .string()
  .url()
  .refine((value) => new URL(value).protocol === 'https:');

export const intelligenceMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(4_000)
  })
  .strict();

export const intelligenceRequestSchema = z
  .object({
    assetId: z.string().regex(/^0x[a-f0-9]{64}$/),
    locale: z.enum(['en', 'zh-CN']).default('en'),
    messages: z
      .array(intelligenceMessageSchema)
      .min(1)
      .max(10)
      .refine((messages) => messages.at(-1)?.role === 'user', {
        message: 'The final message must come from the user.'
      })
  })
  .strict();

export const intelligenceCitationSchema = z
  .object({
    title: z.string().trim().min(1).max(240),
    url: httpsUrlSchema
  })
  .strict();

export const intelligenceAssetSchema = z
  .object({
    assetId: z.string().regex(/^0x[a-f0-9]{64}$/),
    chainId: z.literal(4663),
    contractAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
    name: z.string().min(1).max(120),
    symbol: z.string().min(1).max(24),
    status: z.enum(['active', 'inactive', 'unspecified']),
    source: z.literal('robinhood_official_feed'),
    asOf: z.iso.datetime()
  })
  .strict();

export const intelligenceResponseSchema = z
  .object({
    answer: z.string().trim().min(1).max(16_000),
    citations: z.array(intelligenceCitationSchema).min(1).max(20),
    asset: intelligenceAssetSchema,
    generatedAt: z.iso.datetime(),
    disclaimer: z.enum([
      'Research support only. Not financial advice.',
      '仅供研究参考，不构成投资建议。'
    ])
  })
  .strict();

export type IntelligenceMessage = z.infer<typeof intelligenceMessageSchema>;
export type IntelligenceRequest = z.infer<typeof intelligenceRequestSchema>;
export type IntelligenceCitation = z.infer<typeof intelligenceCitationSchema>;
export type IntelligenceAsset = z.infer<typeof intelligenceAssetSchema>;
export type IntelligenceResponse = z.infer<typeof intelligenceResponseSchema>;
