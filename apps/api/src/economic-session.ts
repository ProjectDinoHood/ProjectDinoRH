import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { isProxy } from 'node:util/types';
import type {
  TrackBEligibilitySessionContext,
  TrackBPlanSessionContext
} from '@project-dino/contracts';

export const economicEligibilityCookieName = '__Host-dino-eligibility';
export const economicPlanCookieName = '__Host-dino-plan';
export const localEconomicEligibilityCookieName = 'dino-local-eligibility';
export const localEconomicPlanCookieName = 'dino-local-plan';
export const economicTabSessionHeaderName = 'x-dino-tab-session';

const tokenBytes = 32;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const bytes32Pattern = /^0x[a-fA-F0-9]{64}$/;
const walletPattern = /^0x[a-fA-F0-9]{40}$/;
const maximumCookieHeaderLength = 8_192;
const maximumOriginLength = 2_048;
const maximumInputDepth = 6;
const maximumInputProperties = 24;
const defaultMaximumSessions = 10_000;
const maximumConfiguredSessions = 100_000;
const secureCookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const localCookieAttributes = 'Path=/; HttpOnly; SameSite=Strict';

export type EconomicSessionErrorCode =
  | 'invalid_request'
  | 'csrf_rejected'
  | 'session_not_found'
  | 'session_unavailable';

export class EconomicSessionAccessError extends Error {
  readonly code: EconomicSessionErrorCode;

  constructor(code: EconomicSessionErrorCode) {
    super(code);
    this.name = 'EconomicSessionAccessError';
    this.code = code;
  }
}

export type EconomicSessionRandomBytes = (size: number) => Uint8Array;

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

export type EconomicSessionManagerOptions = Readonly<{
  origin: string;
  eligibilityTtlSeconds: number;
  planStatusTtlSeconds: number;
  clock: () => Date;
  randomBytes?: EconomicSessionRandomBytes;
  maximumSessions?: number;
}>;

export type EconomicEligibilitySessionCreation = Readonly<{
  context: TrackBEligibilitySessionContext;
  setCookieHeader: string;
  tabSessionToken: string;
  expiresAt: string;
}>;

export type EconomicPlanSessionBinding = Readonly<{
  context: TrackBPlanSessionContext;
  setCookieHeader: string;
  expiresAt: string;
}>;

export type EconomicPlanSessionDeletion = Readonly<{
  deleted: true;
  setCookieHeader: string;
}>;

export type EconomicSessionSize = Readonly<{
  eligibility: number;
  plans: number;
  total: number;
}>;

export interface EconomicSessionManager {
  createEligibility(
    input: Readonly<{ origin: string }>
  ): EconomicEligibilitySessionCreation;
  resolveEligibility(
    access: EconomicSessionAccess
  ): TrackBEligibilitySessionContext;
  bindPlan(
    binding: EconomicPlanBinding,
    access: EconomicSessionAccess
  ): EconomicPlanSessionBinding;
  resolvePlan(
    planId: string,
    access: EconomicSessionAccess
  ): TrackBPlanSessionContext;
  deletePlan(
    planId: string,
    access: EconomicSessionAccess
  ): EconomicPlanSessionDeletion;
  prune(): number;
  size(): EconomicSessionSize;
}

type EligibilityRecord = Readonly<{
  browserSessionRef: `0x${string}`;
  tokenHash: string;
  tabTokenHash: string;
  createdAt: number;
  expiresAt: number;
}>;

type PlanRecord = Readonly<{
  browserSessionRef: `0x${string}`;
  planSessionRef: `0x${string}`;
  planTokenHash: string;
  browserTokenHash: string;
  tabTokenHash: string;
  planId: string;
  wallet: string;
  chainId: number;
  action: 'swap';
  createdAt: number;
  expiresAt: number;
}>;

function fail(code: EconomicSessionErrorCode): never {
  throw new EconomicSessionAccessError(code);
}

function inspectPlainInput(
  value: unknown,
  depth: number,
  active: WeakSet<object>,
  state: { properties: number }
): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'undefined' ||
    typeof value === 'function'
  ) {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) fail('invalid_request');
    return;
  }
  if (
    typeof value !== 'object' ||
    depth > maximumInputDepth ||
    isProxy(value) ||
    active.has(value)
  ) {
    fail('invalid_request');
  }
  const isArray = Array.isArray(value);
  let prototype: object | null;
  let keys: PropertyKey[];
  try {
    prototype = Reflect.getPrototypeOf(value);
    keys = Reflect.ownKeys(value);
  } catch {
    fail('invalid_request');
  }
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null)
  ) {
    fail('invalid_request');
  }
  active.add(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) fail('invalid_request');
  for (const key of keys) {
    if (typeof key === 'symbol') fail('invalid_request');
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    } catch {
      fail('invalid_request');
    }
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) fail('invalid_request');
    } else {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  }
  active.delete(value);
}

