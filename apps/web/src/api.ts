import {
  type TrackBActionPreflightRequest,
  type TrackBActionPreflightResult,
  type TrackBActionPreflightSchemas
} from '@project-dino/contracts/action-preflight';
import { openAlertsResponseSchema } from '@project-dino/contracts/alerts';
import {
  createDirectorySchemas,
  type DirectoryAssetObservation,
  type DirectoryListRequest,
  type DirectoryPage
} from '@project-dino/contracts/directory';
import type { EconomicEnvironment } from '@project-dino/contracts/economic';
import { assetHistoryResponseSchema } from '@project-dino/contracts/history';
import {
  holdingsProviderSnapshotSchema,
  holdingsReadRequestSchema,
  type HoldingsProviderSnapshot,
  type HoldingsReadRequest
} from '@project-dino/contracts/holdings';
import { publicIdentifierSchema } from '@project-dino/contracts/manifests';
import { partnerInvitationSchema } from '@project-dino/contracts/partner-invitation';
import {
  assetSummarySchema,
  assetsResponseSchema,
  documentsResponseSchema,
  networkStatusSchema,
  walletHoldingsResponseSchema,
  type AssetSummary,
  type AssetsResponse,
  type NetworkStatus,
  type WalletHoldingsResponse
} from '@project-dino/contracts/public';
import {
  receiptResponseSchema,
  transactionHashSchema
} from '@project-dino/contracts/receipts';
import {
  robinhoodStockTokenPageSchema,
  robinhoodStockTokenQuerySchema,
  type RobinhoodStockTokenPage,
  type RobinhoodStockTokenQuery
} from '@project-dino/contracts/robinhood-stock-tokens';
import {
  intelligenceRequestSchema,
  intelligenceResponseSchema,
  type IntelligenceRequest,
  type IntelligenceResponse
} from '@project-dino/contracts/intelligence';
import {
  uniswapAnalyticsQuerySchema,
  uniswapAnalyticsResponseSchema,
  type UniswapAnalyticsResponse
} from '@project-dino/contracts/uniswap-analytics';
import {
  uniswapPermissionRequestSchema,
  uniswapPermissionResponseForRequestSchema,
  type UniswapPermissionRequest,
  type UniswapPermissionResponse
} from '@project-dino/contracts/uniswap-permissions';
import type {
  TrackBEligibilityInitiationRequest,
  TrackBEligibilityInitiationResponse,
  TrackBEligibilityStatus,
  TrackBDexCalldataCodec,
  TrackBPublicPlanStatus,
  TrackBQuoteRequest,
  TrackBQuoteResult,
  TrackBQuoteSelection,
  TrackBRouterSchemas,
  TrackBTransactionPlan
} from '@project-dino/contracts';
import { z } from 'zod';

export type ApiErrorFamily =
  | 'invalid_request'
  | 'not_found'
  | 'unavailable'
  | 'malformed_response'
  | 'network_error';

export type ApiOperation =
  | 'directory_list'
  | 'directory_detail'
  | 'directory_holdings'
  | 'intelligence_analyze'
  | 'uniswap_analytics'
  | 'uniswap_permissions'
  | 'robinhood_stock_tokens'
  | 'receipt'
  | 'action_preflight'
  | 'eligibility_initiate'
  | 'eligibility_status'
  | 'eligibility_cancel'
  | 'economic_quotes'
  | 'economic_plan_prepare'
  | 'economic_plan_status'
  | 'economic_plan_cancel';

const operationLabels: Readonly<Record<ApiOperation, string>> = {
  directory_list: 'Directory list',
  directory_detail: 'Directory asset',
  directory_holdings: 'Directory holdings',
  intelligence_analyze: 'DINO Intelligence',
  uniswap_analytics: 'Indexed pool analytics',
  uniswap_permissions: 'Uniswap pool permission check',
  robinhood_stock_tokens: 'Robinhood Stock Token feed',
  receipt: 'Receipt',
  action_preflight: 'Action preflight',
  eligibility_initiate: 'Market availability check',
  eligibility_status: 'Market availability status',
  eligibility_cancel: 'Market availability cancellation',
  economic_quotes: 'Venue quotes',
  economic_plan_prepare: 'Transaction plan',
  economic_plan_status: 'Transaction plan status',
  economic_plan_cancel: 'Transaction plan cancellation'
};

