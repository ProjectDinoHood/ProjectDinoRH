import { describe, expect, it, vi } from 'vitest';
import { createUniswapPermissions } from './uniswap-permissions.js';

const request = {
  walletAddress: `0x${'1'.repeat(40)}` as const,
  tokens: [`0x${'2'.repeat(40)}` as const],
  chainId: 1
};

describe('Uniswap permissions client', () => {
  it('uses the server-only API key and validates the upstream response', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
            results: [
              {
                token: request.tokens[0],
                isPermissioned: true,
                isAllowlisted: true,
                adapterTokenAddress: `0x${'3'.repeat(40)}`,
                issuer: 'Example Issuer'
              }
            ]
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' }
          }
        )
      )
    );
    const permissions = createUniswapPermissions(
      { UNISWAP_API_KEY: 'server-secret' },
      fetchMock
    );

    await expect(permissions?.check(request)).resolves.toMatchObject({
      results: [{ isPermissioned: true, isAllowlisted: true }]
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe(
      'https://trade-api.gateway.uniswap.org/v1/permissions'
    );
    expect(call?.[1]?.method).toBe('POST');
    expect(call?.[1]?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      'x-api-key': 'server-secret'
    });
    expect(call?.[1]?.body).toBe(JSON.stringify(request));
    expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('stays disabled without a key and rejects malformed upstream data', async () => {
    expect(createUniswapPermissions({})).toBeUndefined();
    const permissions = createUniswapPermissions(
      { UNISWAP_API_KEY: 'server-secret' },
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: 'request',
              results: [
                {
                  token: `0x${'4'.repeat(40)}`,
                  isPermissioned: false
                }
              ]
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' }
            }
          )
        )
    );

    await expect(permissions?.check(request)).rejects.toThrow(
      'Uniswap permission response is invalid.'
    );
  });
});
