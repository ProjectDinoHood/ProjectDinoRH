import type { OperationsSecurityPolicy } from '@project-dino/contracts';
import { errorCodes, type FastifyInstance } from 'fastify';
import { errorType, isInstanceOf } from './error-metadata.js';

export type FixedWindowAttempt =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; retryAfterSeconds: number }>;

export interface RateLimitPort {
  attempt(scope: string, subject: string): Promise<FixedWindowAttempt>;
}

export interface FixedWindowLimiter extends RateLimitPort {
  subjectCount(): number;
}

interface FixedWindowState {
  count: number;
  startsAt: number;
}

export function createFixedWindowLimiter(
  policy: OperationsSecurityPolicy['rateLimit'],
  clock: () => Date
): FixedWindowLimiter {
  const scopes = new Map<string, Map<string, FixedWindowState>>();
  let lastNow: number | undefined;

  function prune(now: number, windowMs: number): void {
    for (const [scope, subjects] of scopes) {
      for (const [subject, state] of subjects) {
        if (state.startsAt + windowMs <= now) subjects.delete(subject);
      }
      if (subjects.size === 0) scopes.delete(scope);
    }
  }

  return {
    attempt(scope, subject) {
      try {
        const sampled = clock().getTime();
        if (!Number.isFinite(sampled)) {
          throw new RangeError('API limiter clock is invalid.');
        }
        const now =
          lastNow === undefined ? sampled : Math.max(lastNow, sampled);
        lastNow = now;
        const windowMs = policy.windowSeconds * 1000;
        prune(now, windowMs);

        let subjects = scopes.get(scope);
        if (!subjects) {
          subjects = new Map();
          scopes.set(scope, subjects);
        }
        const current = subjects.get(subject);
        const state =
          !current || current.startsAt + windowMs <= now
            ? { count: 0, startsAt: now }
            : current;
        state.count += 1;
        subjects.set(subject, state);

        return Promise.resolve(
          state.count <= policy.maxAttempts
            ? { allowed: true as const }
            : {
                allowed: false as const,
                retryAfterSeconds: Math.max(
                  1,
                  Math.ceil((state.startsAt + windowMs - now) / 1000)
                )
              }
        );
      } catch (error) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Preserves clock rejection values.
        return Promise.reject(error);
      }
    },
    subjectCount() {
      let count = 0;
      for (const subjects of scopes.values()) count += subjects.size;
      return count;
    }
  };
}

export function registerApiSecurityBoundary(
  app: FastifyInstance,
  options: Readonly<{
    clock: () => Date;
    policy: OperationsSecurityPolicy;
  }>
): FixedWindowLimiter {
  const limiter = createFixedWindowLimiter(
    options.policy.rateLimit,
    options.clock
  );

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('content-security-policy', options.policy.csp);
    reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (
      isInstanceOf(error, errorCodes.FST_ERR_CTP_INVALID_JSON_BODY) ||
      isInstanceOf(error, errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE) ||
      isInstanceOf(error, errorCodes.FST_ERR_CTP_EMPTY_JSON_BODY) ||
      isInstanceOf(error, errorCodes.FST_ERR_CTP_INVALID_CONTENT_LENGTH)
    ) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    if (isInstanceOf(error, errorCodes.FST_ERR_CTP_BODY_TOO_LARGE)) {
      return reply.code(413).send({ error: 'request_too_large' });
    }
    request.log.error(
      {
        errorType: errorType(error),
        requestId: request.id,
        statusFamily: '5xx'
      },
      'Unhandled API request failed.'
    );
    return reply.code(500).send({ error: 'internal_server_error' });
  });

  return limiter;
}
