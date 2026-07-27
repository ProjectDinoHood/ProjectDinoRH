import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PreparedPartnerHandoff } from '@project-dino/contracts';
import {
  canonicalizePartnerCallback,
  createPartnerCallbackSignatureMessage,
  createPartnerHandoffState,
  hashPartnerCallbackPayload,
  transitionPartnerHandoff,
  trustedPartnerCallbackKeySchema,
  verifyAndApplyPartnerCallback,
  type PartnerHandoffState,
  type PartnerHandoffTransition
} from './partner-callback-verifier.js';

const preparedHandoff = {
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  opaqueSessionId: 'session:opaque:1',
  partnerOrigin: 'https://partner.synthetic.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:partner:1',
  issuedAt: '2026-07-15T00:00:00.000Z',
  expiresAt: '2026-07-15T00:15:00.000Z',
  status: 'prepared',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const validCompletedCallback = {
  handoffId: preparedHandoff.handoffId,
  tenantId: preparedHandoff.tenantId,
  partnerId: preparedHandoff.partnerId,
  offeringId: preparedHandoff.offeringId,
  opaqueSessionId: preparedHandoff.opaqueSessionId,
  partnerOrigin: preparedHandoff.partnerOrigin,
  stateTokenHash: preparedHandoff.stateTokenHash,
  callbackNonce: 'nonce:synthetic:1',
  issuedAt: '2026-07-15T00:05:00.000Z',
  expiresAt: preparedHandoff.expiresAt,
  status: 'completed',
  opaquePartnerReference: 'reference:opaque:1'
} as const;

const keyPair = generateKeyPairSync('ed25519');
const trustedKey = {
  keyId: preparedHandoff.callbackKeyId,
  algorithm: 'Ed25519',
  partnerId: preparedHandoff.partnerId,
  partnerOrigin: preparedHandoff.partnerOrigin,
  publicKeyPem: keyPair.publicKey
    .export({ format: 'pem', type: 'spki' })
    .toString(),
  validFrom: preparedHandoff.issuedAt,
  validUntil: '2026-07-15T01:00:00.000Z'
} as const;

const oversizedFractionTimestamp = `2026-07-15T00:00:00.${'1'.repeat(16)}Z`;

function signCallback(
  payload: unknown,
  envelopeOverrides: Record<string, unknown> = {},
  privateKey = keyPair.privateKey
) {
  const hash = hashPartnerCallbackPayload(payload);
  if (!hash.ok) throw new Error('Expected callback hash.');
  const callback = payload as typeof validCompletedCallback;
  const fields = {
    algorithm: 'Ed25519',
    payloadHash: hash.payloadHash,
    signerKeyId: trustedKey.keyId,
    issuedAt: callback.issuedAt,
    expiresAt: callback.expiresAt,
    ...envelopeOverrides
  } as const;
  const message = createPartnerCallbackSignatureMessage(fields);
  if (!message.ok) throw new Error('Expected signature message.');
  return {
    ...fields,
    signature: sign(null, message.message, privateKey).toString('base64'),
    ...envelopeOverrides
  };
}

function callbackInput(
  payload: unknown,
  overrides: Record<string, unknown> = {}
) {
  return {
    payload,
    envelope: signCallback(payload),
    expectedKey: trustedKey,
    expectedHandoffId: preparedHandoff.handoffId,
    expectedTenantId: preparedHandoff.tenantId,
    now: new Date('2026-07-15T00:06:00.000Z'),
    ...overrides
  };
}

function accept(result: PartnerHandoffTransition) {
  if (!result.ok) {
    throw new Error(
      `Expected accepted transition, got ${result.error.family}.`
    );
  }
  expect(result.ok).toBe(true);
  return result;
}

function reject(
  result: PartnerHandoffTransition,
  family: string,
  state?: PartnerHandoffState
) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('Expected rejected transition.');
  expect(result.error).toEqual({ family });
  if (state) expect(result.state).toBe(state);
  return result;
}

function prepare(
  state: PartnerHandoffState = createPartnerHandoffState(),
  handoff: PreparedPartnerHandoff = preparedHandoff,
  now: string = handoff.issuedAt
) {
  return accept(
    transitionPartnerHandoff(state, {
      kind: 'prepare_handoff',
      handoff,
      now
    })
  );
}

function redirect(
  state: PartnerHandoffState,
  redirectedAt = '2026-07-15T00:01:00.000Z'
) {
  return accept(
    transitionPartnerHandoff(state, {
      kind: 'record_redirect',
      handoffId: preparedHandoff.handoffId,
      tenantId: preparedHandoff.tenantId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      stateTokenHash: preparedHandoff.stateTokenHash,
      redirectedAt
    })
  );
}

function expectDeeplyFrozen(value: unknown, seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  expect(Object.isFrozen(value)).toBe(true);
  for (const key of Reflect.ownKeys(value)) {
    expectDeeplyFrozen(Reflect.get(value, key), seen);
  }
}

