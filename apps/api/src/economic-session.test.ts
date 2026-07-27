import { isProxy } from 'node:util/types';
import { describe, expect, it } from 'vitest';
import {
  EconomicSessionAccessError,
  createEconomicSessionManager,
  economicEligibilityCookieName,
  economicPlanCookieName,
  localEconomicEligibilityCookieName,
  localEconomicPlanCookieName,
  type EconomicSessionRandomBytes
} from './economic-session.js';

const origin = 'https://dino.example';
const wallet = `0x${'7'.repeat(40)}`;
const planId = `0x${'a'.repeat(64)}`;

function deterministicRandom(): EconomicSessionRandomBytes {
  let value = 1;
  return (size) => {
    const bytes = new Uint8Array(size);
    bytes.fill(value);
    value += 1;
    return bytes;
  };
}

function cookiePair(setCookieHeader: string): string {
  return setCookieHeader.split(';', 1)[0]!;
}

function tokenFrom(setCookieHeader: string): string {
  return cookiePair(setCookieHeader).split('=', 2)[1]!;
}

function createFixture() {
  let now = Date.parse('2026-07-21T12:00:00.000Z');
  const manager = createEconomicSessionManager({
    origin,
    eligibilityTtlSeconds: 60,
    planStatusTtlSeconds: 120,
    clock: () => new Date(now),
    randomBytes: deterministicRandom(),
    maximumSessions: 8
  });
  return {
    manager,
    setNow(value: string) {
      now = Date.parse(value);
    }
  };
}

const binding = {
  planId,
  wallet,
  chainId: 46_630,
  action: 'swap' as const
};