function safeErrorMessage(
  family: ApiErrorFamily,
  operation: ApiOperation
): string {
  const label = operationLabels[operation];
  if (family === 'invalid_request') return `${label} request is invalid.`;
  if (family === 'not_found') return `${label} was not found.`;
  if (family === 'malformed_response') {
    return `${label} returned an invalid response.`;
  }
  if (family === 'network_error') {
    return `${label} could not reach the service.`;
  }
  return `${label} is unavailable.`;
}

export class ApiClientError extends Error {
  constructor(
    readonly family: ApiErrorFamily,
    readonly operation: ApiOperation,
    message = safeErrorMessage(family, operation)
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

type RuntimeSchema<Output> = Readonly<{
  parse(input: unknown): Output;
}>;

type FetchImplementation = typeof fetch;

const safeErrorResponseSchema = z
  .object({ error: z.string().min(1).max(80) })
  .strict();

function clientError(
  family: ApiErrorFamily,
  operation: ApiOperation
): ApiClientError {
  return new ApiClientError(family, operation);
}

function parseRequest<Output>(
  schema: RuntimeSchema<Output>,
  input: unknown,
  operation: ApiOperation
): Output {
  try {
    return schema.parse(input);
  } catch {
    throw clientError('invalid_request', operation);
  }
}

async function fetchSafely(
  fetchImplementation: FetchImplementation,
  path: string,
  init: RequestInit,
  operation: ApiOperation
): Promise<Response> {
  try {
    return await fetchImplementation(path, init);
  } catch {
    throw clientError('network_error', operation);
  }
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const parsed = safeErrorResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.error : undefined;
  } catch {
    return undefined;
  }
}

async function requireSuccessfulResponse(
  response: Response,
  operation: ApiOperation,
  notFoundCode?: string
): Promise<void> {
  if (response.ok) return;
  const errorCode = await readErrorCode(response);
  if (
    response.status === 404 &&
    notFoundCode !== undefined &&
    errorCode === notFoundCode
  ) {
    throw clientError('not_found', operation);
  }
  if (response.status === 400 && errorCode === 'invalid_request') {
    throw clientError('invalid_request', operation);
  }
  throw clientError('unavailable', operation);
}

async function parseJsonResponse<Output>(
  response: Response,
  schema: RuntimeSchema<Output>,
  operation: ApiOperation
): Promise<Output> {
  const contentType = response.headers.get('content-type');
  if (
    contentType?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    throw clientError('malformed_response', operation);
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw clientError('malformed_response', operation);
  }
  try {
    return schema.parse(value);
  } catch {
    throw clientError('malformed_response', operation);
  }
}

async function readJsonResponse(
  response: Response,
  operation: ApiOperation
): Promise<unknown> {
  const contentType = response.headers.get('content-type');
  if (
    contentType?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    throw clientError('malformed_response', operation);
  }
  try {
    return await response.json();
  } catch {
    throw clientError('malformed_response', operation);
  }
}

function selectedFetch(
  fetchImplementation: FetchImplementation | undefined
): FetchImplementation {
  return (
    fetchImplementation ?? ((input, init) => globalThis.fetch(input, init))
  );
}

export type DirectoryClientOptions = Readonly<{
  environment: EconomicEnvironment;
  fetch?: FetchImplementation;
}>;

export interface DirectoryClient {
  list(request: DirectoryListRequest): Promise<DirectoryPage>;
  detail(assetId: string): Promise<DirectoryAssetObservation>;
  holdings(request: HoldingsReadRequest): Promise<HoldingsProviderSnapshot>;
}

function assertHoldingsBinding(
  snapshot: HoldingsProviderSnapshot,
  request: HoldingsReadRequest
): void {
  if (
    snapshot.chainId !== request.chainId ||
    snapshot.blockNumber !== request.blockNumber ||
    snapshot.assets.length !== request.targets.length ||
    snapshot.assets.some((asset, index) => {
      const target = request.targets[index];
      return (
        target === undefined ||
        asset.assetId !== target.assetId ||
        asset.symbol !== target.symbol ||
        asset.contractAddress.toLowerCase() !==
          target.contractAddress.toLowerCase()
      );
    })
  ) {
    throw clientError('malformed_response', 'directory_holdings');
  }
}

export function createDirectoryClient(
  options: DirectoryClientOptions
): DirectoryClient {
  const schemas = createDirectorySchemas(options.environment);
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async list(input: DirectoryListRequest) {
      const request = parseRequest(
        schemas.directoryListRequestSchema,
        input,
        'directory_list'
      );
      const query = new URLSearchParams();
      query.append('limit', String(request.limit));
      if (request.query !== undefined) query.append('query', request.query);
      request.states?.forEach((state) => query.append('states', state));
      if (request.afterAssetId !== undefined) {
        query.append('afterAssetId', request.afterAssetId);
      }
      const response = await fetchSafely(
        fetchImplementation,
        `/api/directory/assets?${query.toString()}`,
        { headers: { accept: 'application/json' } },
        'directory_list'
      );
      await requireSuccessfulResponse(response, 'directory_list');
      return parseJsonResponse(
        response,
        schemas.directoryPageSchema,
        'directory_list'
      );
    },
    async detail(assetIdInput: string) {
      const assetId = parseRequest(
        publicIdentifierSchema,
        assetIdInput,
        'directory_detail'
      );
      const response = await fetchSafely(
        fetchImplementation,
        `/api/directory/assets/${encodeURIComponent(assetId)}`,
        { headers: { accept: 'application/json' } },
        'directory_detail'
      );
      await requireSuccessfulResponse(
        response,
        'directory_detail',
        'asset_not_found'
      );
      const asset = await parseJsonResponse(
        response,
        schemas.directoryAssetObservationSchema,
        'directory_detail'
      );
      if (asset.assetId !== assetId) {
        throw clientError('malformed_response', 'directory_detail');
      }
      return asset;
    },
    async holdings(input: HoldingsReadRequest) {
      const request = parseRequest(
        holdingsReadRequestSchema,
        input,
        'directory_holdings'
      );
      if (request.chainId !== schemas.chainId) {
        throw clientError('invalid_request', 'directory_holdings');
      }
      const response = await fetchSafely(
        fetchImplementation,
        '/api/directory/holdings',
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(request)
        },
        'directory_holdings'
      );
      await requireSuccessfulResponse(response, 'directory_holdings');
      const snapshot = await parseJsonResponse(
        response,
        holdingsProviderSnapshotSchema,
        'directory_holdings'
      );
      assertHoldingsBinding(snapshot, request);
      return snapshot;
    }
  });
}

