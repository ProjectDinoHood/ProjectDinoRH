import { operationsActorReferenceSchema } from '@project-dino/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RateLimitPort } from './api-security.js';

export const distributedRateLimitScopeSchema = z.enum([
  'public_catalog_read',
  'public_passport_read',
  'public_alert_read',
  'public_network_read',
  'public_wallet_read',
  'public_receipt_read',
  'operations_acknowledgement'
]);

export type DistributedRateLimitScope = z.infer<
  typeof distributedRateLimitScopeSchema
>;

export type PublicReadRateLimitScope = Exclude<
  DistributedRateLimitScope,
  'operations_acknowledgement'
>;

export interface DistributedRateLimitBackendPort {
  attempt(
    input: Readonly<{
      scope: DistributedRateLimitScope;
      bucketRef: string;
      maxAttempts: number;
      windowSeconds: number;
    }>,
    signal: AbortSignal
  ): Promise<unknown>;
}

export type PublicReadRateLimitDecision =
  | Readonly<{ status: 'allowed' }>
  | Readonly<{ status: 'rate_limited'; retryAfterSeconds: number }>
  | Readonly<{ status: 'unavailable' }>;

export interface PublicReadRateLimiter {
  attempt(
    request: FastifyRequest,
    scope: PublicReadRateLimitScope
  ): Promise<PublicReadRateLimitDecision>;
}

export interface ProductionDistributedRateLimitBoundary {
  publicReads: PublicReadRateLimiter;
  operations: RateLimitPort;
  productionReady: false;
}

const publicBucketReferenceSchema = z.string().regex(/^bucket:[0-9a-f]{32}$/);

const publicReadRateLimitScopeSchema = z.enum([
  'public_catalog_read',
  'public_passport_read',
  'public_alert_read',
  'public_network_read',
  'public_wallet_read',
  'public_receipt_read'
]);

const backendDecisionSchema = z.discriminatedUnion('allowed', [
  z.object({ allowed: z.literal(true) }).strict(),
  z
    .object({
      allowed: z.literal(false),
      retryAfterSeconds: z.number().int().min(1)
    })
    .strict()
]);

const rateLimitPolicySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(1_000),
    windowSeconds: z.number().int().min(1).max(3_600)
  })
  .strict();

export const productionDistributedRateLimitConfigSchema = z
  .object({
    enabled: z.literal(true),
    bucketHeader: z.literal('x-project-dino-client-bucket'),
    trustedProxyAddresses: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .min(1)
      .max(32),
    backendTimeoutMs: z.number().int().min(50).max(5_000),
    policies: z
      .object({
        public_catalog_read: rateLimitPolicySchema,
        public_passport_read: rateLimitPolicySchema,
        public_alert_read: rateLimitPolicySchema,
        public_network_read: rateLimitPolicySchema,
        public_wallet_read: rateLimitPolicySchema,
        public_receipt_read: rateLimitPolicySchema,
        operations_acknowledgement: rateLimitPolicySchema
      })
      .strict()
  })
  .strict();

const unavailableDecision = Object.freeze({
  status: 'unavailable' as const
});

const allowedDecision = Object.freeze({
  status: 'allowed' as const
});

const operationsScopeSchema = z.literal('operations_acknowledgement');

const distributedUnavailableMessage = 'Distributed rate limiter unavailable.';

