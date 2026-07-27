/* eslint-disable @typescript-eslint/no-redundant-type-constituents, @typescript-eslint/require-await */
import { generateKeyPairSync, sign } from 'node:crypto';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest
} from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { createLocalSyntheticPartnerInvitationRegistry } from './local-synthetic-partner-invitation-registry.js';
import {
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload
} from './partner-invitation-verifier.js';
import { registerPartnerInvitationReadRoute } from './partner-invitation-read-route.js';

const lookupId = `lookup_${'a'.repeat(43)}`;
const handoffId = 'handoff:synthetic:route:1';
const invitationId = 'invitation:synthetic:route:1';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const invitation = {
  invitationId,
  handoffId,
  tenantId: 'tenant:synthetic:route:1',
  partnerId: 'partner:synthetic:route:1',
  offeringId: 'offering:synthetic:route:1',
  partnerOrigin: 'https://partner.example.test',
  issuedAt: '2026-07-16T08:00:00.000Z',
  expiresAt: '2026-07-16T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;
const preparedHandoff = {
  handoffId,
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  opaqueSessionId: 'session-route-private-sentinel',
  partnerOrigin: invitation.partnerOrigin,
  stateTokenHash:
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  callbackKeyId: 'key:callback:synthetic:route:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false,
  status: 'prepared'
} as const;
const payloadHash = hashPartnerInvitationPayload(invitation);
if (!payloadHash.ok) throw new Error('Expected invitation payload hash.');
const signatureFields = {
  algorithm: 'Ed25519',
  payloadHash: payloadHash.payloadHash,
  signerKeyId: 'key:invitation:synthetic:route:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt
} as const;
const signatureMessage =
  createPartnerInvitationSignatureMessage(signatureFields);
if (!signatureMessage.ok) throw new Error('Expected invitation message.');
const envelope = {
  ...signatureFields,
  signature: sign(null, signatureMessage.message, privateKey).toString('base64')
};
const lookupRecord = { lookupId, handoffId, invitation, envelope };
const trustedKey = {
  keyId: signatureFields.signerKeyId,
  algorithm: 'Ed25519',
  tenantId: invitation.tenantId,
  offeringId: invitation.offeringId,
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  validFrom: invitation.issuedAt,
  validUntil: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false
} as const;
const directoryEntry = {
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  partnerOrigin: invitation.partnerOrigin,
  invitationKey: trustedKey,
  validFrom: invitation.issuedAt,
  validUntil: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function routeApp(
  options: Parameters<typeof registerPartnerInvitationReadRoute>[1]
) {
  const app = Fastify({ logger: false });
  registerPartnerInvitationReadRoute(app, options);
  apps.push(app);
  return app;
}

function recursivelyCollectedStrings(value: unknown): string[] {
  const strings: string[] = [];
  const seen = new Set<object>();
  function visit(candidate: unknown): void {
    if (typeof candidate === 'string') {
      strings.push(candidate);
      return;
    }
    if (typeof candidate !== 'object' || candidate === null) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    for (const nested of Object.values(candidate)) visit(nested);
  }
  visit(value);
  return strings;
}

function cyclicLookup(): object {
  const value: Record<string, unknown> = {};
  value.self = value;
  return value;
}

function getterLookup(): object {
  return Object.defineProperty({}, 'rawStateToken', {
    enumerable: true,
    get: () => 'raw-state-token-private-sentinel'
  });
}

type RouteOverrides = {
  now?: Date;
  lookupRecord?: unknown | null;
  preparedHandoff?: unknown | null;
  directoryEntry?: unknown | null;
  clockThrows?: boolean;
  lookupThrows?: boolean;
  handoffThrows?: boolean;
  directoryThrows?: boolean;
};

function hasOverride<Key extends keyof RouteOverrides>(
  overrides: RouteOverrides,
  key: Key
): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, key);
}

function testDependencies(overrides: RouteOverrides = {}) {
  const calls: string[] = [];
  const clock = vi.fn(() => {
    calls.push('clock');
    if (overrides.clockThrows) throw new Error('clock-private-sentinel');
    return overrides.now ?? new Date(invitation.issuedAt);
  });
  const invitationLookup = {
    load: vi.fn(async (submittedLookupId: string) => {
      calls.push(`lookup:${submittedLookupId}`);
      if (overrides.lookupThrows) throw new Error('lookup-private-sentinel');
      return hasOverride(overrides, 'lookupRecord')
        ? (overrides.lookupRecord ?? null)
        : lookupRecord;
    })
  };
  const handoffLookup = {
    load: vi.fn(async (submittedHandoffId: string) => {
      calls.push(`handoff:${submittedHandoffId}`);
      if (overrides.handoffThrows) throw new Error('handoff-private-sentinel');
      return hasOverride(overrides, 'preparedHandoff')
        ? (overrides.preparedHandoff ?? null)
        : preparedHandoff;
    })
  };
  const partnerDirectory = {
    find: vi.fn(async () => {
      calls.push('directory');
      if (overrides.directoryThrows) {
        throw new Error('directory-private-sentinel');
      }
      return hasOverride(overrides, 'directoryEntry')
        ? (overrides.directoryEntry ?? null)
        : directoryEntry;
    })
  };
  return {
    calls,
    clock,
    invitationLookup,
    handoffLookup,
    partnerDirectory
  };
}