export type RobinhoodStockTokenListRequest = Partial<RobinhoodStockTokenQuery>;

export interface RobinhoodStockTokenClient {
  list(
    request?: RobinhoodStockTokenListRequest
  ): Promise<RobinhoodStockTokenPage>;
}

export function createRobinhoodStockTokenClient(
  options: Readonly<{ fetch?: FetchImplementation }> = {}
): RobinhoodStockTokenClient {
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async list(input: RobinhoodStockTokenListRequest = {}) {
      const request = parseRequest(
        robinhoodStockTokenQuerySchema,
        input,
        'robinhood_stock_tokens'
      );
      const query = new URLSearchParams();
      query.append('limit', String(request.limit));
      query.append('status', request.status);
      if (request.query !== undefined) query.append('query', request.query);
      if (request.afterAssetId !== undefined) {
        query.append('afterAssetId', request.afterAssetId);
      }
      const response = await fetchSafely(
        fetchImplementation,
        `/api/robinhood/stock-tokens?${query.toString()}`,
        { headers: { accept: 'application/json' } },
        'robinhood_stock_tokens'
      );
      await requireSuccessfulResponse(response, 'robinhood_stock_tokens');
      return parseJsonResponse(
        response,
        robinhoodStockTokenPageSchema,
        'robinhood_stock_tokens'
      );
    }
  });
}

