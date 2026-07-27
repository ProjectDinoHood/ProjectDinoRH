import { describe, expect, it } from 'vitest';
import {
  alertAcknowledgementRequestSchema,
  auditEventSchema,
  operationsActorReferenceSchema,
  operationsSecurityPolicySchema
} from './operations-security.js';

const requestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';

describe('operations security contracts', () => {
  it('accepts only opaque operator references', () => {
    expect(
      operationsActorReferenceSchema.parse(
        'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a'
      )
    ).toContain('ops:');
    expect(() =>
      operationsActorReferenceSchema.parse('alice@example.com')
    ).toThrow();
  });

  it('accepts one bounded acknowledgement command', () => {
    expect(
      alertAcknowledgementRequestSchema.parse({
        requestId,
        expectedVersion: 0,
        reasonFamily: 'investigation_started'
      })
    ).toMatchObject({ requestId, expectedVersion: 0 });
  });

  it('rejects reserved UUID request identifiers', () => {
    for (const reservedRequestId of [
      '00000000-0000-0000-0000-000000000000',
      'ffffffff-ffff-ffff-ffff-ffffffffffff',
      'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF'
    ]) {
      expect(
        alertAcknowledgementRequestSchema.safeParse({
          requestId: reservedRequestId,
          expectedVersion: 0,
          reasonFamily: 'investigation_started'
        }).success
      ).toBe(false);
    }
  });

  it('rejects extra, free-form, and unsafe fields', () => {
    expect(() =>
      alertAcknowledgementRequestSchema.parse({
        requestId,
        expectedVersion: 0,
        reasonFamily: 'investigation_started',
        note: 'private detail'
      })
    ).toThrow();
  });

  it('requires complete version-1 audit events', () => {
    expect(() =>
      auditEventSchema.parse({
        schemaVersion: 1,
        id: `audit:${requestId}`,
        action: 'alert.acknowledged'
      })
    ).toThrow();
  });

  it('uses a non-weakening API security policy', () => {
    expect(operationsSecurityPolicySchema.parse({})).toEqual({
      notificationsEnabled: false,
      rateLimit: { maxAttempts: 10, windowSeconds: 60 },
      csp: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    });
  });
});