describe('standalone partner invitation read route', () => {
  it('stops at a supplied request guard before invitation dependencies', async () => {
    const dependencies = testDependencies();
    const guard = vi.fn((_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(429).send({ error: 'access_rate_limited' });
    });
    const app = routeApp({ ...dependencies, guard });

    const response = await app.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({ error: 'access_rate_limited' });
    expect(guard).toHaveBeenCalledOnce();
    expect(dependencies.calls).toEqual([]);
  });

  it('returns only the verified invitation through the immutable local registry', async () => {
    const registry = createLocalSyntheticPartnerInvitationRegistry({
      lookupRecords: [lookupRecord],
      handoffs: [preparedHandoff],
      directoryEntries: [directoryEntry]
    });
    const clock = vi.fn(() => new Date(invitation.issuedAt));
    const app = routeApp({ clock, ...registry });

    const response = await app.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      lookupId,
      invitation: { ...invitation, signerKeyId: signatureFields.signerKeyId }
    });
    expect(response.json()).not.toHaveProperty('ok');
    expect(clock).toHaveBeenCalledTimes(1);
  });

  it.each([
    `lookup_${'a'.repeat(42)}`,
    `lookup_${'a'.repeat(44)}`,
    `lookup_${'a'.repeat(42)}!`,
    `lookup_${'a'.repeat(42)}.`,
    `lookup_${'a'.repeat(42)}:`,
    `lookup_${'a'.repeat(42)}~`,
    `LOOKUP_${'a'.repeat(43)}`,
    `lookups_${'a'.repeat(43)}`
  ])(
    'rejects handler-reachable malformed lookup %s before dependencies',
    async (invalidLookupId) => {
      const dependencies = testDependencies();
      const app = routeApp(dependencies);

      const response = await app.inject({
        method: 'GET',
        url: `/access/invitations/${invalidLookupId}`
      });

      expect(response.statusCode).toBe(400);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ error: 'invalid_lookup' });
      expect(dependencies.calls).toEqual([]);
    }
  );

  it('does not expose an implicit HEAD route', async () => {
    const dependencies = testDependencies();
    const app = routeApp(dependencies);

    expect(
      app.hasRoute({ method: 'GET', url: '/access/invitations/:lookupId' })
    ).toBe(true);
    expect(
      app.hasRoute({ method: 'HEAD', url: '/access/invitations/:lookupId' })
    ).toBe(false);

    const response = await app.inject({
      method: 'HEAD',
      url: `/access/invitations/${lookupId}`
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers['cache-control']).toBeUndefined();
    expect(dependencies.calls).toEqual([]);
  });

  it.each([`lookup_${'a'.repeat(42)}_`, `lookup_${'a'.repeat(42)}-`])(
    'maps a well-shaped edge-character lookup %s to unavailable',
    async (edgeLookupId) => {
      const dependencies = testDependencies({ lookupRecord: null });
      const app = routeApp(dependencies);

      const response = await app.inject({
        method: 'GET',
        url: `/access/invitations/${edgeLookupId}`
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ error: 'invitation_unavailable' });
    }
  );

  it.each([
    ['missing lookup', { lookupRecord: null }, ['clock', `lookup:${lookupId}`]],
    [
      'expired invitation',
      { now: new Date(invitation.expiresAt) },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    [
      'malformed lookup record',
      { lookupRecord: { rawStateToken: 'raw-state-token-private-sentinel' } },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'hostile getter lookup',
      { lookupRecord: getterLookup() },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'hostile cyclic lookup',
      { lookupRecord: cyclicLookup() },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'hostile proxy lookup',
      { lookupRecord: new Proxy({}, {}) },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'mismatched lookup ID',
      {
        lookupRecord: { ...lookupRecord, lookupId: `lookup_${'b'.repeat(43)}` }
      },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'missing handoff',
      { preparedHandoff: null },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`]
    ],
    [
      'malformed handoff',
      { preparedHandoff: {} },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`]
    ],
    [
      'misbound handoff',
      {
        preparedHandoff: {
          ...preparedHandoff,
          partnerOrigin: 'https://wrong.example.test'
        }
      },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    [
      'missing directory',
      { directoryEntry: null },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    [
      'malformed directory',
      { directoryEntry: {} },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    [
      'trust mismatch',
      {
        directoryEntry: {
          ...directoryEntry,
          partnerOrigin: 'https://wrong.example.test'
        }
      },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    [
      'lookup exception',
      { lookupThrows: true },
      ['clock', `lookup:${lookupId}`]
    ],
    [
      'handoff exception',
      { handoffThrows: true },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`]
    ],
    [
      'directory exception',
      { directoryThrows: true },
      ['clock', `lookup:${lookupId}`, `handoff:${handoffId}`, 'directory']
    ],
    ['clock exception', { clockThrows: true }, ['clock']],
    ['malformed clock', { now: new Date(Number.NaN) }, ['clock']]
  ] as const)(
    'collapses %s to the public unavailable response',
    async (_label, overrides, expectedCalls) => {
      const dependencies = testDependencies(overrides);
      const app = routeApp(dependencies);

      const response = await app.inject({
        method: 'GET',
        url: `/access/invitations/${lookupId}`
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ error: 'invitation_unavailable' });
      expect(dependencies.calls).toEqual(expectedCalls);
      const exposed = JSON.stringify({
        body: response.body,
        headers: response.headers
      });
      for (const sentinel of [
        'invalid_input',
        'invitation_not_found',
        'invitation_expired',
        'clock-private-sentinel',
        'lookup-private-sentinel',
        'handoff-private-sentinel',
        'directory-private-sentinel',
        'raw-state-token-private-sentinel'
      ]) {
        expect(exposed).not.toContain(sentinel);
      }
    }
  );

  it('reads the clock once and preserves resolver dependency order', async () => {
    const dependencies = testDependencies();
    const app = routeApp(dependencies);
    const response = await app.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });

    expect(response.statusCode).toBe(200);
    expect(dependencies.clock).toHaveBeenCalledTimes(1);
    expect(dependencies.calls).toEqual([
      'clock',
      `lookup:${lookupId}`,
      `handoff:${handoffId}`,
      'directory'
    ]);
  });

  it.each([
    [
      'malformed URL encoding',
      '/access/invitations/%ZZ',
      400,
      'FST_ERR_BAD_URL'
    ],
    [
      'router-limit parameter',
      `/access/invitations/${'a'.repeat(101)}`,
      414,
      'FST_ERR_MAX_PARAM_LENGTH'
    ]
  ] as const)(
    'leaves %s to Fastify without invoking dependencies',
    async (_label, url, statusCode, code) => {
      const dependencies = testDependencies();
      const app = routeApp(dependencies);
      const response = await app.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(statusCode);
      expect(response.json()).toMatchObject({ code });
      expect(response.headers['cache-control']).toBeUndefined();
      expect(dependencies.calls).toEqual([]);
    }
  );

  it('returns independent serialized success and failure objects', async () => {
    type MutableSuccessBody = {
      lookupId: string;
      invitation: { partnerId: string; [key: string]: unknown };
    };
    const successDependencies = testDependencies();
    const successApp = routeApp(successDependencies);
    const firstSuccess = await successApp.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    const secondSuccess = await successApp.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    const firstSuccessBody = firstSuccess.json<MutableSuccessBody>();
    const secondSuccessBody = secondSuccess.json<MutableSuccessBody>();
    expect(firstSuccessBody).toEqual(secondSuccessBody);
    expect(firstSuccessBody).not.toBe(secondSuccessBody);
    expect(firstSuccessBody.invitation).not.toBe(secondSuccessBody.invitation);
    firstSuccessBody.invitation.partnerId = 'mutated-client-value';
    const thirdSuccess = await successApp.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    expect(thirdSuccess.json()).toEqual(secondSuccessBody);

    const failureApp = routeApp(testDependencies({ lookupRecord: null }));
    const firstFailure = await failureApp.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    const secondFailure = await failureApp.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    expect(firstFailure.json()).toEqual(secondFailure.json());
    expect(firstFailure.json()).not.toBe(secondFailure.json());
  });

  it('excludes stored trust and bearer material from success', async () => {
    const app = routeApp(testDependencies());
    const response = await app.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });
    const strings = recursivelyCollectedStrings(response.json());
    const serialized = response.body;

    for (const sentinel of [
      preparedHandoff.opaqueSessionId,
      preparedHandoff.stateTokenHash,
      preparedHandoff.callbackKeyId,
      envelope.payloadHash,
      envelope.signature,
      trustedKey.publicKeyPem
    ]) {
      expect(strings).not.toContain(sentinel);
      expect(serialized).not.toContain(sentinel);
    }
    for (const key of [
      'ok',
      'envelope',
      'signature',
      'publicKeyPem',
      'stateTokenHash',
      'opaqueSessionId',
      'callbackKeyId',
      'rawStateToken',
      'identityEvidence',
      'agreement',
      'reason',
      'message'
    ]) {
      expect(serialized).not.toContain(`"${key}"`);
    }
  });

  it('remains absent from the normal application', async () => {
    const app = buildApp();
    apps.push(app);
    await app.ready();
    expect(
      app.hasRoute({ method: 'GET', url: '/access/invitations/:lookupId' })
    ).toBe(false);
    const response = await app.inject({
      method: 'GET',
      url: `/access/invitations/${lookupId}`
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).not.toEqual({ error: 'invitation_unavailable' });
  });
});