export interface IntelligenceClient {
  analyze(request: IntelligenceRequest): Promise<IntelligenceResponse>;
}

export function createIntelligenceClient(
  options: Readonly<{ fetch?: FetchImplementation }> = {}
): IntelligenceClient {
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async analyze(input: IntelligenceRequest) {
      const request = parseRequest(
        intelligenceRequestSchema,
        input,
        'intelligence_analyze'
      );
      const response = await fetchSafely(
        fetchImplementation,
        '/api/intelligence/analyze',
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(request)
        },
        'intelligence_analyze'
      );
      await requireSuccessfulResponse(response, 'intelligence_analyze');
      return parseJsonResponse(
        response,
        intelligenceResponseSchema,
        'intelligence_analyze'
      );
    }
  });
}

export interface UniswapAnalyticsClient {
  get(assetId: string, days?: number): Promise<UniswapAnalyticsResponse>;
}

export function createUniswapAnalyticsClient(
  options: Readonly<{ fetch?: FetchImplementation }> = {}
): UniswapAnalyticsClient {
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async get(assetIdInput: string, daysInput = 30) {
      const assetId = parseRequest(
        uniswapAnalyticsResponseSchema.shape.assetId,
        assetIdInput,
        'uniswap_analytics'
      );
      const query = parseRequest(
        uniswapAnalyticsQuerySchema,
        { days: daysInput },
        'uniswap_analytics'
      );
      const response = await fetchSafely(
        fetchImplementation,
        `/api/robinhood/stock-tokens/${encodeURIComponent(assetId)}/analytics?days=${String(query.days)}`,
        { headers: { accept: 'application/json' } },
        'uniswap_analytics'
      );
      await requireSuccessfulResponse(
        response,
        'uniswap_analytics',
        'analytics_market_not_found'
      );
      const result = await parseJsonResponse(
        response,
        uniswapAnalyticsResponseSchema,
        'uniswap_analytics'
      );
      if (result.assetId.toLowerCase() !== assetId.toLowerCase()) {
        throw clientError('malformed_response', 'uniswap_analytics');
      }
      return result;
    }
  });
}

export interface UniswapPermissionClient {
  check(request: UniswapPermissionRequest): Promise<UniswapPermissionResponse>;
}

export function createUniswapPermissionClient(
  options: Readonly<{ fetch?: FetchImplementation }> = {}
): UniswapPermissionClient {
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async check(input: UniswapPermissionRequest) {
      const request = parseRequest(
        uniswapPermissionRequestSchema,
        input,
        'uniswap_permissions'
      );
      const response = await fetchSafely(
        fetchImplementation,
        '/api/uniswap/permissions',
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(request)
        },
        'uniswap_permissions'
      );
      await requireSuccessfulResponse(response, 'uniswap_permissions');
      return parseJsonResponse(
        response,
        uniswapPermissionResponseForRequestSchema(request),
        'uniswap_permissions'
      );
    }
  });
}

export type ActionPreflightSchemaBundle = Pick<
  TrackBActionPreflightSchemas,
  'requestSchema' | 'responseForRequestSchema'
>;

export type ActionPreflightClientOptions = Readonly<{
  schemas: ActionPreflightSchemaBundle;
  fetch?: FetchImplementation;
  getTabSessionToken?: () => string | undefined;
}>;

export interface ActionPreflightClient {
  preflight(
    request: TrackBActionPreflightRequest
  ): Promise<TrackBActionPreflightResult>;
}

const economicTabSessionHeaderName = 'x-dino-tab-session';
const economicTabSessionTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export type EconomicFlowSchemaBundle = Pick<
  TrackBRouterSchemas,
  | 'eligibilityInitiationRequestSchema'
  | 'eligibilityInitiationResponseSchema'
  | 'eligibilityStatusSchema'
  | 'quoteRequestSchema'
  | 'quoteResultForRequestSchema'
>;