function strictRecord(
  input: unknown,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = []
): Record<string, unknown> {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    fail('invalid_request');
  }
  const keys = Object.keys(input);
  if (
    keys.length < requiredKeys.length ||
    keys.length > requiredKeys.length + optionalKeys.length ||
    requiredKeys.some((key) => !keys.includes(key)) ||
    keys.some(
      (key) => !requiredKeys.includes(key) && !optionalKeys.includes(key)
    )
  ) {
    fail('invalid_request');
  }
  return input as Record<string, unknown>;
}

function parseConfiguredOrigin(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximumOriginLength
  ) {
    fail('invalid_request');
  }
  try {
    const parsed = new URL(value);
    if (
      parsed.origin !== value ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      !['http:', 'https:'].includes(parsed.protocol)
    ) {
      fail('invalid_request');
    }
  } catch (error) {
    if (error instanceof EconomicSessionAccessError) throw error;
    fail('invalid_request');
  }
  return value;
}

function cookieConfiguration(origin: string): Readonly<{
  eligibilityName: string;
  planName: string;
  attributes: string;
}> {
  const parsed = new URL(origin);
  if (parsed.protocol === 'https:') {
    return Object.freeze({
      eligibilityName: economicEligibilityCookieName,
      planName: economicPlanCookieName,
      attributes: secureCookieAttributes
    });
  }
  if (
    parsed.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  ) {
    return Object.freeze({
      eligibilityName: localEconomicEligibilityCookieName,
      planName: localEconomicPlanCookieName,
      attributes: localCookieAttributes
    });
  }
  fail('invalid_request');
}

function parseTtl(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail('invalid_request');
  }
  return value;
}

function parseMaximumSessions(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 2 ||
    value > maximumConfiguredSessions
  ) {
    fail('invalid_request');
  }
  return value;
}

function requireOrigin(input: unknown, configuredOrigin: string): void {
  if (
    typeof input !== 'string' ||
    input.length === 0 ||
    input.length > maximumOriginLength
  ) {
    fail('invalid_request');
  }
  if (input !== configuredOrigin) fail('csrf_rejected');
}

function parseAccess(
  input: unknown,
  configuredOrigin: string
): EconomicSessionAccess {
  const record = strictRecord(
    input,
    ['origin', 'cookieHeader'],
    ['tabSessionToken']
  );
  requireOrigin(record.origin, configuredOrigin);
  if (
    record.cookieHeader !== undefined &&
    typeof record.cookieHeader !== 'string'
  ) {
    fail('invalid_request');
  }
  if (
    record.tabSessionToken !== undefined &&
    (typeof record.tabSessionToken !== 'string' ||
      !tokenPattern.test(record.tabSessionToken))
  ) {
    fail('invalid_request');
  }
  return {
    origin: configuredOrigin,
    cookieHeader: record.cookieHeader,
    tabSessionToken: record.tabSessionToken
  };
}

function parseBinding(input: unknown): EconomicPlanBinding {
  const record = strictRecord(input, ['planId', 'wallet', 'chainId', 'action']);
  if (
    typeof record.planId !== 'string' ||
    !bytes32Pattern.test(record.planId) ||
    typeof record.wallet !== 'string' ||
    !walletPattern.test(record.wallet) ||
    typeof record.chainId !== 'number' ||
    !Number.isSafeInteger(record.chainId) ||
    record.chainId <= 0 ||
    record.action !== 'swap'
  ) {
    fail('invalid_request');
  }
  return Object.freeze({
    planId: record.planId.toLowerCase(),
    wallet: record.wallet.toLowerCase(),
    chainId: record.chainId,
    action: 'swap' as const
  });
}

function parsePlanId(input: unknown): string {
  if (typeof input !== 'string' || !bytes32Pattern.test(input)) {
    fail('invalid_request');
  }
  return input.toLowerCase();
}

function parseCookies(header: string | undefined): ReadonlyMap<string, string> {
  if (header === undefined || header === '') fail('session_not_found');
  if (header.length > maximumCookieHeaderLength) fail('invalid_request');
  const values = new Map<string, string>();
  const parts = header.split(';');
  if (parts.length > 64) fail('invalid_request');
  for (const part of parts) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf('=');
    if (separator <= 0) fail('invalid_request');
    const name = trimmed.slice(0, separator);
    const value = trimmed.slice(separator + 1);
    if (
      !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) ||
      !/^[\x21-\x3A\x3C-\x7E]*$/.test(value) ||
      values.has(name)
    ) {
      fail('invalid_request');
    }
    values.set(name, value);
  }
  return values;
}