describe('partner handoff state transitions', () => {
  it('prepares and redirects an active handoff', () => {
    const prepared = transitionPartnerHandoff(createPartnerHandoffState(), {
      kind: 'prepare_handoff',
      handoff: preparedHandoff,
      now: preparedHandoff.issuedAt
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared handoff.');

    const redirected = transitionPartnerHandoff(prepared.state, {
      kind: 'record_redirect',
      handoffId: preparedHandoff.handoffId,
      tenantId: preparedHandoff.tenantId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      stateTokenHash: preparedHandoff.stateTokenHash,
      redirectedAt: '2026-07-15T00:01:00.000Z'
    });
    expect(redirected.ok).toBe(true);
    if (!redirected.ok) throw new Error('Expected redirected handoff.');
    expect(redirected.artifact.status).toBe('redirected');
    expect(redirected.artifact.productionEnabled).toBe(false);
  });

  it('returns stored references for an exact prepared replay', () => {
    const prepared = prepare();
    const replayed = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'prepare_handoff',
        handoff: preparedHandoff,
        now: '2026-07-15T00:02:00.000Z'
      })
    );

    expect(replayed.state).toBe(prepared.state);
    expect(replayed.artifact).toBe(prepared.artifact);
  });

  it('rejects prepare replay after redirect and terminal transitions', () => {
    const prepared = prepare();
    const redirected = redirect(prepared.state);
    const unavailable = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-15T00:02:00.000Z'
      })
    );
    const expired = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        now: preparedHandoff.expiresAt
      })
    );

    for (const later of [redirected, unavailable, expired]) {
      reject(
        transitionPartnerHandoff(later.state, {
          kind: 'prepare_handoff',
          handoff: preparedHandoff,
          now: '2026-07-15T00:02:00.000Z'
        }),
        'invalid_transition',
        later.state
      );
    }
  });

  it('rejects changed prepared identity, origin, hash, key, and window', () => {
    const prepared = prepare();
    const conflicts = [
      {
        handoff: { ...preparedHandoff, tenantId: 'tenant:synthetic:2' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, partnerId: 'partner:synthetic:2' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, offeringId: 'offering:synthetic:2' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, opaqueSessionId: 'session:opaque:2' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: {
          ...preparedHandoff,
          partnerOrigin: 'https://other.synthetic.example'
        },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, stateTokenHash: 'b'.repeat(64) },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, callbackKeyId: 'key:partner:2' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, issuedAt: '2026-07-15T00:01:00.000Z' },
        now: '2026-07-15T00:02:00.000Z'
      },
      {
        handoff: { ...preparedHandoff, expiresAt: '2026-07-15T00:14:00.000Z' },
        now: '2026-07-15T00:02:00.000Z'
      }
    ] as const;

    for (const conflict of conflicts) {
      reject(
        transitionPartnerHandoff(prepared.state, {
          kind: 'prepare_handoff',
          handoff: conflict.handoff,
          now: conflict.now
        }),
        'handoff_identity_conflict',
        prepared.state
      );
    }
  });

  it('enforces the half-open preparation window', () => {
    expect(prepare().artifact.status).toBe('prepared');
    reject(
      transitionPartnerHandoff(createPartnerHandoffState(), {
        kind: 'prepare_handoff',
        handoff: preparedHandoff,
        now: '2026-07-14T23:59:59.999Z'
      }),
      'invalid_input'
    );
    expect(
      prepare(
        createPartnerHandoffState(),
        preparedHandoff,
        '2026-07-15T00:14:59.999Z'
      ).artifact.status
    ).toBe('prepared');
    reject(
      transitionPartnerHandoff(createPartnerHandoffState(), {
        kind: 'prepare_handoff',
        handoff: preparedHandoff,
        now: preparedHandoff.expiresAt
      }),
      'handoff_expired'
    );
  });

  it('rejects invalid redirect identities, times, and source states', () => {
    const empty = createPartnerHandoffState();
    const prepared = prepare();
    const command = {
      kind: 'record_redirect',
      handoffId: preparedHandoff.handoffId,
      tenantId: preparedHandoff.tenantId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      stateTokenHash: preparedHandoff.stateTokenHash,
      redirectedAt: '2026-07-15T00:01:00.000Z'
    } as const;

    reject(
      transitionPartnerHandoff(empty, command),
      'handoff_not_found',
      empty
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        ...command,
        tenantId: 'tenant:synthetic:2'
      }),
      'tenant_access_denied',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        ...command,
        partnerOrigin: 'https://other.synthetic.example'
      }),
      'origin_mismatch',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        ...command,
        stateTokenHash: 'b'.repeat(64)
      }),
      'state_mismatch',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        ...command,
        redirectedAt: '2026-07-14T23:59:59.999Z'
      }),
      'invalid_input',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        ...command,
        redirectedAt: preparedHandoff.expiresAt
      }),
      'handoff_expired',
      prepared.state
    );

    const unavailable = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-15T00:02:00.000Z'
      })
    );
    reject(
      transitionPartnerHandoff(unavailable.state, command),
      'invalid_transition',
      unavailable.state
    );
  });

  it('marks prepared and redirected handoffs unavailable within the active window', () => {
    const prepared = prepare();
    const redirected = redirect(prepared.state);

    for (const source of [prepared.state, redirected.state]) {
      const unavailable = accept(
        transitionPartnerHandoff(source, {
          kind: 'mark_unavailable',
          handoffId: preparedHandoff.handoffId,
          tenantId: preparedHandoff.tenantId,
          unavailableAt: preparedHandoff.issuedAt
        })
      );
      expect(unavailable.artifact).toMatchObject({
        status: 'unavailable',
        unavailableAt: preparedHandoff.issuedAt
      });
    }

    reject(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: 'tenant:synthetic:2',
        unavailableAt: '2026-07-15T00:01:00.000Z'
      }),
      'tenant_access_denied',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-14T23:59:59.999Z'
      }),
      'invalid_input',
      prepared.state
    );
    expect(
      accept(
        transitionPartnerHandoff(prepared.state, {
          kind: 'mark_unavailable',
          handoffId: preparedHandoff.handoffId,
          tenantId: preparedHandoff.tenantId,
          unavailableAt: '2026-07-15T00:14:59.999Z'
        })
      ).artifact.status
    ).toBe('unavailable');
    reject(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: preparedHandoff.expiresAt
      }),
      'handoff_expired',
      prepared.state
    );

    const terminal = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-15T00:01:00.000Z'
      })
    );
    reject(
      transitionPartnerHandoff(terminal.state, {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-15T00:02:00.000Z'
      }),
      'invalid_transition',
      terminal.state
    );
  });

  it('expires prepared and redirected handoffs at or after expiration', () => {
    const prepared = prepare();
    const redirected = redirect(prepared.state);
    for (const [source, now] of [
      [prepared.state, preparedHandoff.expiresAt],
      [redirected.state, '2026-07-15T00:16:00.000Z']
    ] as const) {
      const expired = accept(
        transitionPartnerHandoff(source, {
          kind: 'expire_handoff',
          handoffId: preparedHandoff.handoffId,
          tenantId: preparedHandoff.tenantId,
          now
        })
      );
      expect(expired.artifact).toMatchObject({
        status: 'expired',
        expiredAt: now
      });
    }

    reject(
      transitionPartnerHandoff(prepared.state, {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: 'tenant:synthetic:2',
        now: preparedHandoff.expiresAt
      }),
      'tenant_access_denied',
      prepared.state
    );
    reject(
      transitionPartnerHandoff(prepared.state, {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        now: '2026-07-15T00:14:59.999Z'
      }),
      'invalid_transition',
      prepared.state
    );

    const expired = accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        now: preparedHandoff.expiresAt
      })
    );
    reject(
      transitionPartnerHandoff(expired.state, {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        now: '2026-07-15T00:16:00.000Z'
      }),
      'invalid_transition',
      expired.state
    );
  });

  it('maps unknown command fields only to invalid_input', () => {
    const state = createPartnerHandoffState();
    const commands = [
      {
        kind: 'prepare_handoff',
        handoff: preparedHandoff,
        now: preparedHandoff.issuedAt,
        unexpected: true
      },
      {
        kind: 'record_redirect',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        partnerOrigin: preparedHandoff.partnerOrigin,
        stateTokenHash: preparedHandoff.stateTokenHash,
        redirectedAt: '2026-07-15T00:01:00.000Z',
        unexpected: true
      },
      {
        kind: 'mark_unavailable',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        unavailableAt: '2026-07-15T00:01:00.000Z',
        unexpected: true
      },
      {
        kind: 'expire_handoff',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        now: preparedHandoff.expiresAt,
        unexpected: true
      }
    ] as const;

    for (const command of commands) {
      const result = reject(
        transitionPartnerHandoff(state, command),
        'invalid_input',
        state
      );
      expect(Object.keys(result)).toEqual(['ok', 'state', 'error']);
      expect(Object.keys(result.error)).toEqual(['family']);
    }
  });

  it('contains hostile command and state accessors and proxies', () => {
    const state = createPartnerHandoffState();
    const command = {
      kind: 'prepare_handoff',
      handoff: preparedHandoff,
      now: preparedHandoff.issuedAt
    } as const;
    const cases: Array<{
      state: PartnerHandoffState;
      input: unknown;
      accesses: () => number;
    }> = [];

    for (const throws of [true, false]) {
      let commandGetterCalls = 0;
      const accessorCommand = { ...command };
      Object.defineProperty(accessorCommand, 'kind', {
        enumerable: true,
        get() {
          commandGetterCalls += 1;
          if (throws) throw new Error('hostile command getter');
          return command.kind;
        }
      });
      cases.push({
        state,
        input: accessorCommand,
        accesses: () => commandGetterCalls
      });

      let commandProxyCalls = 0;
      const proxyCommand = new Proxy(command, {
        get(target, property, receiver) {
          commandProxyCalls += 1;
          if (throws) throw new Error('hostile command proxy');
          return Reflect.get(target, property, receiver) as unknown;
        }
      });
      cases.push({
        state,
        input: proxyCommand,
        accesses: () => commandProxyCalls
      });

      let stateGetterCalls = 0;
      const accessorState = {
        handoffs: state.handoffs,
        consumedCallbackNonces: state.consumedCallbackNonces
      } as PartnerHandoffState;
      Object.defineProperty(accessorState, 'handoffs', {
        enumerable: true,
        get() {
          stateGetterCalls += 1;
          if (throws) throw new Error('hostile state getter');
          return state.handoffs;
        }
      });
      cases.push({
        state: accessorState,
        input: command,
        accesses: () => stateGetterCalls
      });

      let stateProxyCalls = 0;
      const proxyState = new Proxy(state, {
        get(target, property, receiver) {
          stateProxyCalls += 1;
          if (throws) throw new Error('hostile state proxy');
          return Reflect.get(target, property, receiver) as unknown;
        }
      });
      cases.push({
        state: proxyState,
        input: command,
        accesses: () => stateProxyCalls
      });
    }

    for (const testCase of cases) {
      let result: PartnerHandoffTransition | undefined;
      expect(() => {
        result = transitionPartnerHandoff(testCase.state, testCase.input);
      }).not.toThrow();
      if (!result) throw new Error('Expected bounded transition failure.');
      reject(result, 'invalid_input', testCase.state);
      expect(testCase.accesses()).toBe(0);
    }
  });

  it('does not freeze or mutate caller-owned commands, state, or handoffs', () => {
    const handoff = { ...preparedHandoff };
    const command = {
      kind: 'prepare_handoff' as const,
      handoff,
      now: preparedHandoff.issuedAt
    };
    const state = { handoffs: {}, consumedCallbackNonces: {} };
    const accepted = accept(transitionPartnerHandoff(state, command));

    expect(Object.isFrozen(command)).toBe(false);
    expect(Object.isFrozen(handoff)).toBe(false);
    expect(Object.isFrozen(state)).toBe(false);
    expect(state).toEqual({ handoffs: {}, consumedCallbackNonces: {} });
    expect(accepted.artifact).not.toBe(handoff);
    expect(accepted.state.handoffs[handoff.handoffId]).toBe(accepted.artifact);

    const frozenHandoff = Object.freeze({
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:frozen'
    });
    const fromFrozen = prepare(
      createPartnerHandoffState(),
      frozenHandoff,
      frozenHandoff.issuedAt
    );
    expect(fromFrozen.artifact).not.toBe(frozenHandoff);
  });

  it('defensively isolates accepted caller-owned state', () => {
    const unchangedHandoff = Object.freeze({
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:unchanged',
      opaqueSessionId: 'session:opaque:unchanged'
    });
    const callerArtifact = {
      ...preparedHandoff,
      partnerId: String(preparedHandoff.partnerId)
    };
    const callerHandoffs = {
      [callerArtifact.handoffId]: callerArtifact,
      [unchangedHandoff.handoffId]: unchangedHandoff
    };
    const callerNonces: Record<string, true> = {
      'nonce:synthetic:used': true
    };
    const callerState = {
      handoffs: callerHandoffs,
      consumedCallbackNonces: callerNonces
    };

    const redirected = redirect(callerState);

    expectDeeplyFrozen(redirected.state);
    expect(redirected.state).not.toBe(callerState);
    expect(redirected.state.handoffs).not.toBe(callerHandoffs);
    expect(redirected.state.consumedCallbackNonces).not.toBe(callerNonces);
    expect(redirected.artifact).not.toBe(callerArtifact);
    expect(redirected.state.handoffs[unchangedHandoff.handoffId]).not.toBe(
      unchangedHandoff
    );

    callerArtifact.partnerId = 'partner:synthetic:mutated';
    callerNonces['nonce:synthetic:later'] = true;
    expect(redirected.artifact.partnerId).toBe(preparedHandoff.partnerId);
    expect(
      redirected.state.consumedCallbackNonces['nonce:synthetic:later']
    ).toBeUndefined();
    expect(Object.isFrozen(callerState)).toBe(false);
    expect(Object.isFrozen(callerHandoffs)).toBe(false);
    expect(Object.isFrozen(callerNonces)).toBe(false);
    expect(Object.isFrozen(callerArtifact)).toBe(false);
  });

  it('fails closed on invalid caller-owned state without retaining private fields', () => {
    const invalidArtifact = {
      ...preparedHandoff,
      privateCallbackSecret: 'must-not-cross-boundary'
    };
    const invalidState = {
      handoffs: { [preparedHandoff.handoffId]: invalidArtifact },
      consumedCallbackNonces: {}
    } as unknown as PartnerHandoffState;

    const result = reject(
      transitionPartnerHandoff(invalidState, {
        kind: 'record_redirect',
        handoffId: preparedHandoff.handoffId,
        tenantId: preparedHandoff.tenantId,
        partnerOrigin: preparedHandoff.partnerOrigin,
        stateTokenHash: preparedHandoff.stateTokenHash,
        redirectedAt: '2026-07-15T00:01:00.000Z'
      }),
      'invalid_input',
      invalidState
    );

    expect(result.state).toBe(invalidState);
    expect(Object.isFrozen(invalidState)).toBe(false);
    expect(invalidArtifact.privateCallbackSecret).toBe(
      'must-not-cross-boundary'
    );
  });

  it('deeply freezes accepted state while preserving unchanged references', () => {
    const initial = createPartnerHandoffState();
    expect(Object.getPrototypeOf(initial.handoffs)).toBeNull();
    expect(Object.getPrototypeOf(initial.consumedCallbackNonces)).toBeNull();
    expectDeeplyFrozen(initial);

    const first = prepare(initial);
    const secondHandoff = {
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:2',
      opaqueSessionId: 'session:opaque:2'
    } as const;
    const second = prepare(first.state, secondHandoff);
    const changed = redirect(second.state);

    expect(changed.state.consumedCallbackNonces).toBe(
      second.state.consumedCallbackNonces
    );
    expect(changed.state.handoffs[secondHandoff.handoffId]).toBe(
      second.state.handoffs[secondHandoff.handoffId]
    );
    expectDeeplyFrozen(first.state);
    expectDeeplyFrozen(second.state);
    expectDeeplyFrozen(changed.state);
    expectDeeplyFrozen(changed.artifact);
  });

  it('never reads prototype properties for special identifiers', () => {
    const state = createPartnerHandoffState();
    const base = {
      kind: 'record_redirect' as const,
      tenantId: preparedHandoff.tenantId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      stateTokenHash: preparedHandoff.stateTokenHash,
      redirectedAt: '2026-07-15T00:01:00.000Z'
    };

    reject(
      transitionPartnerHandoff(state, { ...base, handoffId: 'constructor' }),
      'handoff_not_found',
      state
    );
    reject(
      transitionPartnerHandoff(state, { ...base, handoffId: '__proto__' }),
      'invalid_input',
      state
    );

    const constructorHandoff = {
      ...preparedHandoff,
      handoffId: 'constructor'
    } as const;
    const prepared = prepare(state, constructorHandoff);
    expect(Object.hasOwn(prepared.state.handoffs, 'constructor')).toBe(true);
  });
});