export type EconomicFlowClientOptions = Readonly<{
  schemas: EconomicFlowSchemaBundle;
  fetch?: FetchImplementation;
  getTabSessionToken: () => string | undefined;
  saveTabSessionToken: (token: string) => void;
}>;

export interface EconomicFlowClient {
  initiateEligibility(
    request: TrackBEligibilityInitiationRequest
  ): Promise<TrackBEligibilityInitiationResponse>;
  getEligibility(handoffId: string): Promise<TrackBEligibilityStatus>;
  getQuotes(request: TrackBQuoteRequest): Promise<TrackBQuoteResult>;
}

export function createEconomicFlowClient(
  options: EconomicFlowClientOptions
): EconomicFlowClient {
  const fetchImplementation = selectedFetch(options.fetch);
  const sessionHeaders = (operation: ApiOperation) => {
    let rawToken: string | undefined;
    try {
      rawToken = options.getTabSessionToken();
    } catch {
      throw clientError('invalid_request', operation);
    }
    const token = parseRequest(
      economicTabSessionTokenSchema,
      rawToken,
      operation
    );
    return {
      accept: 'application/json',
      [economicTabSessionHeaderName]: token
    };
  };
  return Object.freeze({
    async initiateEligibility(input: TrackBEligibilityInitiationRequest) {
      const request = parseRequest(
        options.schemas.eligibilityInitiationRequestSchema,
        input,
        'eligibility_initiate'
      );
      const response = await fetchSafely(
        fetchImplementation,
        '/api/eligibility/handoffs',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(request)
        },
        'eligibility_initiate'
      );
      await requireSuccessfulResponse(response, 'eligibility_initiate');
      const result = await parseJsonResponse(
        response,
        options.schemas.eligibilityInitiationResponseSchema,
        'eligibility_initiate'
      );
      const tabToken = parseRequest(
        economicTabSessionTokenSchema,
        response.headers.get(economicTabSessionHeaderName),
        'eligibility_initiate'
      );
      options.saveTabSessionToken(tabToken);
      return result;
    },
    async getEligibility(handoffIdInput: string) {
      const handoffId = parseRequest(
        transactionHashSchema,
        handoffIdInput,
        'eligibility_status'
      );
      const response = await fetchSafely(
        fetchImplementation,
        `/api/eligibility/handoffs/${handoffId}`,
        {
          credentials: 'include',
          headers: sessionHeaders('eligibility_status')
        },
        'eligibility_status'
      );
      await requireSuccessfulResponse(response, 'eligibility_status');
      return parseJsonResponse(
        response,
        options.schemas.eligibilityStatusSchema,
        'eligibility_status'
      );
    },
    async getQuotes(input: TrackBQuoteRequest) {
      const request = parseRequest(
        options.schemas.quoteRequestSchema,
        input,
        'economic_quotes'
      );
      const response = await fetchSafely(
        fetchImplementation,
        '/api/economic/quotes',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...sessionHeaders('economic_quotes'),
            'content-type': 'application/json'
          },
          body: JSON.stringify(request)
        },
        'economic_quotes'
      );
      await requireSuccessfulResponse(response, 'economic_quotes');
      return parseJsonResponse(
        response,
        options.schemas.quoteResultForRequestSchema(request),
        'economic_quotes'
      );
    }
  });
}

export type EconomicPlanSchemaBundle = Pick<
  TrackBRouterSchemas,
  | 'policy'
  | 'quoteRequestSchema'
  | 'quoteResultForRequestSchema'
  | 'quoteSelectionForResultSchema'
  | 'allowanceObservationSchema'
  | 'publicPlanStatusSchema'
>;

export type EconomicPlanPreflightSchemaBundle = Pick<
  TrackBActionPreflightSchemas,
  | 'requestSchema'
  | 'responseForRequestSchema'
  | 'transactionPlanForPreflightSchema'
>;

export type EconomicPlanClientOptions = Readonly<{
  schemas: EconomicPlanSchemaBundle;
  preflightSchemas: EconomicPlanPreflightSchemaBundle;
  calldataCodec: TrackBDexCalldataCodec;
  fetch?: FetchImplementation;
  getTabSessionToken: () => string | undefined;
}>;

