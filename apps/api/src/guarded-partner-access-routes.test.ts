import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest
} from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerGuardedPartnerAccessRoutes } from './guarded-partner-access-routes.js';

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function createApp() {
  const app = Fastify({ logger: false });
  const clock = vi.fn(() => new Date('2026-07-17T08:00:00.000Z'));
  const invitationLookup = { load: vi.fn() };
  const handoffLookup = { load: vi.fn() };
  const partnerDirectory = { find: vi.fn() };
  const grantClaims = { claim: vi.fn() };
  const repository = { load: vi.fn(), commit: vi.fn() };
  const keyDirectory = { find: vi.fn() };
  const guard = vi.fn((_request: FastifyRequest, reply: FastifyReply) => {
    reply.code(429).send({ error: 'access_rate_limited' });
  });
  registerGuardedPartnerAccessRoutes(app, {
    applicationOrigin: 'https://app.example.test',
    clock,
    invitationLookup,
    handoffLookup,
    partnerDirectory,
    grantClaims,
    repository,
    keyDirectory,
    guard
  });
  apps.push(app);
  return {
    app,
    clock,
    invitationLookup,
    handoffLookup,
    partnerDirectory,
    grantClaims,
    repository,
    keyDirectory,
    guard
  };
}

describe('guarded partner access routes', () => {
  it.each([
    ['GET', `/access/invitations/lookup_${'a'.repeat(43)}`],
    ['POST', '/access/handoffs/handoff:synthetic:adapter:1/callback'],
    ['POST', `/access/invitations/lookup_${'a'.repeat(43)}/redirect`]
  ] as const)(
    'runs the required guard before %s %s domain access',
    async (method, url) => {
      const dependencies = createApp();
      const response =
        method === 'GET'
          ? await dependencies.app.inject({ method, url })
          : await dependencies.app.inject({
              method,
              url,
              headers: { 'content-type': 'application/json' },
              payload: {}
            });

      expect(response.statusCode).toBe(429);
      expect(response.json()).toEqual({ error: 'access_rate_limited' });
      expect(dependencies.guard).toHaveBeenCalledOnce();
      expect(dependencies.clock).not.toHaveBeenCalled();
      expect(dependencies.invitationLookup.load).not.toHaveBeenCalled();
      expect(dependencies.handoffLookup.load).not.toHaveBeenCalled();
      expect(dependencies.partnerDirectory.find).not.toHaveBeenCalled();
      expect(dependencies.grantClaims.claim).not.toHaveBeenCalled();
      expect(dependencies.repository.load).not.toHaveBeenCalled();
      expect(dependencies.repository.commit).not.toHaveBeenCalled();
      expect(dependencies.keyDirectory.find).not.toHaveBeenCalled();
    }
  );

  it('registers only the existing three access route paths', () => {
    const { app } = createApp();

    expect(
      app.hasRoute({ method: 'GET', url: '/access/invitations/:lookupId' })
    ).toBe(true);
    expect(
      app.hasRoute({
        method: 'POST',
        url: '/access/handoffs/:handoffId/callback'
      })
    ).toBe(true);
    expect(
      app.hasRoute({
        method: 'POST',
        url: '/access/invitations/:lookupId/redirect'
      })
    ).toBe(true);
  });

  it('rejects a missing guard before registering a route', () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    const input = createApp();

    expect(() =>
      registerGuardedPartnerAccessRoutes(app, {
        applicationOrigin: 'https://app.example.test',
        clock: input.clock,
        invitationLookup: input.invitationLookup,
        handoffLookup: input.handoffLookup,
        partnerDirectory: input.partnerDirectory,
        grantClaims: input.grantClaims,
        repository: input.repository,
        keyDirectory: input.keyDirectory,
        guard: undefined as never
      })
    ).toThrow('Partner access guard is required.');
    expect(
      app.hasRoute({ method: 'GET', url: '/access/invitations/:lookupId' })
    ).toBe(false);
  });
});