export function createProductionDistributedRateLimitBoundary(
  input: Readonly<{
    config: unknown;
    backend: DistributedRateLimitBackendPort;
  }>
): ProductionDistributedRateLimitBoundary {
  try {
    const config = productionDistributedRateLimitConfigSchema.parse(
      input.config
    );
    if (typeof input.backend?.attempt !== 'function') {
      throw new Error('Invalid distributed rate-limit backend.');
    }
    const trustedProxyAddresses = new Set(
      config.trustedProxyAddresses.map(normalizePeerAddress)
    );
    if (trustedProxyAddresses.size !== config.trustedProxyAddresses.length) {
      throw new Error('Duplicate trusted proxy address.');
    }

    return Object.freeze({
      publicReads: Object.freeze({
        async attempt(
          request: FastifyRequest,
          scope: PublicReadRateLimitScope
        ) {
          const peerAddress = request.raw?.socket?.remoteAddress;
          if (
            !peerAddress ||
            !trustedProxyAddresses.has(normalizePeerAddress(peerAddress))
          ) {
            return unavailableDecision;
          }
          const selectedScope = publicReadRateLimitScopeSchema.safeParse(scope);
          if (!selectedScope.success) {
            return unavailableDecision;
          }
          const bucketValues = request.raw.headersDistinct[config.bucketHeader];
          if (bucketValues?.length !== 1) {
            return unavailableDecision;
          }
          const bucketReference = publicBucketReferenceSchema.safeParse(
            bucketValues[0]
          );
          if (!bucketReference.success) {
            return unavailableDecision;
          }
          const policy = config.policies[selectedScope.data];
          try {
            const backendDecision = await attemptBackend(
              input.backend,
              {
                scope: selectedScope.data,
                bucketRef: bucketReference.data,
                maxAttempts: policy.maxAttempts,
                windowSeconds: policy.windowSeconds
              },
              config.backendTimeoutMs
            );
            if (backendDecision.allowed) {
              return allowedDecision;
            }
            return Object.freeze({
              status: 'rate_limited' as const,
              retryAfterSeconds: backendDecision.retryAfterSeconds
            });
          } catch {
            return unavailableDecision;
          }
        }
      }),
      operations: Object.freeze({
        async attempt(scope: string, subject: string) {
          try {
            const selectedScope = operationsScopeSchema.parse(scope);
            const actorRef = operationsActorReferenceSchema.parse(subject);
            const policy = config.policies[selectedScope];
            const decision = await attemptBackend(
              input.backend,
              {
                scope: selectedScope,
                bucketRef: actorRef,
                maxAttempts: policy.maxAttempts,
                windowSeconds: policy.windowSeconds
              },
              config.backendTimeoutMs
            );
            return decision.allowed
              ? Object.freeze({ allowed: true as const })
              : Object.freeze({
                  allowed: false as const,
                  retryAfterSeconds: decision.retryAfterSeconds
                });
          } catch {
            throw new Error(distributedUnavailableMessage);
          }
        }
      }),
      productionReady: false as const
    });
  } catch {
    throw new Error(
      'Production distributed rate-limit configuration is invalid.'
    );
  }
}

async function attemptBackend(
  backend: DistributedRateLimitBackendPort,
  request: Readonly<{
    scope: DistributedRateLimitScope;
    bucketRef: string;
    maxAttempts: number;
    windowSeconds: number;
  }>,
  timeoutMs: number
): Promise<z.infer<typeof backendDecisionSchema>> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error(distributedUnavailableMessage));
      }, timeoutMs);
    });
    const backendPromise = backend.attempt(request, controller.signal);
    if (!(backendPromise instanceof Promise)) {
      throw new Error(distributedUnavailableMessage);
    }
    const result = backendDecisionSchema.parse(
      await Promise.race([backendPromise, timeoutPromise])
    );
    if (!result.allowed && result.retryAfterSeconds > request.windowSeconds) {
      throw new Error(distributedUnavailableMessage);
    }
    return result;
  } catch {
    throw new Error(distributedUnavailableMessage);
  } finally {
    clearTimeout(timeout);
  }
}

function normalizePeerAddress(address: string): string {
  const groups = expandIpv6(address);
  if (!groups) {
    return address;
  }
  if (
    !groups.slice(0, 5).every((group) => group === 0) ||
    groups[5] !== 0xffff
  ) {
    return groups.map((group) => group.toString(16).padStart(4, '0')).join(':');
  }
  return [
    (groups[6] ?? 0) >> 8,
    (groups[6] ?? 0) & 0xff,
    (groups[7] ?? 0) >> 8,
    (groups[7] ?? 0) & 0xff
  ].join('.');
}

function expandIpv6(address: string): number[] | null {
  const lower = address.toLowerCase();
  const dottedIndex = lower.lastIndexOf(':');
  const dotted = lower.slice(dottedIndex + 1);
  const normalized = dotted.includes('.')
    ? lower.slice(0, dottedIndex + 1) + ipv4ToHextets(dotted)
    : lower;
  const parts = normalized.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts[1] ? parts[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (parts.length === 1 && missing !== 0)) return null;
  const zeroes = Array.from({ length: missing }, () => '0');
  const hextets = [...left, ...zeroes, ...right];
  if (!hextets.every((part) => /^[0-9a-f]{1,4}$/.test(part))) return null;
  const values = hextets.map((part) => Number.parseInt(part, 16));
  return values.length === 8 && values.every((value) => value <= 0xffff)
    ? values
    : null;
}

function ipv4ToHextets(address: string): string {
  const parts = address.split('.');
  if (
    parts.length !== 4 ||
    !parts.every((part) => /^(?:0|[1-9][0-9]{0,2})$/.test(part))
  ) {
    return address;
  }
  const octets = parts.map((part) => Number(part));
  const first = octets[0] ?? Number.NaN;
  const second = octets[1] ?? Number.NaN;
  const third = octets[2] ?? Number.NaN;
  const fourth = octets[3] ?? Number.NaN;
  if (
    [first, second, third, fourth].some(
      (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255
    )
  ) {
    return address;
  }
  return `${((first << 8) | second).toString(16)}:${(
    (third << 8) |
    fourth
  ).toString(16)}`;
}
