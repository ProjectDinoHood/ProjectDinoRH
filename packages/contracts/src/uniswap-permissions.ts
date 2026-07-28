import { z } from 'zod';

const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const httpsUrlSchema = z
  .string()
  .url()
  .refine((value) => new URL(value).protocol === 'https:');

export const uniswapPermissionRequestSchema = z
  .object({
    walletAddress: addressSchema,
    tokens: z.array(addressSchema).min(1).max(2),
    chainId: z.number().int().positive()
  })
  .strict()
  .superRefine((value, context) => {
    const tokens = value.tokens.map((token) => token.toLowerCase());
    if (new Set(tokens).size !== tokens.length) {
      context.addIssue({
        code: 'custom',
        path: ['tokens'],
        message: 'Permission token addresses must be unique.'
      });
    }
  });

const nonPermissionedTokenSchema = z
  .object({
    token: addressSchema,
    isPermissioned: z.literal(false)
  })
  .strict();

const allowlistedTokenSchema = z
  .object({
    token: addressSchema,
    isPermissioned: z.literal(true),
    isAllowlisted: z.literal(true),
    adapterTokenAddress: addressSchema,
    issuer: z.string().trim().min(1).max(120),
    kycUrl: httpsUrlSchema.optional()
  })
  .strict();

const blockedTokenSchema = z
  .object({
    token: addressSchema,
    isPermissioned: z.literal(true),
    isAllowlisted: z.literal(false),
    adapterTokenAddress: addressSchema,
    issuer: z.string().trim().min(1).max(120),
    kycUrl: httpsUrlSchema
  })
  .strict();

export const uniswapPermissionResultSchema = z.union([
  nonPermissionedTokenSchema,
  allowlistedTokenSchema,
  blockedTokenSchema
]);

export const uniswapPermissionResponseSchema = z
  .object({
    requestId: z.string().min(1).max(128),
    results: z.array(uniswapPermissionResultSchema).min(1).max(2)
  })
  .strict();

export function uniswapPermissionResponseForRequestSchema(
  request: UniswapPermissionRequest
) {
  return uniswapPermissionResponseSchema.superRefine((value, context) => {
    const requested = request.tokens.map((token) => token.toLowerCase());
    const returned = value.results.map((result) => result.token.toLowerCase());
    if (
      returned.length !== requested.length ||
      returned.some((token, index) => token !== requested[index])
    ) {
      context.addIssue({
        code: 'custom',
        path: ['results'],
        message: 'Permission results do not match the requested tokens.'
      });
    }
  });
}

export type UniswapPermissionRequest = z.infer<
  typeof uniswapPermissionRequestSchema
>;
export type UniswapPermissionResult = z.infer<
  typeof uniswapPermissionResultSchema
>;
export type UniswapPermissionResponse = z.infer<
  typeof uniswapPermissionResponseSchema
>;
