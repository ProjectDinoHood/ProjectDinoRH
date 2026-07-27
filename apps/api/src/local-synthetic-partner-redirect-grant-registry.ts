/* eslint-disable @typescript-eslint/no-redundant-type-constituents */
import { isProxy } from 'node:util/types';
import { publicIdentifierSchema } from '@project-dino/contracts';

const transportLookupId = /^lookup_[A-Za-z0-9_-]{43}$/;
const maximumTokenBytes = 4096;
const invalidRegistry = () => new Error('Invalid redirect grant registry.');

export interface PartnerRedirectGrant {
  readonly lookupId: string;
  readonly handoffId: string;
  readonly rawStateToken: string;
}

export interface PartnerRedirectGrantClaimPort {
  claim(lookupId: string): Promise<unknown | null>;
}

function readExactDataRecord(
  value: unknown,
  expectedKeys: readonly string[]
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || isProxy(value)) return;
  const prototype = Reflect.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return;
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== expectedKeys.length ||
    !keys.every((key) => typeof key === 'string' && expectedKeys.includes(key))
  ) {
    return;
  }
  const record = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== 'string') return;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return;
    record[key] = descriptor.value;
  }
  return record;
}

function readDenseArray(value: unknown): readonly unknown[] | undefined {
  if (!Array.isArray(value) || isProxy(value)) return;
  if (Reflect.getPrototypeOf(value) !== Array.prototype) return;
  const keys = Reflect.ownKeys(value);
  const length = Reflect.getOwnPropertyDescriptor(value, 'length');
  if (!length || !('value' in length) || keys.length !== length.value + 1) {
    return;
  }
  const items: unknown[] = [];
  for (let index = 0; index < length.value; index += 1) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !('value' in descriptor)) return;
    items.push(descriptor.value);
  }
  return items;
}

function parseGrant(value: unknown): PartnerRedirectGrant | undefined {
  const record = readExactDataRecord(value, [
    'lookupId',
    'handoffId',
    'rawStateToken'
  ]);
  if (!record) return;
  const { lookupId, handoffId, rawStateToken } = record;
  if (
    typeof lookupId !== 'string' ||
    !transportLookupId.test(lookupId) ||
    !publicIdentifierSchema.safeParse(handoffId).success ||
    typeof rawStateToken !== 'string' ||
    Buffer.byteLength(rawStateToken, 'utf8') === 0 ||
    Buffer.byteLength(rawStateToken, 'utf8') > maximumTokenBytes
  ) {
    return;
  }
  return Object.freeze({
    lookupId,
    handoffId: handoffId as string,
    rawStateToken
  });
}

export function createLocalSyntheticPartnerRedirectGrantRegistry(
  input: unknown
): PartnerRedirectGrantClaimPort {
  try {
    const root = readExactDataRecord(input, ['grants']);
    const grants = readDenseArray(root?.grants);
    if (!grants) throw invalidRegistry();
    const owned = new Map<string, PartnerRedirectGrant>();
    for (const candidate of grants) {
      const grant = parseGrant(candidate);
      if (!grant || owned.has(grant.lookupId)) throw invalidRegistry();
      owned.set(grant.lookupId, grant);
    }
    return Object.freeze({
      claim(lookupId: string) {
        const grant = owned.get(lookupId) ?? null;
        if (grant) owned.delete(lookupId);
        return Promise.resolve(grant);
      }
    });
  } catch {
    throw invalidRegistry();
  }
}
