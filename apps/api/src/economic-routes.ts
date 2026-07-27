import {
  createDirectorySchemas,
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  economicReleaseStateObservationSchema,
  evmBytes32Schema,
  holdingsProviderSnapshotSchema,
  holdingsReadRequestSchema,
  publicIdentifierSchema,
  trackBRouterPolicySchema,
  type EconomicEnvironment,
  type TrackBEligibilityCallback,
  type TrackBEligibilitySessionContext,
  type TrackBPlanSessionContext,
  type TrackBRouterPolicy,
  type TrackBRouterServices
} from '@project-dino/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { economicTabSessionHeaderName } from './economic-session.js';

type Awaitable<Value> = Value | Promise<Value>;

export type EconomicSessionAccess = Readonly<{
  origin: string;
  cookieHeader: string | undefined;
  tabSessionToken?: string | undefined;
}>;

export type EconomicPlanBinding = Readonly<{
  planId: string;
  wallet: string;
  chainId: number;
  action: 'swap';
}>;

export interface EconomicRouteSessionPort {
  createEligibility(input: { origin: string }): Awaitable<{
    context: TrackBEligibilitySessionContext;
    setCookieHeader: string;
    tabSessionToken: string;
    expiresAt: string;
  }>;
  resolveEligibility(
    access: EconomicSessionAccess
  ): Awaitable<TrackBEligibilitySessionContext>;
  bindPlan(
    binding: EconomicPlanBinding,
    access: EconomicSessionAccess
  ): Awaitable<{
    context: TrackBPlanSessionContext;
    setCookieHeader: string;
    expiresAt: string;
  }>;
  resolvePlan(
    planId: string,
    access: EconomicSessionAccess
  ): Awaitable<TrackBPlanSessionContext>;
  deletePlan(
    planId: string,
    access: EconomicSessionAccess
  ): Awaitable<{ deleted: true; setCookieHeader: string }>;
}

export interface EconomicEligibilityCallbackAuthenticator {
  authenticate(request: FastifyRequest): Promise<unknown>;
}

export interface EconomicRouteOptions {
  environment: EconomicEnvironment;
  policy: TrackBRouterPolicy;
  policies: readonly TrackBRouterPolicy[];
  services: TrackBRouterServices;
  sessions: EconomicRouteSessionPort;
  callbackAuthenticator: EconomicEligibilityCallbackAuthenticator;
  allowedOrigins: readonly string[];
  clock?: () => Date;
  dependencyTimeoutMs?: number;
}

type SafeErrorReason =
  | 'callback_unauthenticated'
  | 'capability_disabled'
  | 'csrf_rejected'
  | 'dependency_unavailable'
  | 'invalid_request'
  | 'prerequisite_incomplete'
  | 'rate_limited'
  | 'session_not_found';

class EconomicRouteError extends Error {
  constructor(
    readonly statusCode: number,
    readonly reason: SafeErrorReason,
    readonly retryAfterSeconds?: number
  ) {
    super(reason);
  }
}

type EconomicRateLimitAttempt =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; retryAfterSeconds: number }>;

interface EconomicRouteLimiter {
  attempt(scope: string, subject: string): Promise<EconomicRateLimitAttempt>;
}

