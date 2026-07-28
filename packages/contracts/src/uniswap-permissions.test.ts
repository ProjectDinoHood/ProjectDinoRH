import { describe, expect, it } from 'vitest';
import {
  uniswapPermissionRequestSchema,
  uniswapPermissionResponseForRequestSchema
} from './uniswap-permissions.js';

const walletAddress = `0x${'1'.repeat(40)}` as const;
const token = `0x${'2'.repeat(40)}` as const;

describe('Uniswap permission contracts', () => {
  it('accepts one or two tokens and binds every result to the request', () => {
    const request = uniswapPermissionRequestSchema.parse({
      walletAddress,
      tokens: [token],
      chainId: 1
    });

    expect(
      uniswapPermissionResponseForRequestSchema(request).parse({
        requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
        results: [
          {
            token,
            isPermissioned: true,
            isAllowlisted: false,
            adapterTokenAddress: `0x${'3'.repeat(40)}`,
            kycUrl: 'https://issuer.example/verify',
            issuer: 'Example Issuer'
          }
        ]
      })
    ).toMatchObject({
      results: [{ isPermissioned: true, isAllowlisted: false }]
    });
  });

  it('rejects unbound, insecure, and oversized permission results', () => {
    const request = uniswapPermissionRequestSchema.parse({
      walletAddress,
      tokens: [token],
      chainId: 1
    });
    const schema = uniswapPermissionResponseForRequestSchema(request);

    expect(() =>
      schema.parse({
        requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
        results: [
          {
            token: `0x${'4'.repeat(40)}`,
            isPermissioned: false
          }
        ]
      })
    ).toThrow();
    expect(() =>
      schema.parse({
        requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
        results: [
          {
            token,
            isPermissioned: true,
            isAllowlisted: false,
            adapterTokenAddress: `0x${'3'.repeat(40)}`,
            kycUrl: 'http://issuer.example/verify',
            issuer: 'Example Issuer'
          }
        ]
      })
    ).toThrow();
    expect(() =>
      uniswapPermissionRequestSchema.parse({
        walletAddress,
        tokens: [token, token, token],
        chainId: 1
      })
    ).toThrow();
  });
});
