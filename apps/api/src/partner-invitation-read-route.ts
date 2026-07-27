import type { FastifyInstance, RouteOptions } from 'fastify';
import {
  resolvePartnerInvitation,
  type PartnerInvitationLookupPort,
  type PreparedPartnerHandoffLookupPort,
  type TrustedPartnerDirectoryPort
} from './partner-invitation-resolver.js';

const transportLookupId = /^lookup_[A-Za-z0-9_-]{43}$/;

export function registerPartnerInvitationReadRoute(
  app: FastifyInstance,
  options: Readonly<{
    clock: () => Date;
    invitationLookup: PartnerInvitationLookupPort;
    handoffLookup: PreparedPartnerHandoffLookupPort;
    partnerDirectory: TrustedPartnerDirectoryPort;
    guard?: RouteOptions['onRequest'];
  }>
): void {
  app.get<{ Params: { lookupId: string } }>(
    '/access/invitations/:lookupId',
    {
      exposeHeadRoute: false,
      ...(options.guard ? { onRequest: options.guard } : {})
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { lookupId } = request.params;
      if (!transportLookupId.test(lookupId)) {
        return reply.code(400).send({ error: 'invalid_lookup' });
      }
      try {
        const result = await resolvePartnerInvitation({
          lookupId,
          now: options.clock(),
          invitationLookup: options.invitationLookup,
          handoffLookup: options.handoffLookup,
          partnerDirectory: options.partnerDirectory
        });
        if (!result.ok) {
          return reply.code(404).send({ error: 'invitation_unavailable' });
        }
        return reply.code(200).send({
          lookupId: result.lookupId,
          invitation: result.invitation
        });
      } catch {
        return reply.code(404).send({ error: 'invitation_unavailable' });
      }
    }
  );
}
