import {
  alertAcknowledgementRequestSchema,
  alertAcknowledgementResponseSchema,
  operationsActorReferenceSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import {
  AcknowledgementConflictError,
  AlertNotFoundError,
  StaleAlertVersionError
} from '@project-dino/database';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RateLimitPort } from './api-security.js';
import { errorType, isInstanceOf } from './error-metadata.js';
import type {
  AlertAcknowledgementPort,
  AuthenticatedOperator,
  OperatorAuthenticator
} from './ports.js';

interface OperationsSecurityRouteOptions {
  acknowledgement?: AlertAcknowledgementPort;
  authenticator?: OperatorAuthenticator;
  clock: () => Date;
  limiter: RateLimitPort;
}

const actors = new WeakMap<FastifyRequest, string>();

export function registerOperationsSecurityRoutes(
  app: FastifyInstance,
  options: OperationsSecurityRouteOptions
): void {
  app.post<{ Params: { alertId: string } }>(
    '/ops/alerts/:alertId/acknowledgements',
    {
      onRequest: async (request, reply) => {
        if (!options.authenticator || !options.acknowledgement) {
          return reply
            .code(503)
            .send({ error: 'operations_security_unavailable' });
        }
        let operator: AuthenticatedOperator | null;
        try {
          operator = await options.authenticator.authenticate(request);
        } catch {
          return reply.code(401).send({ error: 'unauthorized' });
        }
        if (!operator) {
          return reply.code(401).send({ error: 'unauthorized' });
        }
        const actorRef = operationsActorReferenceSchema.safeParse(
          operator.actorRef
        );
        if (!actorRef.success) {
          return reply
            .code(503)
            .send({ error: 'operations_security_unavailable' });
        }
        let attempt: Awaited<ReturnType<typeof options.limiter.attempt>>;
        try {
          attempt = await options.limiter.attempt(
            'operations_acknowledgement',
            actorRef.data
          );
        } catch (error) {
          request.log.error(
            { errorType: errorType(error) },
            'Operations acknowledgement limiter failed.'
          );
          return reply
            .code(503)
            .send({ error: 'operations_security_unavailable' });
        }
        if (!attempt.allowed) {
          return reply
            .header('retry-after', String(attempt.retryAfterSeconds))
            .code(429)
            .send({ error: 'rate_limited' });
        }
        actors.set(request, actorRef.data);
      }
    },
    async (request, reply) => {
      const parsed = alertAcknowledgementRequestSchema.safeParse(request.body);
      const alertId = publicIdentifierSchema.safeParse(request.params.alertId);
      if (!parsed.success || !alertId.success) {
        return reply.code(400).send({ error: 'invalid_acknowledgement' });
      }
      const actorRef = actors.get(request);
      if (!actorRef || !options.acknowledgement) {
        return reply
          .code(503)
          .send({ error: 'operations_security_unavailable' });
      }
      try {
        const acknowledgedAt = options.clock().toISOString();
        const result = await options.acknowledgement.acknowledge({
          alertId: alertId.data,
          actorRef,
          acknowledgedAt,
          ...parsed.data
        });
        return reply.code(200).send(
          alertAcknowledgementResponseSchema.parse({
            acknowledgementId: result.acknowledgementId,
            alertId: result.alertId,
            requestId: result.requestId,
            resultingVersion: result.resultingVersion,
            acknowledgedAt: result.acknowledgedAt,
            reasonFamily: result.reasonFamily,
            auditEventId: result.auditEventId
          })
        );
      } catch (error) {
        if (isInstanceOf(error, AlertNotFoundError)) {
          return reply.code(404).send({ error: 'alert_not_found' });
        }
        if (
          isInstanceOf(error, AcknowledgementConflictError) ||
          isInstanceOf(error, StaleAlertVersionError)
        ) {
          return reply.code(409).send({ error: 'acknowledgement_conflict' });
        }
        request.log.error(
          { errorType: errorType(error) },
          'Operations acknowledgement failed.'
        );
        return reply
          .code(503)
          .send({ error: 'operations_security_unavailable' });
      }
    }
  );
}
