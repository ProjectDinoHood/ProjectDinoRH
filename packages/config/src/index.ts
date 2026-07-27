import { createPublicKey } from 'node:crypto';
import {
  capabilityFlagNames,
  isoDateTimeSchema,
  operationsSecurityPolicySchema,
  publicIdentifierSchema,
  type CapabilityFlagName
} from '@project-dino/contracts';
import { z } from 'zod';

const falseOnly = z
  .enum(['false'])
  .default('false')
  .transform(() => false as const);

const databaseUrlSchema = z
  .string()
  .url()
  .refine(
    (value) =>
      value.startsWith('postgres://') || value.startsWith('postgresql://'),
    'DATABASE_URL must use PostgreSQL'
  );

function canonicalRpcOrigin(value: string): string {
  const url = new URL(value);
  if (url.hostname.endsWith('.')) {
    url.hostname = url.hostname.slice(0, -1);
  }
  return url.origin;
}

const rpcOriginSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  })
  .transform(canonicalRpcOrigin);

function isEd25519PublicKey(value: string): boolean {
  try {
    return createPublicKey(value).asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

function publicKeyFingerprint(value: string): string {
  return createPublicKey(value)
    .export({ format: 'der', type: 'spki' })
    .toString('base64');
}

const publicKeyPemSchema = z
  .string()
  .min(80)
  .max(4096)
  .regex(
    /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----\n?$/
  )
  .refine(isEd25519PublicKey);

const productionReadEnvironmentSchema = z
  .object({
    DATABASE_URL: databaseUrlSchema,
    OBSERVATION_FINALITY_CONFIRMATIONS: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000),
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKeyPemSchema,
    OBSERVATION_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(300_000),
    OBSERVATION_PRIMARY_RPC_OPERATOR: publicIdentifierSchema,
    OBSERVATION_PRIMARY_RPC_ORIGIN: rpcOriginSchema,
    OBSERVATION_RPC_TIMEOUT_MS: z.coerce.number().int().min(250).max(30_000),
    OBSERVATION_SECONDARY_RPC_OPERATOR: publicIdentifierSchema,
    OBSERVATION_SECONDARY_RPC_ORIGIN: rpcOriginSchema
  })
  .superRefine((value, context) => {
    if (
      value.OBSERVATION_PRIMARY_RPC_ORIGIN ===
      value.OBSERVATION_SECONDARY_RPC_ORIGIN
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Observation RPC origins must be independent.'
      });
    }
    if (
      value.OBSERVATION_PRIMARY_RPC_OPERATOR.toLowerCase() ===
      value.OBSERVATION_SECONDARY_RPC_OPERATOR.toLowerCase()
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Observation RPC operators must be independent.'
      });
    }
  });

const productionReadEnvironmentNames = new Set([
  'OBSERVATION_FINALITY_CONFIRMATIONS',
  'OBSERVATION_MANIFEST_PUBLIC_KEY_PEM',
  'OBSERVATION_POLL_INTERVAL_MS',
  'OBSERVATION_PRIMARY_RPC_OPERATOR',
  'OBSERVATION_PRIMARY_RPC_ORIGIN',
  'OBSERVATION_RPC_TIMEOUT_MS',
  'OBSERVATION_SECONDARY_RPC_OPERATOR',
  'OBSERVATION_SECONDARY_RPC_ORIGIN'
]);

const gateAReleaseEnvironmentNames = new Set([
  'GATE_A_RELEASE_ASSET_ID',
  'GATE_A_RELEASE_EVIDENCE_IDS',
  'GATE_A_RELEASE_KEY_REVOKED_AT',
  'GATE_A_RELEASE_KEY_VALID_FROM',
  'GATE_A_RELEASE_KEY_VALID_UNTIL',
  'GATE_A_RELEASE_MANIFEST_PATH',
  'GATE_A_RELEASE_PUBLIC_KEY_PEM',
  'GATE_A_RELEASE_REVOKED_IDS',
  'GATE_A_RELEASE_SIGNER_KEY_ID'
]);

