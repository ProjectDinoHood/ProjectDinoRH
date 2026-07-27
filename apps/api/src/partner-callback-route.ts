import {
  partnerCallbackPayloadSchema,
  publicIdentifierSchema,
  signedPartnerCallbackEnvelopeSchema
} from '@project-dino/contracts';
import type { PartnerHandoffRepositoryPort } from '@project-dino/database';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { z } from 'zod';
import {
  acceptPartnerCallback,
  type TrustedPartnerCallbackKeyLookupPort
} from './partner-callback-coordinator.js';

const callbackBodySchema = z
  .object({
    payload: partnerCallbackPayloadSchema,
    envelope: signedPartnerCallbackEnvelopeSchema
  })
  .strict();

export function registerPartnerCallbackRoute(
  app: FastifyInstance,
  options: Readonly<{
    clock: () => Date;
    repository: PartnerHandoffRepositoryPort;
    keyDirectory: TrustedPartnerCallbackKeyLookupPort;
    guard?: RouteOptions['onRequest'];
  }>
): void {
  app.post<{
    Params: { handoffId: string };
    Body: unknown;
  }>(
    '/access/handoffs/:handoffId/callback',
    {
      bodyLimit: 16 * 1024,
      ...(options.guard ? { onRequest: options.guard } : {})
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const handoffId = publicIdentifierSchema.safeParse(
        request.params.handoffId
      );
      const body = callbackBodySchema.safeParse(request.body);
      if (!handoffId.success || !body.success) {
        return reply.code(400).send({ error: 'invalid_callback' });
      }

      let now: Date;
      try {
        now = options.clock();
      } catch {
        return reply
          .code(503)
          .send({ error: 'callback_temporarily_unavailable' });
      }

      try {
        const result = await acceptPartnerCallback({
          expectedHandoffId: handoffId.data,
          payload: body.data.payload,
          envelope: body.data.envelope,
          now,
          repository: options.repository,
          keyDirectory: options.keyDirectory
        });
        if (result.ok) return reply.code(202).send({ status: 'accepted' });
        if (result.error.family === 'invalid_callback') {
          return reply.code(400).send({ error: 'invalid_callback' });
        }
        if (result.error.family === 'callback_temporarily_unavailable') {
          return reply
            .code(503)
            .send({ error: 'callback_temporarily_unavailable' });
        }
        return reply.code(404).send({ error: 'callback_unavailable' });
      } catch {
        return reply.code(404).send({ error: 'callback_unavailable' });
      }
    }
  );
}