export type EconomicPlanPreparationContext = Readonly<{
  quoteRequest: TrackBQuoteRequest;
  quoteResult: TrackBQuoteResult;
  selection: TrackBQuoteSelection;
  preflightRequest: TrackBActionPreflightRequest;
  preflightResult: TrackBActionPreflightResult;
}>;

export interface EconomicPlanClient {
  cancelEligibility(handoffId: string): Promise<void>;
  prepareTransaction(
    context: EconomicPlanPreparationContext
  ): Promise<TrackBTransactionPlan>;
  getPlanStatus(planId: string): Promise<TrackBPublicPlanStatus>;
  cancelPlan(planId: string): Promise<void>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function createEconomicPlanClient(
  options: EconomicPlanClientOptions
): EconomicPlanClient {
  const fetchImplementation = selectedFetch(options.fetch);
  const sessionHeaders = (operation: ApiOperation) => {
    let rawToken: string | undefined;
    try {
      rawToken = options.getTabSessionToken();
    } catch {
      throw clientError('invalid_request', operation);
    }
    const token = parseRequest(
      economicTabSessionTokenSchema,
      rawToken,
      operation
    );
    return {
      accept: 'application/json',
      [economicTabSessionHeaderName]: token
    };
  };
  const parsePlanId = (input: string, operation: ApiOperation) =>
    parseRequest(transactionHashSchema, input, operation);
  const requireNoContent = (response: Response, operation: ApiOperation) => {
    if (response.status !== 204) {
      throw clientError('malformed_response', operation);
    }
  };

  return Object.freeze({
    async cancelEligibility(handoffIdInput: string) {
      const handoffId = parsePlanId(handoffIdInput, 'eligibility_cancel');
      const response = await fetchSafely(
        fetchImplementation,
        `/api/eligibility/handoffs/${handoffId}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: sessionHeaders('eligibility_cancel')
        },
        'eligibility_cancel'
      );
      await requireSuccessfulResponse(response, 'eligibility_cancel');
      requireNoContent(response, 'eligibility_cancel');
    },
    async prepareTransaction(input: EconomicPlanPreparationContext) {
      const operation = 'economic_plan_prepare' as const;
      let quoteRequest: TrackBQuoteRequest;
      let quoteResult: TrackBQuoteResult;
      let selection: TrackBQuoteSelection;
      let preflightRequest: TrackBActionPreflightRequest;
      let preflightResult: TrackBActionPreflightResult;
      try {
        quoteRequest = options.schemas.quoteRequestSchema.parse(
          input.quoteRequest
        );
        quoteResult = options.schemas
          .quoteResultForRequestSchema(quoteRequest)
          .parse(input.quoteResult);
        selection = options.schemas
          .quoteSelectionForResultSchema(quoteRequest, quoteResult)
          .parse(input.selection);
        preflightRequest = options.preflightSchemas.requestSchema.parse(
          input.preflightRequest
        );
        preflightResult = options.preflightSchemas
          .responseForRequestSchema(preflightRequest)
          .parse(input.preflightResult);
      } catch {
        throw clientError('invalid_request', operation);
      }
      const envelope = {
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest,
        schemaVersion: '1.0.0'
      } as const;
      const response = await fetchSafely(
        fetchImplementation,
        '/api/economic/transactions/prepare',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...sessionHeaders(operation),
            'content-type': 'application/json'
          },
          body: JSON.stringify(envelope)
        },
        operation
      );
      await requireSuccessfulResponse(response, operation);
      const rawPlan = await readJsonResponse(response, operation);
      if (
        !isPlainRecord(rawPlan) ||
        !isPlainRecord(rawPlan.allowanceReference)
      ) {
        throw clientError('malformed_response', operation);
      }
      try {
        const allowanceObservation =
          options.schemas.allowanceObservationSchema.parse({
            ...rawPlan.allowanceReference,
            policyId: options.schemas.policy.policyId,
            policyVersion: options.schemas.policy.policyVersion,
            schemaVersion: '1.0.0'
          });
        return options.preflightSchemas
          .transactionPlanForPreflightSchema({
            quoteRequest,
            quoteResult,
            selection,
            preflightRequest,
            preflightResult,
            allowanceObservation,
            calldataCodec: options.calldataCodec
          })
          .parse(rawPlan);
      } catch {
        throw clientError('malformed_response', operation);
      }
    },
    async getPlanStatus(planIdInput: string) {
      const operation = 'economic_plan_status' as const;
      const planId = parsePlanId(planIdInput, operation);
      const response = await fetchSafely(
        fetchImplementation,
        `/api/economic/plans/${planId}/status`,
        {
          credentials: 'include',
          headers: sessionHeaders(operation)
        },
        operation
      );
      await requireSuccessfulResponse(response, operation, 'session_not_found');
      const status = await parseJsonResponse(
        response,
        options.schemas.publicPlanStatusSchema,
        operation
      );
      if (status.planId.toLowerCase() !== planId.toLowerCase()) {
        throw clientError('malformed_response', operation);
      }
      return status;
    },
    async cancelPlan(planIdInput: string) {
      const operation = 'economic_plan_cancel' as const;
      const planId = parsePlanId(planIdInput, operation);
      const response = await fetchSafely(
        fetchImplementation,
        `/api/economic/plans/${planId}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: sessionHeaders(operation)
        },
        operation
      );
      await requireSuccessfulResponse(response, operation, 'session_not_found');
      requireNoContent(response, operation);
    }
  });
}