function createEconomicRouteLimiter(
  maxAttempts: number,
  clock: () => Date
): EconomicRouteLimiter {
  const windows = new Map<
    string,
    Map<string, { count: number; startsAt: number }>
  >();
  let lastNow: number | undefined;
  return {
    attempt(scope, subject) {
      try {
        const sampled = clock().getTime();
        if (!Number.isFinite(sampled)) {
          throw new Error('Economic route limiter clock is invalid.');
        }
        const now =
          lastNow === undefined ? sampled : Math.max(lastNow, sampled);
        lastNow = now;
        const windowMs = 60_000;
        for (const [existingScope, subjects] of windows) {
          for (const [existingSubject, state] of subjects) {
            if (state.startsAt + windowMs <= now) {
              subjects.delete(existingSubject);
            }
          }
          if (subjects.size === 0) windows.delete(existingScope);
        }
        let subjects = windows.get(scope);
        if (!subjects) {
          subjects = new Map();
          windows.set(scope, subjects);
        }
        const existing = subjects.get(subject);
        const state =
          !existing || existing.startsAt + windowMs <= now
            ? { count: 0, startsAt: now }
            : existing;
        state.count += 1;
        subjects.set(subject, state);
        return Promise.resolve(
          state.count <= maxAttempts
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
        return Promise.reject(
          error instanceof Error
            ? error
            : new Error('Economic route limiter failed.')
        );
      }
    }
  };
}

const prepareEnvelopeSchema = z
  .object({
    quoteRequest: z.unknown(),
    quoteResult: z.unknown(),
    selection: z.unknown(),
    preflightRequest: z.unknown(),
    schemaVersion: z.literal('1.0.0')
  })
  .strict();

function isObjectWithCode(
  error: unknown
): error is Readonly<{ code: unknown }> {
  return typeof error === 'object' && error !== null && 'code' in error;
}

function normalizeRouteError(error: unknown): EconomicRouteError {
  if (error instanceof EconomicRouteError) return error;
  if (isObjectWithCode(error)) {
    if (error.code === 'csrf_rejected') {
      return new EconomicRouteError(403, 'csrf_rejected');
    }
    if (error.code === 'session_not_found') {
      return new EconomicRouteError(404, 'session_not_found');
    }
    if (error.code === 'invalid_request') {
      return new EconomicRouteError(400, 'invalid_request');
    }
  }
  return new EconomicRouteError(503, 'dependency_unavailable');
}

function sendRouteError(reply: FastifyReply, error: unknown) {
  const normalized = normalizeRouteError(error);
  if (normalized.retryAfterSeconds !== undefined) {
    reply.header('retry-after', normalized.retryAfterSeconds);
  }
  return reply.code(normalized.statusCode).send({ error: normalized.reason });
}

function parseDependency<Value>(parse: () => Value): Value {
  try {
    return parse();
  } catch {
    throw new EconomicRouteError(503, 'dependency_unavailable');
  }
}

function parseOrigin(
  request: FastifyRequest,
  allowedOrigins: ReadonlySet<string>
): string {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && allowedOrigins.has(origin)) {
    return origin;
  }
  if (
    request.method === 'GET' &&
    request.headers['sec-fetch-site'] === 'same-origin' &&
    typeof request.headers.referer === 'string'
  ) {
    try {
      const refererOrigin = new URL(request.headers.referer).origin;
      if (allowedOrigins.has(refererOrigin)) return refererOrigin;
    } catch {
      // Fall through to the bounded rejection below.
    }
  }
  throw new EconomicRouteError(403, 'csrf_rejected');
}

function isExactOrigin(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.origin === value &&
      parsed.username === '' &&
      parsed.password === '' &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    );
  } catch {
    return false;
  }
}

function sessionAccess(
  request: FastifyRequest,
  allowedOrigins: ReadonlySet<string>
): EconomicSessionAccess {
  const origin = parseOrigin(request, allowedOrigins);
  const cookieHeader = request.headers.cookie;
  const tabSessionHeader = request.headers[economicTabSessionHeaderName];
  return {
    origin,
    cookieHeader,
    tabSessionToken:
      typeof tabSessionHeader === 'string' ? tabSessionHeader : undefined
  };
}

async function withDependencyTimeout<Value>(
  operation: () => Awaitable<Value>,
  timeoutMs: number
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new EconomicRouteError(503, 'dependency_unavailable')),
          timeoutMs
        );
      })
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function requireJson(request: FastifyRequest): void {
  const contentType = request.headers['content-type'];
  if (
    typeof contentType !== 'string' ||
    contentType.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    throw new EconomicRouteError(400, 'invalid_request');
  }
}

function parseDirectoryQuery(
  query: unknown,
  directorySchemas: ReturnType<typeof createDirectorySchemas>
) {
  const raw = z
    .object({
      query: z.string().optional(),
      states: z.union([z.string(), z.array(z.string())]).optional(),
      limit: z.string().regex(/^[1-9][0-9]{0,2}$/),
      afterAssetId: z.string().optional()
    })
    .strict()
    .parse(query);
  return directorySchemas.directoryListRequestSchema.parse({
    ...(raw.query === undefined ? {} : { query: raw.query }),
    ...(raw.states === undefined
      ? {}
      : { states: Array.isArray(raw.states) ? raw.states : [raw.states] }),
    limit: Number(raw.limit),
    ...(raw.afterAssetId === undefined
      ? {}
      : { afterAssetId: raw.afterAssetId })
  });
}

