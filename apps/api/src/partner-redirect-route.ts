import type { PartnerHandoffRepositoryPort } from '@project-dino/database';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { z } from 'zod';
import type { PartnerRedirectGrantClaimPort } from './local-synthetic-partner-redirect-grant-registry.js';
import {
  type PartnerInvitationLookupPort,
  type PreparedPartnerHandoffLookupPort,
  type TrustedPartnerDirectoryPort
} from './partner-invitation-resolver.js';
import { authorizePartnerRedirect } from './partner-redirect-coordinator.js';

const transportLookupId = /^lookup_[A-Za-z0-9_-]{43}$/;
const emptyRedirectBodySchema = z.object({}).strict();

function normalizedApplicationOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.origin !== value
  ) {
    throw new Error('Invalid redirect route configuration.');
  }
  return value;
}

export function registerPartnerRedirectRoute(
  app: FastifyInstance,
  options: Readonly<{
    applicationOrigin: string;
    clock: () => Date;
    invitationLookup: PartnerInvitationLookupPort;
    handoffLookup: PreparedPartnerHandoffLookupPort;
    partnerDirectory: TrustedPartnerDirectoryPort;
    grantClaims: PartnerRedirectGrantClaimPort;
    repository: PartnerHandoffRepositoryPort;
    guard?: RouteOptions['onRequest'];
  }>
): void {
  let applicationOrigin: string;
  try {
    applicationOrigin = normalizedApplicationOrigin(options.applicationOrigin);
  } catch {
    throw new Error('Invalid redirect route configuration.');
  }

  app.post<{ Params: { lookupId: string }; Body: unknown }>(
    '/access/invitations/:lookupId/redirect',
    {
      bodyLimit: 1024,
      ...(options.guard ? { onRequest: options.guard } : {})
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');

      if (
        !transportLookupId.test(request.params.lookupId) ||
        !emptyRedirectBodySchema.safeParse(request.body).success
      ) {
        return reply.code(400).send({ error: 'invalid_redirect' });
      }
      if (request.headers.origin !== applicationOrigin) {
        return reply.code(403).send({ error: 'redirect_forbidden' });
      }

      let now: Date;
      try {
        now = options.clock();
      } catch {
        return reply
          .code(503)
          .send({ error: 'redirect_temporarily_unavailable' });
      }

      try {
        const result = await authorizePartnerRedirect({
          lookupId: request.params.lookupId,
          now,
          invitationLookup: options.invitationLookup,
          handoffLookup: options.handoffLookup,
          partnerDirectory: options.partnerDirectory,
          grantClaims: options.grantClaims,
          repository: options.repository
        });
        if (result.ok) {
          return reply.header('Location', result.redirectTo).code(303).send();
        }
        if (result.error.family === 'invalid_redirect') {
          return reply.code(400).send({ error: 'invalid_redirect' });
        }
        if (result.error.family === 'redirect_temporarily_unavailable') {
          return reply
            .code(503)
            .send({ error: 'redirect_temporarily_unavailable' });
        }
        return reply.code(404).send({ error: 'redirect_unavailable' });
      } catch {
        return reply.code(404).send({ error: 'redirect_unavailable' });
      }
    }
  );
}