export function createActionPreflightClient(
  options: ActionPreflightClientOptions
): ActionPreflightClient {
  const fetchImplementation = selectedFetch(options.fetch);
  return Object.freeze({
    async preflight(input: TrackBActionPreflightRequest) {
      const request = parseRequest(
        options.schemas.requestSchema,
        input,
        'action_preflight'
      );
      const headers: Record<string, string> = {
        accept: 'application/json',
        'content-type': 'application/json'
      };
      if (options.getTabSessionToken !== undefined) {
        let token: string | undefined;
        try {
          token = options.getTabSessionToken();
        } catch {
          throw clientError('invalid_request', 'action_preflight');
        }
        if (token !== undefined) {
          headers[economicTabSessionHeaderName] = parseRequest(
            economicTabSessionTokenSchema,
            token,
            'action_preflight'
          );
        }
      }
      const response = await fetchSafely(
        fetchImplementation,
        '/api/economic/actions/preflight',
        {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify(request)
        },
        'action_preflight'
      );
      await requireSuccessfulResponse(response, 'action_preflight');
      let responseSchema: RuntimeSchema<TrackBActionPreflightResult>;
      try {
        responseSchema = options.schemas.responseForRequestSchema(request);
      } catch {
        throw clientError('malformed_response', 'action_preflight');
      }
      return parseJsonResponse(response, responseSchema, 'action_preflight');
    }
  });
}

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`/api${path}`, {
    headers: { accept: 'application/json' }
  });
  if (!response.ok) {
    throw new Error(`Request failed with status ${String(response.status)}`);
  }
  return response.json() as Promise<unknown>;
}

export class NetworkNotConfiguredError extends ApiClientError {
  constructor(
    message = 'Observation network is not configured',
    operation: ApiOperation = 'receipt'
  ) {
    super('unavailable', operation, message);
    this.name = 'NetworkNotConfiguredError';
  }
}
export class ReceiptNotFoundError extends ApiClientError {
  constructor(message = 'Receipt was not found') {
    super('not_found', 'receipt', message);
    this.name = 'ReceiptNotFoundError';
  }
}
export class AssetNotFoundError extends Error {}
export class PartnerInvitationUnavailableError extends Error {}

export async function getAssets(): Promise<AssetsResponse> {
  return assetsResponseSchema.parse(await getJson('/assets'));
}