const identifierListSchema = z
  .string()
  .max(16_384)
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Identifier list is invalid.'
      });
      return z.NEVER;
    }
  })
  .pipe(z.array(publicIdentifierSchema).max(100))
  .refine(
    (values) =>
      new Set(values).size === values.length &&
      values.every((value, index) => index === 0 || value > values[index - 1]!),
    'Identifier list must be unique and sorted.'
  );

const absolutePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => value.startsWith('/') && !value.includes('\0'));

const gateAReleaseEnvironmentSchema = z
  .object({
    GATE_A_RELEASE_ASSET_ID: publicIdentifierSchema,
    GATE_A_RELEASE_EVIDENCE_IDS: identifierListSchema.refine(
      (values) => values.length > 0
    ),
    GATE_A_RELEASE_KEY_REVOKED_AT: isoDateTimeSchema.optional(),
    GATE_A_RELEASE_KEY_VALID_FROM: isoDateTimeSchema,
    GATE_A_RELEASE_KEY_VALID_UNTIL: isoDateTimeSchema,
    GATE_A_RELEASE_MANIFEST_PATH: absolutePathSchema,
    GATE_A_RELEASE_PUBLIC_KEY_PEM: publicKeyPemSchema,
    GATE_A_RELEASE_REVOKED_IDS: identifierListSchema.default([]),
    GATE_A_RELEASE_SIGNER_KEY_ID: publicIdentifierSchema,
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKeyPemSchema
  })
  .superRefine((value, context) => {
    if (
      Date.parse(value.GATE_A_RELEASE_KEY_VALID_UNTIL) <=
      Date.parse(value.GATE_A_RELEASE_KEY_VALID_FROM)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Gate A release key window is invalid.'
      });
    }
    if (
      publicKeyFingerprint(value.GATE_A_RELEASE_PUBLIC_KEY_PEM) ===
      publicKeyFingerprint(value.OBSERVATION_MANIFEST_PUBLIC_KEY_PEM)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Gate A release and observation keys must be distinct.'
      });
    }
  });

export interface GateAReleaseConfig {
  readonly assetId: string;
  readonly evidenceIds: readonly string[];
  readonly manifestPath: string;
  readonly revokedReleaseIds: readonly string[];
  readonly trustedKeys: readonly [
    Readonly<{
      algorithm: 'Ed25519';
      keyId: string;
      publicKeyPem: string;
      revokedAt?: string;
      validFrom: string;
      validUntil: string;
    }>
  ];
}

const environmentCapabilityShape = Object.fromEntries(
  capabilityFlagNames.map((name) => [name, falseOnly])
) as Record<CapabilityFlagName, typeof falseOnly>;

export const releaseFlagsSchema = z.object({
  ...environmentCapabilityShape,
  MOCK_PARTNER_ENABLED: falseOnly
});

const rawServerConfigSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug'])
      .default('info'),
    DATABASE_URL: databaseUrlSchema.optional(),
    OBSERVATION_FINALITY_CONFIRMATIONS: z.string().optional(),
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: z.string().optional(),
    OBSERVATION_POLL_INTERVAL_MS: z.string().optional(),
    OBSERVATION_PRIMARY_RPC_OPERATOR: z.string().optional(),
    OBSERVATION_PRIMARY_RPC_ORIGIN: z.string().optional(),
    OBSERVATION_RPC_TIMEOUT_MS: z.string().optional(),
    OBSERVATION_SECONDARY_RPC_OPERATOR: z.string().optional(),
    OBSERVATION_SECONDARY_RPC_ORIGIN: z.string().optional(),
    OPERATIONS_SECURITY: operationsSecurityPolicySchema.default({
      notificationsEnabled: false,
      rateLimit: { maxAttempts: 10, windowSeconds: 60 },
      csp: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    })
  })
  .and(releaseFlagsSchema);

