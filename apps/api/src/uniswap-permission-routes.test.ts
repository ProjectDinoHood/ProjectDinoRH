import {
  uniswapPermissionResponseForRequestSchema,
  uniswapPermissionRequestSchema
} from '@project-dino/contracts/uniswap-permissions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import type { UniswapPermissionPort } from './uniswap-permission-routes.js';

const apps: ReturnType<typeof buildApp>[] = [];
const walletAddress = `0x${'1'.repeat(40)}` as const;
const token = `0x${'2'.repeat(40)}` as const;

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

describe('Uniswap permission routes', () => {
  it('checks wallet permission through the configured Uniswap service', async () => {
    const check = vi.fn<UniswapPermissionPort['check']>(() =>
      Promise.resolve({
        requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
        results: [
          {
            token,
            isPermissioned: true as const,
            isAllowlisted: false,
            adapterTokenAddress: `0x${'3'.repeat(40)}` as const,
            kycUrl: 'https://issuer.example/verify',
            issuer: 'Example Issuer'
          }
        ]
      })
    );
    const app = buildApp({ uniswapPermissions: { check } });
    apps.push(app);
    const request = uniswapPermissionRequestSchema.parse({
      walletAddress,
      tokens: [token],
      chainId: 1
    });

    const response = await app.inject({
      method: 'POST',
      url: '/uniswap/permissions',
      payload: request
    });

    expect(response.statusCode).toBe(200);
    expect(
      uniswapPermissionResponseForRequestSchema(request).parse(response.json())
    ).toMatchObject({
      results: [{ isPermissioned: true, isAllowlisted: false }]
    });
    expect(check).toHaveBeenCalledWith(request);
  });

  it('recognizes configured Robinhood Chain v3 markets without an API key', async () => {
    const app = buildApp();
    apps.push(app);
    const request = uniswapPermissionRequestSchema.parse({
      walletAddress,
      tokens: [token],
      chainId: 4663
    });

    const response = await app.inject({
      method: 'POST',
      url: '/uniswap/permissions',
      payload: request
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      results: [{ token, isPermissioned: false }]
    });
  });

  it('fails closed for unsupported permission checks and malformed input', async () => {
    const app = buildApp();
    apps.push(app);

    const missing = await app.inject({
      method: 'POST',
      url: '/uniswap/permissions',
      payload: { walletAddress, tokens: [token], chainId: 1 }
    });
    const malformed = await app.inject({
      method: 'POST',
      url: '/uniswap/permissions',
      payload: { walletAddress: 'not-a-wallet', tokens: [token], chainId: 1 }
    });

    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toEqual({
      error: 'uniswap_permissions_not_configured'
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: 'invalid_request' });
  });
});
