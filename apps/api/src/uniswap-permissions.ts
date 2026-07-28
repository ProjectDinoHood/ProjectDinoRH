import {
  uniswapPermissionResponseForRequestSchema,
  type UniswapPermissionRequest
} from '@project-dino/contracts/uniswap-permissions';
import type { UniswapPermissionPort } from './uniswap-permission-routes.js';

const endpoint = 'https://trade-api.gateway.uniswap.org/v1/permissions';

export function createUniswapPermissions(
  environment: NodeJS.ProcessEnv,
  fetchImplementation: typeof fetch = globalThis.fetch
): UniswapPermissionPort | undefined {
  const apiKey = environment.UNISWAP_API_KEY?.trim();
  if (!apiKey) return undefined;

  return {
    async check(request: UniswapPermissionRequest) {
      const response = await fetchImplementation(endpoint, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-api-key': apiKey
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(5_000)
      });
      if (!response.ok) {
        throw new Error('Uniswap permission service is unavailable.');
      }
      const contentType = response.headers.get('content-type');
      if (
        contentType?.split(';', 1)[0]?.trim().toLowerCase() !==
        'application/json'
      ) {
        throw new Error('Uniswap permission response is invalid.');
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error('Uniswap permission response is invalid.');
      }
      const parsed =
        uniswapPermissionResponseForRequestSchema(request).safeParse(body);
      if (!parsed.success) {
        throw new Error('Uniswap permission response is invalid.');
      }
      return parsed.data;
    }
  };
}