export const serverConfigSchema = rawServerConfigSchema.transform(
  (config, context) => {
    if (config.NODE_ENV !== 'production') {
      return { ...config, PRODUCTION_READ: null };
    }

    const result = productionReadEnvironmentSchema.safeParse(config);
    if (!result.success) {
      context.addIssue({
        code: 'custom',
        message: 'Production read configuration is invalid.'
      });
      return z.NEVER;
    }
    const production = result.data;
    return {
      ...config,
      PRODUCTION_READ: Object.freeze({
        databaseUrl: production.DATABASE_URL,
        finalityConfirmations: production.OBSERVATION_FINALITY_CONFIRMATIONS,
        manifestPublicKeyPem: production.OBSERVATION_MANIFEST_PUBLIC_KEY_PEM,
        pollIntervalMs: production.OBSERVATION_POLL_INTERVAL_MS,
        primary: Object.freeze({
          operatorId: production.OBSERVATION_PRIMARY_RPC_OPERATOR,
          origin: production.OBSERVATION_PRIMARY_RPC_ORIGIN
        }),
        rpcTimeoutMs: production.OBSERVATION_RPC_TIMEOUT_MS,
        secondary: Object.freeze({
          operatorId: production.OBSERVATION_SECONDARY_RPC_OPERATOR,
          origin: production.OBSERVATION_SECONDARY_RPC_ORIGIN
        })
      })
    };
  }
);

export type ServerConfig = z.infer<typeof serverConfigSchema>;

export function readServerConfig(
  env: Record<string, string | undefined>
): ServerConfig {
  const hasUnsafeObservationField = Object.entries(env).some(
    ([name, value]) =>
      value !== undefined &&
      name.startsWith('OBSERVATION_') &&
      (!productionReadEnvironmentNames.has(name) ||
        /(?:API_KEY|CREDENTIAL|PASSWORD|PRIVATE_KEY|SECRET|TOKEN)/.test(name))
  );
  if (hasUnsafeObservationField) {
    throw new Error('Production read configuration is invalid.');
  }

  const result = serverConfigSchema.safeParse(env);
  if (result.success) {
    return result.data;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('Production read configuration is invalid.');
  }
  throw result.error;
}

export function readGateAReleaseConfig(
  env: Record<string, string | undefined>
): GateAReleaseConfig | null {
  if (env.NODE_ENV !== 'production') return null;
  const hasUnsafeField = Object.entries(env).some(
    ([name, value]) =>
      value !== undefined &&
      name.startsWith('GATE_A_RELEASE_') &&
      !gateAReleaseEnvironmentNames.has(name)
  );
  const result = gateAReleaseEnvironmentSchema.safeParse(env);
  if (hasUnsafeField || !result.success) {
    throw new Error('Gate A release configuration is invalid.');
  }
  const value = result.data;
  const trustedKey = Object.freeze({
    algorithm: 'Ed25519' as const,
    keyId: value.GATE_A_RELEASE_SIGNER_KEY_ID,
    publicKeyPem: value.GATE_A_RELEASE_PUBLIC_KEY_PEM,
    ...(value.GATE_A_RELEASE_KEY_REVOKED_AT
      ? { revokedAt: value.GATE_A_RELEASE_KEY_REVOKED_AT }
      : {}),
    validFrom: value.GATE_A_RELEASE_KEY_VALID_FROM,
    validUntil: value.GATE_A_RELEASE_KEY_VALID_UNTIL
  });
  return Object.freeze({
    assetId: value.GATE_A_RELEASE_ASSET_ID,
    evidenceIds: Object.freeze([...value.GATE_A_RELEASE_EVIDENCE_IDS]),
    manifestPath: value.GATE_A_RELEASE_MANIFEST_PATH,
    revokedReleaseIds: Object.freeze([...value.GATE_A_RELEASE_REVOKED_IDS]),
    trustedKeys: Object.freeze([trustedKey] as const)
  });
}