describe('economic HTTP session boundary', () => {
  it('issues distinct opaque cookies and resolves frozen internal contexts', () => {
    const { manager } = createFixture();
    const eligibility = manager.createEligibility({ origin });

    expect(eligibility.setCookieHeader).toMatch(
      new RegExp(`^${economicEligibilityCookieName}=[A-Za-z0-9_-]{43};`)
    );
    expect(eligibility.setCookieHeader).toContain('Path=/');
    expect(eligibility.setCookieHeader).toContain('Max-Age=60');
    expect(eligibility.setCookieHeader).toContain('Secure');
    expect(eligibility.setCookieHeader).toContain('HttpOnly');
    expect(eligibility.setCookieHeader).toContain('SameSite=Strict');
    expect(eligibility.context.browserSessionRef).toMatch(/^0x[a-f0-9]{64}$/);
    expect(eligibility.context).toEqual({
      browserSessionRef: eligibility.context.browserSessionRef,
      csrfVerified: true
    });
    expect(Object.isFrozen(eligibility.context)).toBe(true);

    const eligibilityCookie = cookiePair(eligibility.setCookieHeader);
    expect(
      manager.resolveEligibility({
        origin,
        cookieHeader: eligibilityCookie,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toEqual(eligibility.context);

    const plan = manager.bindPlan(binding, {
      origin,
      cookieHeader: eligibilityCookie,
      tabSessionToken: eligibility.tabSessionToken
    });
    expect(plan.setCookieHeader).toMatch(
      new RegExp(`^${economicPlanCookieName}=[A-Za-z0-9_-]{43};`)
    );
    expect(plan.setCookieHeader).toContain('Max-Age=120');
    expect(tokenFrom(plan.setCookieHeader)).not.toBe(
      tokenFrom(eligibility.setCookieHeader)
    );
    expect(plan.context.planSessionRef).toMatch(/^0x[a-f0-9]{64}$/);
    expect(plan.context).toEqual({
      browserSessionRef: eligibility.context.browserSessionRef,
      planSessionRef: plan.context.planSessionRef,
      csrfVerified: true
    });
    expect(plan.context.planSessionRef).not.toBe(
      plan.context.browserSessionRef
    );

    const bothCookies = `${eligibilityCookie}; ${cookiePair(plan.setCookieHeader)}`;
    expect(
      manager.resolvePlan(planId, {
        origin,
        cookieHeader: bothCookies,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toEqual(plan.context);
    expect(manager.size()).toEqual({ eligibility: 1, plans: 1, total: 2 });
  });

  it('uses host-only non-secure cookies only for an HTTP loopback origin', () => {
    const loopbackOrigin = 'http://localhost:5180';
    const manager = createEconomicSessionManager({
      origin: loopbackOrigin,
      eligibilityTtlSeconds: 60,
      planStatusTtlSeconds: 120,
      clock: () => new Date('2026-07-21T12:00:00.000Z'),
      randomBytes: deterministicRandom()
    });
    const eligibility = manager.createEligibility({ origin: loopbackOrigin });
    const eligibilityCookie = cookiePair(eligibility.setCookieHeader);

    expect(eligibility.setCookieHeader).toMatch(
      new RegExp(`^${localEconomicEligibilityCookieName}=[A-Za-z0-9_-]{43};`)
    );
    expect(eligibility.setCookieHeader).not.toContain('Secure');
    expect(eligibility.setCookieHeader).toContain(
      'Path=/; HttpOnly; SameSite=Strict'
    );

    const plan = manager.bindPlan(binding, {
      origin: loopbackOrigin,
      cookieHeader: eligibilityCookie,
      tabSessionToken: eligibility.tabSessionToken
    });
    expect(plan.setCookieHeader).toMatch(
      new RegExp(`^${localEconomicPlanCookieName}=[A-Za-z0-9_-]{43};`)
    );

    expect(() =>
      createEconomicSessionManager({
        origin: 'http://app.example.test',
        eligibilityTtlSeconds: 60,
        planStatusTtlSeconds: 120,
        clock: () => new Date(),
        randomBytes: deterministicRandom()
      })
    ).toThrowError(expect.objectContaining({ code: 'invalid_request' }));
  });

  it('rejects plan access from another tab even when the browser shares its cookies', () => {
    const { manager } = createFixture();
    const eligibility = manager.createEligibility({ origin });
    const eligibilityCookie = cookiePair(eligibility.setCookieHeader);
    const sameTabAccess = {
      origin,
      cookieHeader: eligibilityCookie,
      tabSessionToken: eligibility.tabSessionToken
    };
    const plan = manager.bindPlan(binding, sameTabAccess);
    const sharedCookies = `${eligibilityCookie}; ${cookiePair(plan.setCookieHeader)}`;

    expect(
      manager.resolvePlan(planId, {
        origin,
        cookieHeader: sharedCookies,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toEqual(plan.context);
    expect(() =>
      manager.resolvePlan(planId, {
        origin,
        cookieHeader: sharedCookies,
        tabSessionToken: undefined
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
    expect(() =>
      manager.deletePlan(planId, {
        origin,
        cookieHeader: sharedCookies,
        tabSessionToken: 'z'.repeat(43)
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
  });

  it('fails closed on origin, browser-session, path binding, and expiry mismatches', () => {
    const first = createFixture();
    const firstEligibility = first.manager.createEligibility({ origin });
    const firstCookie = cookiePair(firstEligibility.setCookieHeader);
    const firstPlan = first.manager.bindPlan(binding, {
      origin,
      cookieHeader: firstCookie,
      tabSessionToken: firstEligibility.tabSessionToken
    });
    const firstPlanCookie = cookiePair(firstPlan.setCookieHeader);

    const secondEligibility = first.manager.createEligibility({ origin });
    const secondCookie = cookiePair(secondEligibility.setCookieHeader);
    const secondPlanId = `0x${'b'.repeat(64)}`;
    expect(() =>
      first.manager.bindPlan(binding, {
        origin,
        cookieHeader: secondCookie,
        tabSessionToken: secondEligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
    const secondPlan = first.manager.bindPlan(
      { ...binding, planId: secondPlanId },
      {
        origin,
        cookieHeader: secondCookie,
        tabSessionToken: secondEligibility.tabSessionToken
      }
    );

    expect(() =>
      first.manager.resolveEligibility({
        origin: 'https://attacker.example',
        cookieHeader: firstCookie,
        tabSessionToken: firstEligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'csrf_rejected' }));
    expect(() =>
      first.manager.resolvePlan(planId, {
        origin,
        cookieHeader: cookiePair(secondPlan.setCookieHeader),
        tabSessionToken: secondEligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));

    expect(() =>
      first.manager.resolvePlan(`0x${'c'.repeat(64)}`, {
        origin,
        cookieHeader: firstPlanCookie,
        tabSessionToken: firstEligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
    expect(() =>
      first.manager.bindPlan(
        { ...binding, planId: `0x${'d'.repeat(64)}`, action: 'wrap' } as never,
        {
          origin,
          cookieHeader: firstCookie,
          tabSessionToken: firstEligibility.tabSessionToken
        }
      )
    ).toThrowError(expect.objectContaining({ code: 'invalid_request' }));

    first.setNow('2026-07-21T12:02:01.000Z');
    expect(() =>
      first.manager.resolvePlan(planId, {
        origin,
        cookieHeader: `${firstCookie}; ${firstPlanCookie}`,
        tabSessionToken: firstEligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
    expect(first.manager.size()).toEqual({
      eligibility: 0,
      plans: 0,
      total: 0
    });
  });

  it('uses a monotonic clock, prunes bounded state, and deletes a plan once', () => {
    const fixture = createFixture();
    const eligibility = fixture.manager.createEligibility({ origin });
    const eligibilityCookie = cookiePair(eligibility.setCookieHeader);
    fixture.setNow('2026-07-21T12:00:30.000Z');
    const plan = fixture.manager.bindPlan(binding, {
      origin,
      cookieHeader: eligibilityCookie,
      tabSessionToken: eligibility.tabSessionToken
    });
    const cookies = `${eligibilityCookie}; ${cookiePair(plan.setCookieHeader)}`;

    fixture.setNow('2026-07-21T11:00:00.000Z');
    expect(
      fixture.manager.resolvePlan(planId, {
        origin,
        cookieHeader: cookies,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toEqual(plan.context);

    const deleted = fixture.manager.deletePlan(planId, {
      origin,
      cookieHeader: cookies,
      tabSessionToken: eligibility.tabSessionToken
    });
    expect(deleted.deleted).toBe(true);
    expect(deleted.setCookieHeader).toBe(
      `${economicPlanCookieName}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure; HttpOnly; SameSite=Strict`
    );
    expect(() =>
      fixture.manager.deletePlan(planId, {
        origin,
        cookieHeader: cookies,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));

    fixture.setNow('2026-07-21T12:01:01.000Z');
    expect(fixture.manager.prune()).toBe(1);
    expect(fixture.manager.size()).toEqual({
      eligibility: 0,
      plans: 0,
      total: 0
    });
  });

  it('keeps the distinct plan credential usable only for its bounded status TTL', () => {
    const fixture = createFixture();
    const eligibility = fixture.manager.createEligibility({ origin });
    const plan = fixture.manager.bindPlan(binding, {
      origin,
      cookieHeader: cookiePair(eligibility.setCookieHeader),
      tabSessionToken: eligibility.tabSessionToken
    });
    const planCookie = cookiePair(plan.setCookieHeader);

    fixture.setNow('2026-07-21T12:01:01.000Z');
    expect(() =>
      fixture.manager.resolveEligibility({
        origin,
        cookieHeader: cookiePair(eligibility.setCookieHeader),
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toThrowError(expect.objectContaining({ code: 'session_not_found' }));
    expect(
      fixture.manager.resolvePlan(planId, {
        origin,
        cookieHeader: planCookie,
        tabSessionToken: eligibility.tabSessionToken
      })
    ).toEqual(plan.context);
    expect(fixture.manager.size()).toEqual({
      eligibility: 0,
      plans: 1,
      total: 1
    });
  });

  it('enforces configured TTL and in-memory capacity bounds', () => {
    expect(() =>
      createEconomicSessionManager({
        origin,
        eligibilityTtlSeconds: 29,
        planStatusTtlSeconds: 120,
        clock: () => new Date(),
        randomBytes: deterministicRandom()
      })
    ).toThrowError(expect.objectContaining({ code: 'invalid_request' }));

    const manager = createEconomicSessionManager({
      origin,
      eligibilityTtlSeconds: 60,
      planStatusTtlSeconds: 120,
      clock: () => new Date('2026-07-21T12:00:00.000Z'),
      randomBytes: deterministicRandom(),
      maximumSessions: 2
    });
    manager.createEligibility({ origin });
    manager.createEligibility({ origin });
    expect(() => manager.createEligibility({ origin })).toThrowError(
      expect.objectContaining({ code: 'session_unavailable' })
    );
    expect(manager.size()).toEqual({ eligibility: 2, plans: 0, total: 2 });
  });

  it('rejects hostile, malformed, duplicate, and oversized inputs without access', () => {
    const { manager } = createFixture();
    const eligibility = manager.createEligibility({ origin });
    const cookie = cookiePair(eligibility.setCookieHeader);

    const accessor = {} as { origin: string; cookieHeader: string };
    Object.defineProperty(accessor, 'origin', {
      enumerable: true,
      get() {
        throw new Error('private accessor sentinel');
      }
    });
    Object.defineProperty(accessor, 'cookieHeader', {
      enumerable: true,
      value: cookie
    });
    expect(() => manager.resolveEligibility(accessor)).toThrowError(
      expect.objectContaining({ code: 'invalid_request' })
    );

    const proxy = new Proxy({ origin, cookieHeader: cookie }, {});
    expect(isProxy(proxy)).toBe(true);
    expect(() => manager.resolveEligibility(proxy)).toThrowError(
      expect.objectContaining({ code: 'invalid_request' })
    );

    const cycle: Record<string, unknown> = { origin, cookieHeader: cookie };
    cycle.cycle = cycle;
    expect(() => manager.resolveEligibility(cycle as never)).toThrowError(
      expect.objectContaining({ code: 'invalid_request' })
    );

    for (const cookieHeader of [
      `${cookie}; ${cookie}`,
      `${economicEligibilityCookieName}=not-base64url`,
      `bad cookie=${'x'.repeat(30)}`,
      `unsafe=${'x'.repeat(4)}\n${cookie}`,
      `unrelated=${'x'.repeat(8_193)}`
    ]) {
      expect(() =>
        manager.resolveEligibility({ origin, cookieHeader })
      ).toThrowError(expect.objectContaining({ code: 'invalid_request' }));
    }
    expect(() =>
      manager.resolveEligibility({
        origin,
        cookieHeader: cookie,
        extra: 'not-accepted'
      } as never)
    ).toThrowError(expect.objectContaining({ code: 'invalid_request' }));
  });

  it('never includes raw credentials in contexts or safe loggable errors', () => {
    const { manager } = createFixture();
    const eligibility = manager.createEligibility({ origin });
    const token = tokenFrom(eligibility.setCookieHeader);

    expect(JSON.stringify(eligibility.context)).not.toContain(token);
    let caught: unknown;
    try {
      manager.resolveEligibility({
        origin,
        cookieHeader: `${economicEligibilityCookieName}=${'z'.repeat(43)}`
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EconomicSessionAccessError);
    expect(JSON.stringify(caught)).not.toContain(token);
    expect(String(caught)).toBe(
      'EconomicSessionAccessError: session_not_found'
    );
    expect(Object.keys(manager)).toEqual([
      'createEligibility',
      'resolveEligibility',
      'bindPlan',
      'resolvePlan',
      'deletePlan',
      'prune',
      'size'
    ]);
  });
});