export async function getAsset(id: string): Promise<AssetSummary> {
  const response = await fetch(`/api/assets/${encodeURIComponent(id)}`, {
    headers: { accept: 'application/json' }
  });
  if (response.status === 404) {
    const failure: unknown = await response.json().catch(() => null);
    if (
      typeof failure === 'object' &&
      failure !== null &&
      'error' in failure &&
      failure.error === 'asset_not_found'
    ) {
      throw new AssetNotFoundError('Asset was not found');
    }
    throw new Error('Asset is unavailable');
  }
  if (!response.ok) {
    throw new Error(`Request failed with status ${String(response.status)}`);
  }
  return assetSummarySchema.parse(await response.json());
}

export async function getDocuments(id: string) {
  return documentsResponseSchema.parse(
    await getJson(`/assets/${encodeURIComponent(id)}/documents`)
  );
}

export async function getAssetHistory(id: string) {
  return assetHistoryResponseSchema.parse(
    await getJson(`/assets/${encodeURIComponent(id)}/history`)
  );
}

export async function getNetworkStatus(): Promise<NetworkStatus> {
  return networkStatusSchema.parse(await getJson('/network/status'));
}

export async function getPartnerInvitation(lookupId: string) {
  try {
    const response = await fetch(
      `/api/access/invitations/${encodeURIComponent(lookupId)}`,
      { headers: { accept: 'application/json' } }
    );
    if (!response.ok) {
      throw new PartnerInvitationUnavailableError(
        'Invitation context is unavailable'
      );
    }
    const parsed = z
      .object({ lookupId: z.string(), invitation: partnerInvitationSchema })
      .strict()
      .safeParse(await response.json());
    if (!parsed.success || parsed.data.lookupId !== lookupId) {
      throw new PartnerInvitationUnavailableError(
        'Invitation context is unavailable'
      );
    }
    return parsed.data.invitation;
  } catch {
    throw new PartnerInvitationUnavailableError(
      'Invitation context is unavailable'
    );
  }
}

export async function getOpenAlerts(assetId?: string) {
  const path = assetId
    ? `/assets/${encodeURIComponent(assetId)}/alerts`
    : '/alerts';
  return openAlertsResponseSchema.parse(await getJson(path));
}

export async function getReceipt(transactionHash: string) {
  const parsedTransactionHash = parseRequest(
    transactionHashSchema,
    transactionHash,
    'receipt'
  );
  const response = await fetchSafely(
    selectedFetch(undefined),
    `/api/receipts/${encodeURIComponent(parsedTransactionHash)}`,
    { headers: { accept: 'application/json' } },
    'receipt'
  );
  if (response.status === 503) {
    if ((await readErrorCode(response)) === 'network_not_configured') {
      throw new NetworkNotConfiguredError();
    }
    throw clientError('unavailable', 'receipt');
  }
  if (response.status === 404) {
    if ((await readErrorCode(response)) === 'receipt_not_found') {
      throw new ReceiptNotFoundError();
    }
    throw clientError('unavailable', 'receipt');
  }
  if (!response.ok) {
    throw clientError('unavailable', 'receipt');
  }
  const receipt = await parseJsonResponse(
    response,
    receiptResponseSchema,
    'receipt'
  );
  if (
    receipt.transactionHash.toLowerCase() !==
    parsedTransactionHash.toLowerCase()
  ) {
    throw clientError('malformed_response', 'receipt');
  }
  return receipt;
}

export async function getWalletHoldings(
  address: string
): Promise<WalletHoldingsResponse> {
  const response = await fetch(
    `/api/wallets/${encodeURIComponent(address)}/holdings`,
    { headers: { accept: 'application/json' } }
  );
  if (response.status === 503) {
    const failure: unknown = await response.json().catch(() => null);
    if (
      typeof failure === 'object' &&
      failure !== null &&
      'error' in failure &&
      failure.error === 'network_not_configured'
    ) {
      throw new NetworkNotConfiguredError(
        'Observation network is not configured',
        'directory_holdings'
      );
    }
    throw new Error('Holdings are unavailable');
  }
  if (!response.ok) {
    throw new Error(`Request failed with status ${String(response.status)}`);
  }
  return walletHoldingsResponseSchema.parse(await response.json());
}
