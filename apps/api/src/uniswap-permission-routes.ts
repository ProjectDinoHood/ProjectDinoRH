import {
  uniswapPermissionRequestSchema,
  uniswapPermissionResponseForRequestSchema,
  type UniswapPermissionRequest,
  type UniswapPermissionResponse
} from '@project-dino/contracts/uniswap-permissions';
import type { FastifyInstance } from 'fastify';
import type { RateLimitPort } from './api-security.js';

const robinhoodChainId = 4663;

export interface UniswapPermissionPort {
  check(request: UniswapPermissionRequest): Promise<UniswapPermissionResponse>;
}

export function registerUniswapPermissionRoutes(
  app: FastifyInstance,
  options: Readonly<{
    limiter: RateLimitPort;
    permissions?: UniswapPermissionPort;
  }>
): void {
  app.post('/uniswap/permissions', async (request, reply) => {
    const parsed = uniswapPermissionRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }

    const attempt = await options.limiter.attempt(
      'uniswap_permissions',
      request.ip
    );
    if (!attempt.allowed) {
      reply.header('retry-after', String(attempt.retryAfterSeconds));
      return reply.code(429).send({ error: 'rate_limited' });
    }

    if (parsed.data.chainId === robinhoodChainId) {
      return uniswapPermissionResponseForRequestSchema(parsed.data).parse({
        requestId: crypto.randomUUID(),
        results: parsed.data.tokens.map((token) => ({
          token,
          isPermissioned: false as const
        }))
      });
    }

    if (!options.permissions) {
      return reply
        .code(503)
        .send({ error: 'uniswap_permissions_not_configured' });
    }

    try {
      return uniswapPermissionResponseForRequestSchema(parsed.data).parse(
        await options.permissions.check(parsed.data)
      );
    } catch {
      return reply.code(503).send({ error: 'uniswap_permissions_unavailable' });
    }
  });
}