export function registerEconomicRoutes(
  app: FastifyInstance,
  input: EconomicRouteOptions
): void {
  const environment = input.environment;
  const policyInputs =
    input.policies.length === 0 ? [input.policy] : input.policies;
  const markets = policyInputs.map((candidate) => {
    const policy = trackBRouterPolicySchema.parse(candidate);
    return Object.freeze({
      policy,
      schemas: createTrackBRouterSchemas(environment, policy),
      preflightSchemas: createTrackBActionPreflightSchemas(environment, policy)
    });
  });
  const firstMarket = markets[0];
  if (firstMarket === undefined) {
    throw new Error('Economic routes require at least one policy.');
  }
  const defaultMarket = firstMarket;
  const marketsByAssetId = new Map<string, (typeof markets)[number]>();
  for (const market of markets) {
    const assetId = market.policy.assetId.toLowerCase();
    if (
      marketsByAssetId.has(assetId) ||
      market.policy.policyId !== defaultMarket.policy.policyId ||
      market.policy.policyVersion !== defaultMarket.policy.policyVersion ||
      market.policy.eligibilityTtlSeconds !==
        defaultMarket.policy.eligibilityTtlSeconds ||
      market.policy.planStatusTtlSeconds !==
        defaultMarket.policy.planStatusTtlSeconds ||
      market.policy.eligibilityRateLimitPerMinute !==
        defaultMarket.policy.eligibilityRateLimitPerMinute ||
      market.policy.planStatusRateLimitPerMinute !==
        defaultMarket.policy.planStatusRateLimitPerMinute
    ) {
      throw new Error('Economic route policies are inconsistent.');
    }
    marketsByAssetId.set(assetId, market);
  }
  const policy = defaultMarket.policy;
  const schemas = defaultMarket.schemas;
  const directorySchemas = createDirectorySchemas(environment);
  const allowedOrigins = new Set(input.allowedOrigins);
  if (
    allowedOrigins.size === 0 ||
    allowedOrigins.size !== input.allowedOrigins.length ||
    input.allowedOrigins.some((origin) => !isExactOrigin(origin))
  ) {
    throw new Error('Economic route origins must be explicit and unique.');
  }
  const clock = input.clock ?? (() => new Date());
  const dependencyTimeoutMs = input.dependencyTimeoutMs ?? 5_000;
  if (
    !Number.isSafeInteger(dependencyTimeoutMs) ||
    dependencyTimeoutMs < 250 ||
    dependencyTimeoutMs > 30_000
  ) {
    throw new Error('Economic dependency timeout is invalid.');
  }
  const eligibilityLimiter = createEconomicRouteLimiter(
    policy.eligibilityRateLimitPerMinute,
    clock
  );
  const planLimiter = createEconomicRouteLimiter(
    policy.planStatusRateLimitPerMinute,
    clock
  );

  function marketForAssetInput(inputValue: unknown) {
    const assetId = z
      .object({ assetId: publicIdentifierSchema })
      .passthrough()
      .parse(inputValue)
      .assetId.toLowerCase();
    const market = marketsByAssetId.get(assetId);
    if (market === undefined) {
      throw new EconomicRouteError(400, 'invalid_request');
    }
    return market;
  }

  function trustedNow(): number {
    try {
      const instant = clock();
      if (!(instant instanceof Date) || !Number.isFinite(instant.getTime())) {
        throw new Error('invalid clock');
      }
      return instant.getTime();
    } catch {
      throw new EconomicRouteError(503, 'dependency_unavailable');
    }
  }

  function isCurrent(observedAt: string, expiresAt: string): boolean {
    const now = trustedNow();
    return Date.parse(observedAt) <= now && now < Date.parse(expiresAt);
  }

  async function requireRateLimit(
    limiter: EconomicRouteLimiter,
    scope: string,
    subject: string
  ): Promise<void> {
    const attempt = await limiter.attempt(scope, subject);
    if (!attempt.allowed) {
      throw new EconomicRouteError(
        429,
        'rate_limited',
        attempt.retryAfterSeconds
      );
    }
  }

  async function requireEntryRelease(market = defaultMarket): Promise<void> {
    const rawRelease = await withDependencyTimeout(
      () =>
        input.services.release.getState({
          track: 'track_b',
          environment,
          chainId: market.schemas.chainId,
          policyId: market.policy.policyId,
          policyVersion: market.policy.policyVersion
        }),
      dependencyTimeoutMs
    );
    const release = parseDependency(() =>
      economicReleaseStateObservationSchema.parse(rawRelease)
    );
    const now = trustedNow();
    if (
      release.track !== 'track_b' ||
      release.environment !== environment ||
      release.chainId !== market.schemas.chainId ||
      release.policyId !== market.policy.policyId ||
      release.policyVersion !== market.policy.policyVersion ||
      release.state.state !== 'entry_and_exit' ||
      !release.state.newEntryAllowed ||
      Date.parse(release.observedAt) > now ||
      Date.parse(release.expiresAt) <= now
    ) {
      throw new EconomicRouteError(503, 'capability_disabled');
    }
  }

  app.get('/directory/assets', async (request, reply) => {
    try {
      const requestValue = parseDirectoryQuery(request.query, directorySchemas);
      const page = await withDependencyTimeout(
        () => input.services.directory.list(requestValue),
        dependencyTimeoutMs
      );
      return parseDependency(() =>
        directorySchemas.directoryPageSchema.parse(page)
      );
    } catch (error) {
      if (error instanceof z.ZodError) {
        return sendRouteError(
          reply,
          new EconomicRouteError(400, 'invalid_request')
        );
      }
      return sendRouteError(reply, error);
    }
  });

  app.get<{ Params: { assetId: string } }>(
    '/directory/assets/:assetId',
    async (request, reply) => {
      try {
        const assetId = publicIdentifierSchema.parse(request.params.assetId);
        const asset = await withDependencyTimeout(
          () => input.services.directory.detail(assetId),
          dependencyTimeoutMs
        );
        if (!asset) return reply.code(404).send({ error: 'asset_not_found' });
        const parsed = parseDependency(() =>
          directorySchemas.directoryAssetObservationSchema.parse(asset)
        );
        if (parsed.assetId !== assetId) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        return parsed;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/directory/holdings',
    { bodyLimit: 32_768 },
    async (request, reply) => {
      try {
        requireJson(request);
        const readRequest = holdingsReadRequestSchema.parse(request.body);
        const rawSnapshot = await withDependencyTimeout(
          () => input.services.directory.holdings(readRequest),
          dependencyTimeoutMs
        );
        const snapshot = parseDependency(() =>
          holdingsProviderSnapshotSchema.parse(rawSnapshot)
        );
        if (
          snapshot.chainId !== readRequest.chainId ||
          snapshot.blockNumber !== readRequest.blockNumber ||
          snapshot.assets.length !== readRequest.targets.length ||
          snapshot.assets.some((asset, index) => {
            const target = readRequest.targets[index];
            return (
              target === undefined ||
              asset.assetId !== target.assetId ||
              asset.contractAddress.toLowerCase() !==
                target.contractAddress.toLowerCase()
            );
          })
        ) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        return snapshot;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/eligibility/handoffs',
    { bodyLimit: 16_384 },
    async (request, reply) => {
      try {
        requireJson(request);
        const origin = parseOrigin(request, allowedOrigins);
        await requireRateLimit(
          eligibilityLimiter,
          'eligibility-initiation',
          request.ip
        );
        const market = marketForAssetInput(request.body);
        await requireEntryRelease(market);
        const initiation =
          market.schemas.eligibilityInitiationRequestSchema.parse(request.body);
        const created = await input.sessions.createEligibility({ origin });
        const context = parseDependency(() =>
          market.schemas.eligibilitySessionContextSchema.parse(created.context)
        );
        const rawResponse = await withDependencyTimeout(
          () => input.services.eligibility.initiate(initiation, context),
          dependencyTimeoutMs
        );
        const response = parseDependency(() =>
          market.schemas.eligibilityInitiationResponseSchema.parse(rawResponse)
        );
        const now = trustedNow();
        const expiresAt = Date.parse(response.expiresAt);
        if (
          expiresAt <= now ||
          expiresAt > now + market.policy.eligibilityTtlSeconds * 1_000
        ) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        reply.header('set-cookie', created.setCookieHeader);
        reply.header(economicTabSessionHeaderName, created.tabSessionToken);
        reply.header(
          'access-control-expose-headers',
          economicTabSessionHeaderName
        );
        return response;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.get<{ Params: { handoffId: string } }>(
    '/eligibility/handoffs/:handoffId',
    async (request, reply) => {
      try {
        const handoffId = evmBytes32Schema.parse(request.params.handoffId);
        const rawSession = await input.sessions.resolveEligibility(
          sessionAccess(request, allowedOrigins)
        );
        const session = parseDependency(() =>
          schemas.eligibilitySessionContextSchema.parse(rawSession)
        );
        await requireRateLimit(
          eligibilityLimiter,
          'eligibility-status',
          session.browserSessionRef
        );
        const rawStatus = await withDependencyTimeout(
          () => input.services.eligibility.status(handoffId, session),
          dependencyTimeoutMs
        );
        const statusMarket =
          typeof rawStatus === 'object' &&
          rawStatus !== null &&
          Reflect.get(rawStatus, 'status') === 'eligible'
            ? marketForAssetInput(rawStatus)
            : defaultMarket;
        return parseDependency(() =>
          statusMarket.schemas.eligibilityStatusSchema.parse(rawStatus)
        );
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.delete<{ Params: { handoffId: string } }>(
    '/eligibility/handoffs/:handoffId',
    async (request, reply) => {
      try {
        const handoffId = evmBytes32Schema.parse(request.params.handoffId);
        const rawSession = await input.sessions.resolveEligibility(
          sessionAccess(request, allowedOrigins)
        );
        const session = parseDependency(() =>
          schemas.eligibilitySessionContextSchema.parse(rawSession)
        );
        await requireRateLimit(
          eligibilityLimiter,
          'eligibility-cancel',
          session.browserSessionRef
        );
        await withDependencyTimeout(
          () => input.services.eligibility.cancel(handoffId, session),
          dependencyTimeoutMs
        );
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/eligibility/callback',
    { bodyLimit: 16_384 },
    async (request, reply) => {
      try {
        requireJson(request);
        const authenticated = await withDependencyTimeout(
          () => input.callbackAuthenticator.authenticate(request),
          dependencyTimeoutMs
        );
        if (authenticated === null) {
          throw new EconomicRouteError(401, 'callback_unauthenticated');
        }
        const callback: TrackBEligibilityCallback =
          schemas.eligibilityCallbackSchema.parse(authenticated);
        if (!isCurrent(callback.verifiedAt, callback.expiresAt)) {
          throw new EconomicRouteError(401, 'callback_unauthenticated');
        }
        await withDependencyTimeout(
          () => input.services.eligibility.consumeCallback(callback),
          dependencyTimeoutMs
        );
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(401, 'callback_unauthenticated')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/economic/quotes',
    { bodyLimit: 32_768 },
    async (request, reply) => {
      try {
        requireJson(request);
        const access = sessionAccess(request, allowedOrigins);
        const rawSession = await input.sessions.resolveEligibility(access);
        const session = parseDependency(() =>
          schemas.eligibilitySessionContextSchema.parse(rawSession)
        );
        await requireRateLimit(
          eligibilityLimiter,
          'economic-quotes',
          session.browserSessionRef
        );
        const market = marketForAssetInput(request.body);
        await requireEntryRelease(market);
        const quoteRequest = market.schemas.quoteRequestSchema.parse(
          request.body
        );
        const quoteNow = trustedNow();
        if (
          Date.parse(quoteRequest.requestedAt) > quoteNow ||
          Date.parse(quoteRequest.deadline) <= quoteNow
        ) {
          throw new EconomicRouteError(400, 'invalid_request');
        }
        const rawResult = await withDependencyTimeout(
          () => input.services.quotes.quote(quoteRequest),
          dependencyTimeoutMs
        );
        const result = parseDependency(() =>
          market.schemas
            .quoteResultForRequestSchema(quoteRequest)
            .parse(rawResult)
        );
        if (
          !isCurrent(result.comparisonObservedAt, result.comparisonExpiresAt) ||
          result.quotes.some(
            (quote, index) =>
              quote.venueId !== market.policy.approvedVenues[index]?.venueId
          )
        ) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        return result;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/economic/actions/preflight',
    { bodyLimit: 32_768 },
    async (request, reply) => {
      try {
        requireJson(request);
        parseOrigin(request, allowedOrigins);
        const market = marketForAssetInput(request.body);
        const preflightRequest = market.preflightSchemas.requestSchema.parse(
          request.body
        );
        if (Date.parse(preflightRequest.deadline) <= trustedNow()) {
          throw new EconomicRouteError(400, 'invalid_request');
        }
        const rawResult = await withDependencyTimeout(
          () => input.services.preflight.preflight(preflightRequest),
          dependencyTimeoutMs
        );
        const result = parseDependency(() =>
          market.preflightSchemas
            .responseForRequestSchema(preflightRequest)
            .parse(rawResult)
        );
        if (!isCurrent(result.checkedAt, result.expiresAt)) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        return result;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.post(
    '/economic/transactions/prepare',
    { bodyLimit: 65_536 },
    async (request, reply) => {
      let stage = 'request_validation';
      try {
        requireJson(request);
        const access = sessionAccess(request, allowedOrigins);
        stage = 'eligibility_session';
        const rawEligibilitySession =
          await input.sessions.resolveEligibility(access);
        parseDependency(() =>
          schemas.eligibilitySessionContextSchema.parse(rawEligibilitySession)
        );
        const envelope = prepareEnvelopeSchema.parse(request.body);
        const market = marketForAssetInput(envelope.quoteRequest);
        stage = 'release_check';
        await requireEntryRelease(market);
        stage = 'request_binding';
        const quoteRequest = market.schemas.quoteRequestSchema.parse(
          envelope.quoteRequest
        );
        const quoteResult = market.schemas
          .quoteResultForRequestSchema(quoteRequest)
          .parse(envelope.quoteResult);
        if (
          quoteResult.quotes.some(
            (quote, index) =>
              quote.venueId !== market.policy.approvedVenues[index]?.venueId
          )
        ) {
          throw new EconomicRouteError(400, 'invalid_request');
        }
        const selection = market.schemas
          .quoteSelectionForResultSchema(quoteRequest, quoteResult)
          .parse(envelope.selection);
        const preflightRequest = market.preflightSchemas.requestSchema.parse(
          envelope.preflightRequest
        );
        const selectedQuote = quoteResult.quotes.find(
          (quote) => quote.venueId === selection.venueId
        );
        const preparationNow = trustedNow();
        if (
          selectedQuote?.status !== 'available' ||
          Date.parse(quoteResult.comparisonObservedAt) > preparationNow ||
          Date.parse(quoteResult.comparisonExpiresAt) <= preparationNow ||
          Date.parse(selection.selectedAt) > preparationNow ||
          Date.parse(preflightRequest.deadline) <= preparationNow ||
          preflightRequest.wallet.toLowerCase() !==
            quoteRequest.wallet.toLowerCase() ||
          preflightRequest.chainId !== quoteRequest.chainId ||
          preflightRequest.assetId !== quoteRequest.assetId ||
          preflightRequest.tokenIn.toLowerCase() !==
            quoteRequest.tokenIn.toLowerCase() ||
          preflightRequest.exactInput !== quoteRequest.exactInput ||
          preflightRequest.requestFingerprint !==
            quoteResult.requestFingerprint ||
          preflightRequest.selectionId !== selection.selectionId ||
          preflightRequest.venueId !== selection.venueId ||
          preflightRequest.quoteId !== selection.quoteId ||
          preflightRequest.slippageBps !== quoteRequest.slippageBps ||
          preflightRequest.minimumOutput !== selectedQuote.minimumOutput ||
          preflightRequest.deadline !== quoteRequest.deadline
        ) {
          throw new EconomicRouteError(400, 'invalid_request');
        }
        stage = 'preflight_refresh';
        const rawPreflightResult = await withDependencyTimeout(
          () => input.services.preflight.preflight(preflightRequest),
          dependencyTimeoutMs
        );
        const preflightResult = parseDependency(() =>
          market.preflightSchemas
            .responseForRequestSchema(preflightRequest)
            .parse(rawPreflightResult)
        );
        if (preflightResult.status !== 'available') {
          throw new EconomicRouteError(409, 'prerequisite_incomplete');
        }
        if (!isCurrent(preflightResult.checkedAt, preflightResult.expiresAt)) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        stage = 'allowance_observation';
        const rawAllowance = await withDependencyTimeout(
          () =>
            input.services.allowance.observe({
              wallet: quoteRequest.wallet,
              chainId: quoteRequest.chainId,
              token: quoteRequest.tokenIn,
              spender: selectedQuote.spender
            }),
          dependencyTimeoutMs
        );
        const allowance = parseDependency(() =>
          market.schemas.allowanceObservationSchema.parse(rawAllowance)
        );
        if (!isCurrent(allowance.observedAt, allowance.expiresAt)) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        stage = 'plan_construction';
        const codec = input.services.dexCalls.codec(
          selection.venueId,
          quoteRequest.assetId
        );
        const planSchema =
          market.preflightSchemas.transactionPlanForPreflightSchema({
            quoteRequest,
            quoteResult,
            selection,
            preflightRequest,
            preflightResult,
            allowanceObservation: allowance,
            calldataCodec: codec
          });
        const rawPlan = await withDependencyTimeout(
          () =>
            input.services.plans.prepare({
              request: quoteRequest,
              result: quoteResult,
              selection,
              allowance,
              preflight: preflightResult
            }),
          dependencyTimeoutMs
        );
        const plan = parseDependency(() => planSchema.parse(rawPlan));
        const planNow = trustedNow();
        if (
          Date.parse(plan.createdAt) > planNow ||
          Date.parse(plan.expiresAt) <= planNow
        ) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        stage = 'plan_session_binding';
        const bound = await input.sessions.bindPlan(
          {
            planId: plan.planId,
            wallet: plan.wallet,
            chainId: plan.chainId,
            action: 'swap'
          },
          access
        );
        parseDependency(() =>
          market.schemas.planSessionContextSchema.parse(bound.context)
        );
        reply.header('set-cookie', bound.setCookieHeader);
        return plan;
      } catch (error) {
        request.log.warn(
          { economicOperation: 'transaction_plan_prepare', stage },
          'Economic transaction preparation failed'
        );
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.get<{ Params: { planId: string } }>(
    '/economic/plans/:planId/status',
    async (request, reply) => {
      try {
        const planId = evmBytes32Schema.parse(request.params.planId);
        const rawSession = await input.sessions.resolvePlan(
          planId,
          sessionAccess(request, allowedOrigins)
        );
        const session = parseDependency(() =>
          schemas.planSessionContextSchema.parse(rawSession)
        );
        await requireRateLimit(
          planLimiter,
          'economic-plan-status',
          session.planSessionRef
        );
        const rawStatus = await withDependencyTimeout(
          () => input.services.planStatus.status(planId, session),
          dependencyTimeoutMs
        );
        const status = parseDependency(() =>
          schemas.publicPlanStatusSchema.parse(rawStatus)
        );
        if (status.planId.toLowerCase() !== planId.toLowerCase()) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        if (Date.parse(status.observedAt) > trustedNow()) {
          throw new EconomicRouteError(503, 'dependency_unavailable');
        }
        return status;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );

  app.delete<{ Params: { planId: string } }>(
    '/economic/plans/:planId',
    async (request, reply) => {
      try {
        const planId = evmBytes32Schema.parse(request.params.planId);
        const access = sessionAccess(request, allowedOrigins);
        const rawSession = await input.sessions.resolvePlan(planId, access);
        const session = parseDependency(() =>
          schemas.planSessionContextSchema.parse(rawSession)
        );
        await requireRateLimit(
          planLimiter,
          'economic-plan-cancel',
          session.planSessionRef
        );
        await withDependencyTimeout(
          () => input.services.planStatus.cancel(planId, session),
          dependencyTimeoutMs
        );
        const deleted = await input.sessions.deletePlan(planId, access);
        reply.header('set-cookie', deleted.setCookieHeader);
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendRouteError(
            reply,
            new EconomicRouteError(400, 'invalid_request')
          );
        }
        return sendRouteError(reply, error);
      }
    }
  );
}
