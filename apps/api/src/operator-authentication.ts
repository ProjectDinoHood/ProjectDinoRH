import {
  operationsActorReferenceSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import { z } from 'zod';
import type { AuthenticatedOperator, OperatorAuthenticator } from './ports.js';

export const trustedOperatorAuthenticationConfigSchema = z
  .object({
    identityHeader: z.literal('x-project-dino-client-identity'),
    trustedProxyAddresses: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .min(1)
      .max(32)
  })
  .strict();

export type TrustedOperatorAuthenticationConfig = z.infer<
  typeof trustedOperatorAuthenticationConfigSchema
>;

export const productionOperatorAuthenticationConfigSchema = z
  .object({
    enabled: z.literal(true),
    identityHeader: z.literal('x-project-dino-client-identity'),
    trustedProxyAddresses: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .min(1)
      .max(32),
    backendTimeoutMs: z.number().int().min(50).max(5_000)
  })
  .strict();

export interface ProductionOperatorDirectoryPort {
  findByClientIdentity(
    clientIdentity: string,
    signal: AbortSignal
  ): Promise<Readonly<{ actorRef: string; expiresAt: string }> | null>;
}

export interface ProductionOperatorAuthenticationBoundary {
  authenticator: OperatorAuthenticator;
  productionReady: false;
}

const productionOperatorRecordSchema = z
  .object({
    actorRef: operationsActorReferenceSchema,
    expiresAt: z.string().datetime({ offset: true })
  })
  .strict();

export interface TrustedOperatorDirectoryPort {
  findByClientIdentity(
    clientIdentity: string
  ): Promise<AuthenticatedOperator | null>;
}

export function createProductionOperatorAuthenticationBoundary(
  input: Readonly<{
    config: unknown;
    directory: ProductionOperatorDirectoryPort;
    clock: () => Date;
  }>
): ProductionOperatorAuthenticationBoundary {
  try {
    const config = productionOperatorAuthenticationConfigSchema.parse(
      input.config
    );
    if (
      typeof input.directory?.findByClientIdentity !== 'function' ||
      typeof input.clock !== 'function'
    ) {
      throw new Error('Invalid production dependency.');
    }
    const trustedProxyAddresses = new Set(
      config.trustedProxyAddresses.map(normalizePeerAddress)
    );
    if (trustedProxyAddresses.size !== config.trustedProxyAddresses.length) {
      throw new Error('Duplicate trusted proxy address.');
    }

    return Object.freeze({
      authenticator: Object.freeze({
        async authenticate(
          request: Parameters<OperatorAuthenticator['authenticate']>[0]
        ) {
          const peerAddress = request.raw.socket.remoteAddress;
          if (
            !peerAddress ||
            !trustedProxyAddresses.has(normalizePeerAddress(peerAddress))
          ) {
            return null;
          }
          const identityHeaders =
            request.raw.headersDistinct[config.identityHeader];
          if (identityHeaders?.length !== 1) return null;
          const header = identityHeaders[0];
          if (typeof header !== 'string') return null;
          const clientIdentity = publicIdentifierSchema.safeParse(header);
          if (!clientIdentity.success) return null;

          try {
            const controller = new AbortController();
            let timeout: ReturnType<typeof setTimeout> | undefined;
            const deadline = new Promise<never>((_resolve, reject) => {
              timeout = setTimeout(() => {
                controller.abort();
                reject(new Error('Authentication backend timeout.'));
              }, config.backendTimeoutMs);
            });
            let operator: Awaited<
              ReturnType<
                ProductionOperatorDirectoryPort['findByClientIdentity']
              >
            >;
            try {
              operator = await Promise.race([
                input.directory.findByClientIdentity(
                  clientIdentity.data,
                  controller.signal
                ),
                deadline
              ]);
            } finally {
              clearTimeout(timeout);
            }
            if (!operator) return null;
            const parsedOperator =
              productionOperatorRecordSchema.parse(operator);
            const now = input.clock();
            if (!Number.isFinite(now.getTime())) {
              throw new Error('Invalid authentication clock.');
            }
            if (Date.parse(parsedOperator.expiresAt) <= now.getTime()) {
              return null;
            }
            return Object.freeze({
              actorRef: parsedOperator.actorRef
            });
          } catch {
            throw new Error('Operator authentication failed.');
          }
        }
      }),
      productionReady: false as const
    });
  } catch {
    throw new Error(
      'Production operator authentication configuration is invalid.'
    );
  }
}

export function createTrustedProxyOperatorAuthenticator(
  input: Readonly<{
    config: TrustedOperatorAuthenticationConfig;
    directory: TrustedOperatorDirectoryPort;
  }>
): OperatorAuthenticator {
  const trustedProxyAddresses = new Set(
    input.config.trustedProxyAddresses.map(normalizePeerAddress)
  );
  if (
    trustedProxyAddresses.size !== input.config.trustedProxyAddresses.length
  ) {
    throw new Error('Trusted proxy addresses must be unique.');
  }

  return {
    async authenticate(request) {
      const peerAddress = request.raw.socket.remoteAddress;
      if (
        !peerAddress ||
        !trustedProxyAddresses.has(normalizePeerAddress(peerAddress))
      ) {
        return null;
      }
      const header = request.headers[input.config.identityHeader];
      if (typeof header !== 'string') return null;
      const clientIdentity = publicIdentifierSchema.safeParse(header);
      if (!clientIdentity.success) return null;

      try {
        const operator = await input.directory.findByClientIdentity(
          clientIdentity.data
        );
        if (!operator) return null;
        return Object.freeze({
          actorRef: operationsActorReferenceSchema.parse(operator.actorRef)
        });
      } catch {
        throw new Error('Operator authentication failed.');
      }
    }
  };
}

function normalizePeerAddress(address: string): string {
  const groups = expandIpv6(address);
  if (
    !groups ||
    !groups.slice(0, 5).every((group) => group === 0) ||
    groups[5] !== 0xffff
  ) {
    return address;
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
