import { describe, expect, it } from 'vitest';
import { createLocalSyntheticPartnerRedirectGrantRegistry } from './local-synthetic-partner-redirect-grant-registry.js';

const lookupId = `lookup_${'a'.repeat(43)}`;
const handoffId = 'handoff:synthetic:redirect:1';
const token = Buffer.alloc(32, 7).toString('base64url');
const invalidRegistryMessage = 'Invalid redirect grant registry.';

const validGrant = () => ({ lookupId, handoffId, rawStateToken: token });

function expectInvalid(input: unknown): void {
  try {
    createLocalSyntheticPartnerRedirectGrantRegistry(input);
    throw new Error('Expected redirect grant registry construction to fail.');
  } catch (error) {
    expect(error).toEqual(new Error(invalidRegistryMessage));
    expect(Object.hasOwn(error as object, 'cause')).toBe(false);
    expect(Object.keys(error as object)).toEqual([]);
  }
}

function throwingAccessorInput(): object {
  return Object.defineProperty({}, 'grants', {
    enumerable: true,
    get() {
      throw new Error('submitted-private-token');
    }
  });
}

function nonEnumerableGrant(): object {
  return Object.defineProperty(validGrant(), 'rawStateToken', {
    enumerable: false
  });
}

function cyclicInput(): object {
  const grants: unknown[] = [];
  grants.push(grants);
  return { grants };
}

function exoticPrototypeInput(): object {
  const input = Object.create({ inherited: true }) as Record<string, unknown>;
  input.grants = [validGrant()];
  return input;
}

const invalidShapeCases: ReadonlyArray<readonly [string, () => unknown]> = [
  ['an extra root key', () => ({ grants: [validGrant()], extra: true })],
  ['a missing root key', () => ({})],
  [
    'an extra grant key',
    () => ({ grants: [{ ...validGrant(), extra: true }] })
  ],
  ['a missing grant key', () => ({ grants: [{ lookupId, handoffId }] })],
  [
    'a symbol key',
    () => ({
      grants: [
        { ...validGrant(), [Symbol('submitted')]: 'submitted-private-token' }
      ]
    })
  ],
  ['an accessor', throwingAccessorInput],
  ['a non-enumerable field', () => ({ grants: [nonEnumerableGrant()] })],
  ['a proxy', () => new Proxy({ grants: [validGrant()] }, {})],
  ['an exotic prototype', exoticPrototypeInput],
  ['a sparse array', () => ({ grants: Array(1) })],
  ['a cyclic value', cyclicInput]
];

describe('createLocalSyntheticPartnerRedirectGrantRegistry', () => {
  it('owns an immutable copy and atomically removes a claimed grant', async () => {
    const caller = validGrant();
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants: [caller]
    });
    caller.handoffId = 'handoff:mutated';

    const claimed = await registry.claim(lookupId);
    expect(claimed).toEqual(validGrant());
    expect(Object.isFrozen(claimed)).toBe(true);
    expect(await registry.claim(lookupId)).toBeNull();
    expect(Object.keys(registry)).toEqual(['claim']);
  });

  it('allows exactly one concurrent claim', async () => {
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants: [validGrant()]
    });
    const claims = await Promise.all([
      registry.claim(lookupId),
      registry.claim(lookupId)
    ]);
    expect(claims.filter((value) => value !== null)).toHaveLength(1);
  });

  it.each([
    ['', false],
    ['a'.repeat(4096), true],
    ['a'.repeat(4097), false],
    ['é'.repeat(2048), true],
    ['é'.repeat(2049), false]
  ])('enforces the 4096-byte UTF-8 boundary', (rawStateToken, valid) => {
    const create = () =>
      createLocalSyntheticPartnerRedirectGrantRegistry({
        grants: [{ ...validGrant(), rawStateToken }]
      });
    if (valid) expect(create).not.toThrow();
    else expect(create).toThrow(new Error(invalidRegistryMessage));
  });

  it('rejects duplicate lookup IDs', () => {
    expectInvalid({ grants: [validGrant(), validGrant()] });
  });

  it.each([
    ['an invalid lookup ID', { ...validGrant(), lookupId: 'lookup_invalid' }],
    ['an invalid handoff ID', { ...validGrant(), handoffId: 'invalid handoff' }]
  ])('rejects %s', (_description, grant) => {
    expectInvalid({ grants: [grant] });
  });

  it.each(invalidShapeCases)('rejects %s', (_description, createInput) => {
    expectInvalid(createInput());
  });

  it('does not invoke an accessor while rejecting it', () => {
    let reads = 0;
    const input = Object.defineProperty({}, 'grants', {
      enumerable: true,
      get() {
        reads += 1;
        return [validGrant()];
      }
    });

    expectInvalid(input);
    expect(reads).toBe(0);
  });

  it('redacts failures from values whose reflection would throw', () => {
    let reflections = 0;
    const input = new Proxy(
      { grants: [validGrant()] },
      {
        ownKeys() {
          reflections += 1;
          throw new Error('submitted-private-token');
        }
      }
    );

    expectInvalid(input);
    expect(reflections).toBe(0);
  });

  it('owns the caller array and grant object', async () => {
    const caller = validGrant();
    const grants = [caller];
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants
    });

    grants.length = 0;
    caller.lookupId = `lookup_${'b'.repeat(43)}`;
    caller.handoffId = 'handoff:mutated';
    caller.rawStateToken = 'mutated';

    expect(await registry.claim(lookupId)).toEqual(validGrant());
  });

  it('returns null for a missing lookup', async () => {
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants: [validGrant()]
    });

    expect(await registry.claim(`lookup_${'b'.repeat(43)}`)).toBeNull();
    expect(await registry.claim(lookupId)).toEqual(validGrant());
  });

  it('throws a generic redacted construction error', () => {
    const submittedValue = 'submitted-private-token';

    try {
      createLocalSyntheticPartnerRedirectGrantRegistry({
        grants: [
          { ...validGrant(), rawStateToken: submittedValue, extra: true }
        ]
      });
      throw new Error('Expected redirect grant registry construction to fail.');
    } catch (error) {
      expect(error).toEqual(new Error(invalidRegistryMessage));
      expect(Object.hasOwn(error as object, 'cause')).toBe(false);
      expect(Object.keys(error as object)).toEqual([]);
      expect(String(error)).not.toContain(submittedValue);
    }
  });
});