describe('partner callback crypto helpers', () => {
  it('canonicalizes only a strict callback payload and hashes it', () => {
    const reordered = {
      ...validCompletedCallback,
      handoffId: validCompletedCallback.handoffId
    };
    const reverseOrdered = Object.fromEntries(
      Object.entries(validCompletedCallback).reverse()
    );
    const canonical = canonicalizePartnerCallback(reordered);
    const reorderedCanonical = canonicalizePartnerCallback(reverseOrdered);
    const hash = hashPartnerCallbackPayload(reordered);
    const reorderedHash = hashPartnerCallbackPayload(reverseOrdered);
    expect(canonical.ok).toBe(true);
    expect(reorderedCanonical.ok).toBe(true);
    expect(hash.ok).toBe(true);
    expect(reorderedHash.ok).toBe(true);
    if (
      !canonical.ok ||
      !reorderedCanonical.ok ||
      !hash.ok ||
      !reorderedHash.ok
    ) {
      throw new Error('Expected helper success.');
    }
    expect(reorderedCanonical.canonicalPayload).toBe(
      canonical.canonicalPayload
    );
    expect(reorderedHash.payloadHash).toBe(hash.payloadHash);
    expect(hash.payloadHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('redacts prohibited helper input', () => {
    const symbolKey = Symbol('private');
    const withSymbol = { ...validCompletedCallback } as Record<
      PropertyKey,
      unknown
    >;
    withSymbol[symbolKey] = 'must-not-cross-boundary';

    class CallbackPayload {}

    for (const input of [
      { ...validCompletedCallback, name: 'Private Person' },
      Object.assign(Object.create({ inherited: true }), validCompletedCallback),
      { ...validCompletedCallback, opaquePartnerReference: undefined },
      { ...validCompletedCallback, opaquePartnerReference: Symbol('private') },
      { ...validCompletedCallback, opaquePartnerReference: Number.NaN },
      {
        ...validCompletedCallback,
        opaquePartnerReference: Number.POSITIVE_INFINITY
      },
      withSymbol,
      Object.assign(new CallbackPayload(), validCompletedCallback)
    ]) {
      expect(canonicalizePartnerCallback(input)).toEqual({
        ok: false,
        error: { family: 'invalid_input' }
      });
      expect(hashPartnerCallbackPayload(input)).toEqual({
        ok: false,
        error: { family: 'invalid_input' }
      });
    }
  });

  it('creates the exact domain-separated signature message', () => {
    const fields = {
      algorithm: 'Ed25519',
      payloadHash: 'b'.repeat(64),
      signerKeyId: 'key:partner:1',
      issuedAt: validCompletedCallback.issuedAt,
      expiresAt: validCompletedCallback.expiresAt
    } as const;

    const result = createPartnerCallbackSignatureMessage(fields);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected signature message success.');
    expect(result.message).toEqual(
      Buffer.from(
        `PROJECT-DINO-PARTNER-CALLBACK-V1\nEd25519\n${fields.payloadHash}\n${fields.signerKeyId}\n${fields.issuedAt}\n${fields.expiresAt}`,
        'utf8'
      )
    );
  });

  it('redacts invalid signature message input', () => {
    const fields = {
      algorithm: 'Ed25519',
      payloadHash: 'b'.repeat(64),
      signerKeyId: 'key:partner:1',
      issuedAt: validCompletedCallback.issuedAt,
      expiresAt: validCompletedCallback.expiresAt
    } as const;

    for (const input of [
      { ...fields, signature: 'c2lnbmF0dXJl' },
      { ...fields, name: 'Private Person' },
      { ...fields, unknown: true }
    ]) {
      expect(createPartnerCallbackSignatureMessage(input)).toEqual({
        ok: false,
        error: { family: 'invalid_input' }
      });
    }
  });

  it('accepts only a strict trusted key with a bounded SPKI PEM', () => {
    const trustedKey = {
      keyId: 'key:partner:1',
      algorithm: 'Ed25519',
      partnerId: preparedHandoff.partnerId,
      partnerOrigin: preparedHandoff.partnerOrigin,
      publicKeyPem:
        '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n-----END PUBLIC KEY-----\n',
      validFrom: preparedHandoff.issuedAt,
      validUntil: preparedHandoff.expiresAt
    } as const;

    expect(trustedPartnerCallbackKeySchema.safeParse(trustedKey).success).toBe(
      true
    );
    expect(
      trustedPartnerCallbackKeySchema.safeParse({
        ...trustedKey,
        privateKeyPem: 'must-not-cross-boundary'
      }).success
    ).toBe(false);
    expect(
      trustedPartnerCallbackKeySchema.safeParse({
        ...trustedKey,
        publicKeyPem: 'not-an-spki-pem'
      }).success
    ).toBe(false);
  });

  it('bounds every trusted partner key timestamp', () => {
    for (const field of ['validFrom', 'validUntil', 'revokedAt'] as const) {
      expect(
        trustedPartnerCallbackKeySchema.safeParse({
          ...trustedKey,
          [field]: oversizedFractionTimestamp
        }).success
      ).toBe(false);
    }
  });
});

describe('verified partner callback application', () => {
  function redirectedState() {
    return redirect(prepare().state).state;
  }

  function prepareAndRedirect(
    state: PartnerHandoffState,
    handoff: PreparedPartnerHandoff
  ) {
    const prepared = prepare(state, handoff);
    return accept(
      transitionPartnerHandoff(prepared.state, {
        kind: 'record_redirect',
        handoffId: handoff.handoffId,
        tenantId: handoff.tenantId,
        partnerOrigin: handoff.partnerOrigin,
        stateTokenHash: handoff.stateTokenHash,
        redirectedAt: '2026-07-15T00:01:00.000Z'
      })
    );
  }

  function callbackFor(
    handoff: PreparedPartnerHandoff,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      ...validCompletedCallback,
      handoffId: handoff.handoffId,
      tenantId: handoff.tenantId,
      partnerId: handoff.partnerId,
      offeringId: handoff.offeringId,
      opaqueSessionId: handoff.opaqueSessionId,
      partnerOrigin: handoff.partnerOrigin,
      stateTokenHash: handoff.stateTokenHash,
      expiresAt: handoff.expiresAt,
      ...overrides
    };
  }

  function keyFor(
    handoff: PreparedPartnerHandoff,
    publicKeyPem = trustedKey.publicKeyPem,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      ...trustedKey,
      keyId: handoff.callbackKeyId,
      partnerId: handoff.partnerId,
      partnerOrigin: handoff.partnerOrigin,
      publicKeyPem,
      ...overrides
    };
  }

  function rejectCallback(
    state: PartnerHandoffState,
    input: Record<string, unknown>,
    family: string
  ) {
    const result = reject(
      verifyAndApplyPartnerCallback(state, input),
      family,
      state
    );
    const exposed = JSON.stringify(result);
    expect(Object.keys(result)).toEqual(['ok', 'state', 'error']);
    expect(Object.keys(result.error)).toEqual(['family']);
    expect(exposed).not.toContain('Zod');
    expect(exposed).not.toContain('issues');
    expect(exposed).not.toContain('PRIVATE KEY');
    expect(exposed).not.toContain('privateCallbackSecret');
    expect(exposed).not.toContain('raw-state-token-secret');
    expect(exposed).not.toContain('partner rejection reason');
    const envelope = input.envelope as { signature?: unknown } | undefined;
    if (typeof envelope?.signature === 'string' && envelope.signature) {
      expect(exposed).not.toContain(envelope.signature);
    }
    const expectedKey = input.expectedKey as
      { publicKeyPem?: unknown } | undefined;
    if (
      typeof expectedKey?.publicKeyPem === 'string' &&
      expectedKey.publicKeyPem
    ) {
      expect(exposed).not.toContain(expectedKey.publicKeyPem);
    }
    return result;
  }

  it('applies completed callback', () => {
    const result = accept(
      verifyAndApplyPartnerCallback(
        redirectedState(),
        callbackInput(validCompletedCallback)
      )
    );
    if (result.artifact.status !== 'completed') {
      throw new Error('Expected completed callback artifact.');
    }

    expect(result.artifact).toEqual({
      ...preparedHandoff,
      status: 'completed',
      redirectedAt: '2026-07-15T00:01:00.000Z',
      callbackNonce: validCompletedCallback.callbackNonce,
      callbackIssuedAt: validCompletedCallback.issuedAt,
      callbackExpiresAt: validCompletedCallback.expiresAt,
      payloadHash: result.artifact.payloadHash,
      signerKeyId: trustedKey.keyId,
      opaquePartnerReference: validCompletedCallback.opaquePartnerReference
    });
    expect(result.artifact.payloadHash).toBe(
      signCallback(validCompletedCallback).payloadHash
    );
    expect(result.state.handoffs[preparedHandoff.handoffId]).toBe(
      result.artifact
    );
    expect(JSON.stringify(result)).not.toContain('signature');
    expect(JSON.stringify(result)).not.toContain('PUBLIC KEY');
    expectDeeplyFrozen(result.state);
    expectDeeplyFrozen(result.artifact);
  });

  it('applies declined callback', () => {
    const payload: Record<string, unknown> = {
      ...validCompletedCallback,
      status: 'declined'
    };
    delete payload.opaquePartnerReference;

    const result = accept(
      verifyAndApplyPartnerCallback(redirectedState(), callbackInput(payload))
    );

    expect(result.artifact.status).toBe('declined');
    expect(result.artifact).not.toHaveProperty('opaquePartnerReference');
    expect(result.artifact).not.toHaveProperty('reason');
  });

  it('applies cancelled callback', () => {
    const payload: Record<string, unknown> = {
      ...validCompletedCallback,
      status: 'cancelled'
    };
    delete payload.opaquePartnerReference;

    const result = accept(
      verifyAndApplyPartnerCallback(redirectedState(), callbackInput(payload))
    );

    expect(result.artifact.status).toBe('cancelled');
    expect(result.artifact).not.toHaveProperty('opaquePartnerReference');
    expect(result.artifact).not.toHaveProperty('reason');
  });

  it('rejects independently trusted handoff and tenant mismatches before lookup', () => {
    const state = createPartnerHandoffState();
    for (const overrides of [
      { expectedHandoffId: 'handoff:synthetic:missing' },
      { expectedTenantId: 'tenant:synthetic:missing' }
    ]) {
      rejectCallback(
        state,
        callbackInput(validCompletedCallback, overrides),
        'callback_identity_mismatch'
      );
    }
  });

  it('rejects signed identity, origin, state, and callback key tampering', () => {
    const state = redirectedState();
    const payloadCases = [
      [{ partnerId: 'partner:synthetic:other' }, 'callback_identity_mismatch'],
      [
        { offeringId: 'offering:synthetic:other' },
        'callback_identity_mismatch'
      ],
      [
        { opaqueSessionId: 'session:opaque:other' },
        'callback_identity_mismatch'
      ],
      [{ partnerOrigin: 'https://other.synthetic.example' }, 'origin_mismatch'],
      [{ stateTokenHash: 'b'.repeat(64) }, 'state_mismatch']
    ] as const;

    for (const [change, family] of payloadCases) {
      const payload = { ...validCompletedCallback, ...change };
      rejectCallback(state, callbackInput(payload), family);
    }

    const signerEnvelope = signCallback(validCompletedCallback, {
      signerKeyId: 'key:partner:other'
    });
    rejectCallback(
      state,
      callbackInput(validCompletedCallback, { envelope: signerEnvelope }),
      'callback_key_mismatch'
    );
    rejectCallback(
      state,
      callbackInput(validCompletedCallback, {
        expectedKey: { ...trustedKey, keyId: 'key:partner:other' }
      }),
      'callback_key_mismatch'
    );
  });

  it('rejects body mutation and envelope payload-hash substitution', () => {
    const state = redirectedState();
    const originalEnvelope = signCallback(validCompletedCallback);
    const mutatedPayload = {
      ...validCompletedCallback,
      opaquePartnerReference: 'reference:opaque:mutated'
    };
    rejectCallback(
      state,
      callbackInput(mutatedPayload, { envelope: originalEnvelope }),
      'callback_payload_hash_mismatch'
    );

    const substitutedEnvelope = signCallback(validCompletedCallback, {
      payloadHash: 'b'.repeat(64)
    });
    rejectCallback(
      state,
      callbackInput(validCompletedCallback, {
        envelope: substitutedEnvelope
      }),
      'callback_payload_hash_mismatch'
    );
  });

  it('rejects invalid callback and handoff time relationships', () => {
    const state = redirectedState();
    const cases = [
      {
        payload: validCompletedCallback,
        envelope: signCallback(validCompletedCallback, {
          issuedAt: '2026-07-15T00:05:01.000Z'
        }),
        now: new Date('2026-07-15T00:06:00.000Z'),
        family: 'callback_window_invalid'
      },
      {
        payload: {
          ...validCompletedCallback,
          issuedAt: '2026-07-14T23:59:00.000Z',
          expiresAt: '2026-07-15T00:10:00.000Z'
        },
        now: new Date('2026-07-15T00:06:00.000Z'),
        family: 'callback_window_invalid'
      },
      {
        payload: {
          ...validCompletedCallback,
          expiresAt: '2026-07-15T00:16:00.000Z'
        },
        now: new Date('2026-07-15T00:06:00.000Z'),
        family: 'callback_window_invalid'
      },
      {
        payload: validCompletedCallback,
        now: new Date('2026-07-15T00:04:59.999Z'),
        family: 'callback_window_invalid'
      },
      {
        payload: {
          ...validCompletedCallback,
          expiresAt: '2026-07-15T00:10:00.000Z'
        },
        now: new Date('2026-07-15T00:10:00.000Z'),
        family: 'callback_window_invalid'
      },
      {
        payload: validCompletedCallback,
        now: new Date(preparedHandoff.expiresAt),
        family: 'handoff_expired'
      },
      {
        payload: validCompletedCallback,
        now: new Date('2026-07-15T00:16:00.000Z'),
        family: 'handoff_expired'
      }
    ] as const;

    for (const testCase of cases) {
      rejectCallback(
        state,
        callbackInput(testCase.payload, {
          envelope:
            'envelope' in testCase
              ? testCase.envelope
              : signCallback(testCase.payload),
          now: testCase.now
        }),
        testCase.family
      );
    }
  });

  it('rejects keys outside their trusted identity and time window', () => {
    const state = redirectedState();
    const cases = [
      {
        expectedKey: {
          ...trustedKey,
          validFrom: '2026-07-15T00:07:00.000Z'
        },
        family: 'callback_key_not_current'
      },
      {
        expectedKey: {
          ...trustedKey,
          validUntil: '2026-07-15T00:06:00.000Z'
        },
        family: 'callback_key_not_current'
      },
      {
        expectedKey: {
          ...trustedKey,
          revokedAt: '2026-07-15T00:06:00.000Z'
        },
        family: 'callback_key_not_current'
      },
      {
        expectedKey: {
          ...trustedKey,
          partnerId: 'partner:synthetic:other'
        },
        family: 'callback_key_mismatch'
      },
      {
        expectedKey: {
          ...trustedKey,
          partnerOrigin: 'https://other.synthetic.example'
        },
        family: 'origin_mismatch'
      },
      {
        expectedKey: {
          ...trustedKey,
          partnerIdentity: trustedKey.partnerId
        },
        family: 'invalid_input'
      },
      {
        expectedKey: { ...trustedKey, unknownKeyField: true },
        family: 'invalid_input'
      }
    ] as const;

    for (const testCase of cases) {
      rejectCallback(
        state,
        callbackInput(validCompletedCallback, {
          expectedKey: testCase.expectedKey
        }),
        testCase.family
      );
    }
  });

  it('rejects invalid signature encodings, key material, and signatures', () => {
    const state = redirectedState();
    const validEnvelope = signCallback(validCompletedCallback);
    const lastDataIndex = validEnvelope.signature.length - 3;
    const lastDataCharacter = validEnvelope.signature.at(lastDataIndex);
    if (!lastDataCharacter) throw new Error('Expected signature data.');
    const noncanonicalReplacement =
      ({ A: 'B', Q: 'R', g: 'h', w: 'x' } as Record<string, string>)[
        lastDataCharacter
      ] ?? 'B';
    const noncanonicalSignature =
      validEnvelope.signature.slice(0, lastDataIndex) +
      noncanonicalReplacement +
      '==';
    const rsaKeyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const otherKeyPair = generateKeyPairSync('ed25519');
    const cases = [
      {
        envelope: { ...validEnvelope, signature: '' },
        expectedKey: trustedKey
      },
      {
        envelope: { ...validEnvelope, signature: '!!!!' },
        expectedKey: trustedKey
      },
      {
        envelope: { ...validEnvelope, signature: noncanonicalSignature },
        expectedKey: trustedKey
      },
      {
        envelope: {
          ...validEnvelope,
          signature: Buffer.alloc(63).toString('base64')
        },
        expectedKey: trustedKey
      },
      {
        envelope: validEnvelope,
        expectedKey: {
          ...trustedKey,
          publicKeyPem:
            '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n'
        }
      },
      {
        envelope: validEnvelope,
        expectedKey: {
          ...trustedKey,
          publicKeyPem: rsaKeyPair.publicKey
            .export({ format: 'pem', type: 'spki' })
            .toString()
        }
      },
      {
        envelope: signCallback(
          validCompletedCallback,
          {},
          otherKeyPair.privateKey
        ),
        expectedKey: trustedKey
      }
    ] as const;

    for (const testCase of cases) {
      rejectCallback(
        state,
        callbackInput(validCompletedCallback, testCase),
        'callback_signature_invalid'
      );
    }
  });

  it('rejects callbacks before redirect and fresh callbacks after a terminal result', () => {
    const prepared = prepare();
    rejectCallback(
      prepared.state,
      callbackInput(validCompletedCallback),
      'invalid_transition'
    );

    const applied = accept(
      verifyAndApplyPartnerCallback(
        redirectedState(),
        callbackInput(validCompletedCallback)
      )
    );
    const freshPayload = {
      ...validCompletedCallback,
      callbackNonce: 'nonce:synthetic:fresh'
    };
    rejectCallback(
      applied.state,
      callbackInput(freshPayload),
      'invalid_transition'
    );
  });

  it('rejects exact callback replay before terminal-state validation', () => {
    const input = callbackInput(validCompletedCallback);
    const applied = accept(
      verifyAndApplyPartnerCallback(redirectedState(), input)
    );
    rejectCallback(applied.state, input, 'callback_replay');
  });

  it('rejects replay of the same partner-key nonce on another handoff', () => {
    const secondHandoff = {
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:2',
      offeringId: 'offering:synthetic:2',
      opaqueSessionId: 'session:opaque:2'
    } as const;
    const firstRedirected = prepareAndRedirect(
      createPartnerHandoffState(),
      preparedHandoff
    );
    const bothRedirected = prepareAndRedirect(
      firstRedirected.state,
      secondHandoff
    );
    const applied = accept(
      verifyAndApplyPartnerCallback(
        bothRedirected.state,
        callbackInput(validCompletedCallback)
      )
    );
    const secondPayload = callbackFor(secondHandoff);
    rejectCallback(
      applied.state,
      callbackInput(secondPayload, {
        expectedHandoffId: secondHandoff.handoffId,
        envelope: signCallback(secondPayload)
      }),
      'callback_replay'
    );
  });

  it('rejects unchanged signed callback under a different expected handoff before lookup', () => {
    const state = redirectedState();
    rejectCallback(
      state,
      callbackInput(validCompletedCallback, {
        expectedHandoffId: 'handoff:synthetic:other'
      }),
      'callback_identity_mismatch'
    );
  });

  it('allows independent nonce domains for a different partner or signer key', () => {
    const partnerHandoff = {
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:partner-domain',
      partnerId: 'partner:synthetic:other',
      offeringId: 'offering:synthetic:partner-domain',
      opaqueSessionId: 'session:opaque:partner-domain'
    } as const;
    const signerKeyPair = generateKeyPairSync('ed25519');
    const signerHandoff = {
      ...preparedHandoff,
      handoffId: 'handoff:synthetic:key-domain',
      offeringId: 'offering:synthetic:key-domain',
      opaqueSessionId: 'session:opaque:key-domain',
      callbackKeyId: 'key:partner:other'
    } as const;
    const first = prepareAndRedirect(
      createPartnerHandoffState(),
      preparedHandoff
    );
    const second = prepareAndRedirect(first.state, partnerHandoff);
    const third = prepareAndRedirect(second.state, signerHandoff);
    const appliedFirst = accept(
      verifyAndApplyPartnerCallback(
        third.state,
        callbackInput(validCompletedCallback)
      )
    );

    const partnerPayload = callbackFor(partnerHandoff);
    const appliedPartner = accept(
      verifyAndApplyPartnerCallback(appliedFirst.state, {
        ...callbackInput(partnerPayload),
        expectedHandoffId: partnerHandoff.handoffId,
        expectedKey: keyFor(partnerHandoff),
        envelope: signCallback(partnerPayload)
      })
    );

    const signerPayload = callbackFor(signerHandoff);
    const signerKey = keyFor(
      signerHandoff,
      signerKeyPair.publicKey.export({ format: 'pem', type: 'spki' }).toString()
    );
    const appliedSigner = accept(
      verifyAndApplyPartnerCallback(appliedPartner.state, {
        ...callbackInput(signerPayload),
        expectedHandoffId: signerHandoff.handoffId,
        expectedKey: signerKey,
        envelope: signCallback(
          signerPayload,
          { signerKeyId: signerHandoff.callbackKeyId },
          signerKeyPair.privateKey
        )
      })
    );

    expect(appliedPartner.artifact.status).toBe('completed');
    expect(appliedSigner.artifact.status).toBe('completed');
  });

  it('contains hostile callback input and caller-owned state exceptions', () => {
    const state = redirectedState();
    const validInput = callbackInput(validCompletedCallback);
    const cases: Array<{
      state: PartnerHandoffState;
      input: unknown;
      accesses: () => number;
    }> = [];

    for (const throws of [true, false]) {
      let inputGetterCalls = 0;
      const accessorInput = { ...validInput };
      Object.defineProperty(accessorInput, 'payload', {
        enumerable: true,
        get() {
          inputGetterCalls += 1;
          if (throws) throw new Error('hostile callback getter');
          return validInput.payload;
        }
      });
      cases.push({
        state,
        input: accessorInput,
        accesses: () => inputGetterCalls
      });

      let inputProxyCalls = 0;
      const proxyInput = new Proxy(validInput, {
        get(target, property, receiver) {
          inputProxyCalls += 1;
          if (throws) throw new Error('hostile callback proxy');
          return Reflect.get(target, property, receiver) as unknown;
        }
      });
      cases.push({
        state,
        input: proxyInput,
        accesses: () => inputProxyCalls
      });

      let stateGetterCalls = 0;
      const accessorState = {
        handoffs: state.handoffs,
        consumedCallbackNonces: state.consumedCallbackNonces
      } as PartnerHandoffState;
      Object.defineProperty(accessorState, 'handoffs', {
        enumerable: true,
        get() {
          stateGetterCalls += 1;
          if (throws) throw new Error('hostile callback state getter');
          return state.handoffs;
        }
      });
      cases.push({
        state: accessorState,
        input: validInput,
        accesses: () => stateGetterCalls
      });

      let stateProxyCalls = 0;
      const proxyState = new Proxy(state, {
        get(target, property, receiver) {
          stateProxyCalls += 1;
          if (throws) throw new Error('hostile callback state proxy');
          return Reflect.get(target, property, receiver) as unknown;
        }
      });
      cases.push({
        state: proxyState,
        input: validInput,
        accesses: () => stateProxyCalls
      });
    }

    for (const testCase of cases) {
      let result: PartnerHandoffTransition | undefined;
      expect(() => {
        result = verifyAndApplyPartnerCallback(testCase.state, testCase.input);
      }).not.toThrow();
      if (!result) throw new Error('Expected bounded callback failure.');
      reject(result, 'invalid_input', testCase.state);
      expect(testCase.accesses()).toBe(0);
    }
  });

  it('rejects unknown callback fields without exposing private input', () => {
    const state = redirectedState();
    rejectCallback(
      state,
      {
        ...callbackInput(validCompletedCallback),
        privateCallbackSecret: 'must-not-cross-boundary',
        rawStateToken: 'raw-state-token-secret',
        rejectionReason: 'partner rejection reason'
      },
      'invalid_input'
    );
  });
});