function readToken(access: EconomicSessionAccess, name: string): string {
  const value = parseCookies(access.cookieHeader).get(name);
  if (value === undefined) fail('session_not_found');
  if (!tokenPattern.test(value)) fail('invalid_request');
  return value;
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'ascii').digest('hex');
}

function sessionRef(domain: string, hash: string): `0x${string}` {
  return `0x${createHash('sha256')
    .update(domain, 'ascii')
    .update('\0', 'ascii')
    .update(hash, 'ascii')
    .digest('hex')}`;
}

function setCookie(
  name: string,
  token: string,
  ttlSeconds: number,
  attributes: string
): string {
  return `${name}=${token}; Max-Age=${ttlSeconds}; ${attributes}`;
}

function clearCookie(name: string, attributes: string): string {
  return `${name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; ${attributes}`;
}

function eligibilityContext(
  record: EligibilityRecord
): TrackBEligibilitySessionContext {
  return Object.freeze({
    browserSessionRef: record.browserSessionRef,
    csrfVerified: true as const
  });
}

function planContext(record: PlanRecord): TrackBPlanSessionContext {
  return Object.freeze({
    browserSessionRef: record.browserSessionRef,
    planSessionRef: record.planSessionRef,
    csrfVerified: true as const
  });
}

export function createEconomicSessionManager(
  options: EconomicSessionManagerOptions
): EconomicSessionManager {
  if (typeof options !== 'object' || options === null || isProxy(options)) {
    fail('invalid_request');
  }
  const parsedOptions = strictRecord(options, [
    'origin',
    'eligibilityTtlSeconds',
    'planStatusTtlSeconds',
    'clock',
    ...(Object.hasOwn(options, 'randomBytes') ? ['randomBytes'] : []),
    ...(Object.hasOwn(options, 'maximumSessions') ? ['maximumSessions'] : [])
  ]);
  const configuredOrigin = parseConfiguredOrigin(parsedOptions.origin);
  const cookies = cookieConfiguration(configuredOrigin);
  const eligibilityTtlSeconds = parseTtl(
    parsedOptions.eligibilityTtlSeconds,
    30,
    3_600
  );
  const planStatusTtlSeconds = parseTtl(
    parsedOptions.planStatusTtlSeconds,
    60,
    86_400
  );
  if (typeof parsedOptions.clock !== 'function') fail('invalid_request');
  const clock = parsedOptions.clock as () => Date;
  if (
    parsedOptions.randomBytes !== undefined &&
    typeof parsedOptions.randomBytes !== 'function'
  ) {
    fail('invalid_request');
  }
  const randomBytes =
    (parsedOptions.randomBytes as EconomicSessionRandomBytes | undefined) ??
    ((size: number) => nodeRandomBytes(size));
  const maximumSessions = parseMaximumSessions(
    parsedOptions.maximumSessions ?? defaultMaximumSessions
  );
  const eligibility = new Map<string, EligibilityRecord>();
  const plans = new Map<string, PlanRecord>();
  let lastNow: number | undefined;

  function now(): number {
    let sampled: number;
    try {
      const value = clock();
      if (!(value instanceof Date)) fail('session_unavailable');
      sampled = value.getTime();
    } catch (error) {
      if (error instanceof EconomicSessionAccessError) throw error;
      fail('session_unavailable');
    }
    if (!Number.isFinite(sampled)) fail('session_unavailable');
    const monotonic =
      lastNow === undefined ? sampled : Math.max(lastNow, sampled);
    lastNow = monotonic;
    return monotonic;
  }

  function pruneAt(timestamp: number): number {
    let deleted = 0;
    for (const [hash, record] of eligibility) {
      if (record.expiresAt <= timestamp) {
        eligibility.delete(hash);
        deleted += 1;
      }
    }
    for (const [hash, record] of plans) {
      if (record.expiresAt <= timestamp) {
        plans.delete(hash);
        deleted += 1;
      }
    }
    return deleted;
  }

  function sampleToken(excludedHashes: ReadonlySet<string> = new Set()): {
    token: string;
    hash: string;
  } {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let bytes: Uint8Array;
      try {
        bytes = randomBytes(tokenBytes);
      } catch {
        fail('session_unavailable');
      }
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== tokenBytes) {
        fail('session_unavailable');
      }
      const token = Buffer.from(bytes).toString('base64url');
      const hash = tokenHash(token);
      if (
        !excludedHashes.has(hash) &&
        !eligibility.has(hash) &&
        !plans.has(hash)
      ) {
        return { token, hash };
      }
    }
    fail('session_unavailable');
  }

  function ensureCapacity(timestamp: number): void {
    pruneAt(timestamp);
    if (eligibility.size + plans.size >= maximumSessions) {
      fail('session_unavailable');
    }
  }

  function activeEligibility(
    accessInput: unknown,
    timestamp: number
  ): { record: EligibilityRecord; hash: string } {
    const access = parseAccess(accessInput, configuredOrigin);
    const hash = tokenHash(readToken(access, cookies.eligibilityName));
    const record = eligibility.get(hash);
    const tabHash =
      access.tabSessionToken === undefined
        ? undefined
        : tokenHash(access.tabSessionToken);
    if (
      !record ||
      record.expiresAt <= timestamp ||
      tabHash !== record.tabTokenHash
    ) {
      if (record) eligibility.delete(hash);
      fail('session_not_found');
    }
    return { record, hash };
  }

  function activePlan(
    planIdInput: unknown,
    accessInput: unknown,
    timestamp: number
  ): { record: PlanRecord; hash: string } {
    const planId = parsePlanId(planIdInput);
    const access = parseAccess(accessInput, configuredOrigin);
    const hash = tokenHash(readToken(access, cookies.planName));
    const record = plans.get(hash);
    const tabHash =
      access.tabSessionToken === undefined
        ? undefined
        : tokenHash(access.tabSessionToken);
    if (
      !record ||
      record.expiresAt <= timestamp ||
      record.planId !== planId ||
      tabHash !== record.tabTokenHash
    ) {
      if (record?.expiresAt !== undefined && record.expiresAt <= timestamp) {
        plans.delete(hash);
      }
      fail('session_not_found');
    }
    return { record, hash };
  }

  return Object.freeze({
    createEligibility(input: Readonly<{ origin: string }>) {
      const parsed = strictRecord(input, ['origin']);
      requireOrigin(parsed.origin, configuredOrigin);
      const timestamp = now();
      ensureCapacity(timestamp);
      const token = sampleToken();
      const tabToken = sampleToken(new Set([token.hash]));
      const record: EligibilityRecord = Object.freeze({
        browserSessionRef: sessionRef(
          'dino:eligibility-session:v1',
          token.hash
        ),
        tokenHash: token.hash,
        tabTokenHash: tabToken.hash,
        createdAt: timestamp,
        expiresAt: timestamp + eligibilityTtlSeconds * 1_000
      });
      eligibility.set(token.hash, record);
      return Object.freeze({
        context: eligibilityContext(record),
        setCookieHeader: setCookie(
          cookies.eligibilityName,
          token.token,
          eligibilityTtlSeconds,
          cookies.attributes
        ),
        tabSessionToken: tabToken.token,
        expiresAt: new Date(record.expiresAt).toISOString()
      });
    },
    resolveEligibility(access: EconomicSessionAccess) {
      const timestamp = now();
      pruneAt(timestamp);
      return eligibilityContext(activeEligibility(access, timestamp).record);
    },
    bindPlan(bindingInput: EconomicPlanBinding, access: EconomicSessionAccess) {
      const binding = parseBinding(bindingInput);
      const timestamp = now();
      ensureCapacity(timestamp);
      const browser = activeEligibility(access, timestamp);
      for (const record of plans.values()) {
        if (record.planId === binding.planId) fail('session_not_found');
      }
      const token = sampleToken();
      const planSessionRef = sessionRef('dino:plan-session:v1', token.hash);
      if (planSessionRef === browser.record.browserSessionRef) {
        fail('session_unavailable');
      }
      const record: PlanRecord = Object.freeze({
        browserSessionRef: browser.record.browserSessionRef,
        planSessionRef,
        planTokenHash: token.hash,
        browserTokenHash: browser.hash,
        tabTokenHash: browser.record.tabTokenHash,
        planId: binding.planId,
        wallet: binding.wallet,
        chainId: binding.chainId,
        action: binding.action,
        createdAt: timestamp,
        expiresAt: timestamp + planStatusTtlSeconds * 1_000
      });
      plans.set(token.hash, record);
      return Object.freeze({
        context: planContext(record),
        setCookieHeader: setCookie(
          cookies.planName,
          token.token,
          planStatusTtlSeconds,
          cookies.attributes
        ),
        expiresAt: new Date(record.expiresAt).toISOString()
      });
    },
    resolvePlan(planId: string, access: EconomicSessionAccess) {
      const timestamp = now();
      pruneAt(timestamp);
      return planContext(activePlan(planId, access, timestamp).record);
    },
    deletePlan(planId: string, access: EconomicSessionAccess) {
      const timestamp = now();
      pruneAt(timestamp);
      const active = activePlan(planId, access, timestamp);
      plans.delete(active.hash);
      return Object.freeze({
        deleted: true as const,
        setCookieHeader: clearCookie(cookies.planName, cookies.attributes)
      });
    },
    prune() {
      return pruneAt(now());
    },
    size() {
      return Object.freeze({
        eligibility: eligibility.size,
        plans: plans.size,
        total: eligibility.size + plans.size
      });
    }
  });
}
