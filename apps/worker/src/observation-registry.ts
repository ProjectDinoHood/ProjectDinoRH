import {
  assetManifestSchema,
  publicIdentifierSchema,
  sha256Schema,
  validateManifestWindow
} from '@project-dino/contracts';
import {
  manifestAcceptanceCandidateSchema,
  type ManifestAcceptanceCandidate
} from '@project-dino/database';
import type { JsonRpcObservedLog } from './json-rpc-provider.js';
import type { ObservedLog } from './observation-persistence.js';

const eventTopicPattern = /^0x[a-fA-F0-9]{64}$/;
const maximumRegistryAssets = 100;

export interface ObservationDecoderEvent {
  eventName: string;
  topic: string;
}

export interface ObservationDecoderDefinition {
  codeHash: string;
  decode: (log: JsonRpcObservedLog) => Promise<ObservedLog | null>;
  decoderId: string;
  events: readonly ObservationDecoderEvent[];
  manifestId: string;
}

export interface ObservationRegistryTarget {
  assetId: string;
  codeHash: string;
  contractAddress: string;
  manifestId: string;
  supportedEvents: readonly ObservationDecoderEvent[];
}

export interface ObservationRegistryPort {
  readonly addresses: readonly string[];
  readonly chainId: number;
  readonly networkId: string;
  readonly targets: readonly ObservationRegistryTarget[];
  decode: (log: JsonRpcObservedLog) => Promise<ObservedLog | null>;
}

export interface BuildObservationRegistryInput {
  acceptedManifests: readonly ManifestAcceptanceCandidate[];
  decoders: readonly ObservationDecoderDefinition[];
  networkId: string;
  now: Date;
}

interface RegisteredTarget {
  decode: ObservationDecoderDefinition['decode'];
  events: ReadonlyMap<string, string>;
  target: ObservationRegistryTarget;
}

function normalize(value: string): string {
  return value.toLowerCase();
}

function validateEvents(
  events: readonly ObservationDecoderEvent[]
): readonly ObservationDecoderEvent[] {
  if (events.length < 1 || events.length > 128) {
    throw new Error('Observation decoder event count is invalid.');
  }
  const names = new Set<string>();
  const topics = new Set<string>();
  return Object.freeze(
    events.map((event) => {
      const eventName = publicIdentifierSchema.parse(event.eventName);
      if (!eventTopicPattern.test(event.topic)) {
        throw new Error('Observation decoder event topic is invalid.');
      }
      const topic = normalize(event.topic);
      if (names.has(eventName) || topics.has(topic)) {
        throw new Error('Observation decoder events must be unique.');
      }
      names.add(eventName);
      topics.add(topic);
      return Object.freeze({ eventName, topic });
    })
  );
}

export function buildObservationRegistry(
  input: BuildObservationRegistryInput
): ObservationRegistryPort {
  const networkId = publicIdentifierSchema.parse(input.networkId);
  if (!Number.isFinite(input.now.getTime())) {
    throw new Error('Observation registry time is invalid.');
  }
  if (
    input.acceptedManifests.length < 1 ||
    input.acceptedManifests.length > maximumRegistryAssets
  ) {
    throw new Error('Observation registry asset count is invalid.');
  }

  const manifestsById = new Map<
    string,
    ReturnType<typeof assetManifestSchema.parse>
  >();
  const assetIds = new Set<string>();
  const addresses = new Set<string>();
  for (const record of input.acceptedManifests) {
    const candidate = manifestAcceptanceCandidateSchema.parse(record);
    if (candidate.kind !== 'asset' || !('network' in candidate.payload)) {
      throw new Error('Observation registry requires asset manifests.');
    }
    const manifest = assetManifestSchema.parse(candidate.payload);
    validateManifestWindow(
      { issuedAt: manifest.issuedAt, expiresAt: manifest.expiresAt },
      input.now
    );
    const address = normalize(manifest.contractAddress);
    if (
      manifestsById.has(manifest.manifestId) ||
      assetIds.has(manifest.assetId) ||
      addresses.has(address)
    ) {
      throw new Error('Observation registry manifests must be unique.');
    }
    manifestsById.set(manifest.manifestId, manifest);
    assetIds.add(manifest.assetId);
    addresses.add(address);
  }

  if (input.decoders.length !== manifestsById.size) {
    throw new Error('Observation registry requires one decoder per manifest.');
  }

  const decoderIds = new Set<string>();
  const registeredByAddress = new Map<string, RegisteredTarget>();
  for (const definition of input.decoders) {
    const decoderId = publicIdentifierSchema.parse(definition.decoderId);
    const manifestId = publicIdentifierSchema.parse(definition.manifestId);
    const codeHash = normalize(sha256Schema.parse(definition.codeHash));
    if (typeof definition.decode !== 'function') {
      throw new Error('Observation decoder function is required.');
    }
    if (decoderIds.has(decoderId)) {
      throw new Error('Observation decoder IDs must be unique.');
    }
    decoderIds.add(decoderId);

    const manifest = manifestsById.get(manifestId);
    if (!manifest) {
      throw new Error('Observation decoder manifest is not registered.');
    }
    if (normalize(manifest.codeHash) !== codeHash) {
      throw new Error('Observation decoder code hash does not match manifest.');
    }
    const supportedEvents = validateEvents(definition.events);
    const eventMap = new Map(
      supportedEvents.map((event) => [event.topic, event.eventName])
    );
    const contractAddress = normalize(manifest.contractAddress);
    registeredByAddress.set(contractAddress, {
      decode: definition.decode,
      events: eventMap,
      target: Object.freeze({
        assetId: manifest.assetId,
        codeHash,
        contractAddress,
        manifestId,
        supportedEvents
      })
    });
    manifestsById.delete(manifestId);
  }

  if (manifestsById.size !== 0) {
    throw new Error('Observation registry manifest lacks a decoder.');
  }

  const targets = Object.freeze(
    [...registeredByAddress.values()]
      .map(({ target }) => target)
      .sort((left, right) =>
        left.contractAddress.localeCompare(right.contractAddress)
      )
  );
  const registryAddresses = Object.freeze(
    targets.map((target) => target.contractAddress)
  );

  return Object.freeze({
    addresses: registryAddresses,
    chainId: 4663,
    networkId,
    targets,
    decode: async (log: JsonRpcObservedLog): Promise<ObservedLog | null> => {
      const registered = registeredByAddress.get(normalize(log.address));
      if (!registered) {
        throw new Error('Observation log address is not registered.');
      }
      const topic = log.topics[0];
      const eventName = topic
        ? registered.events.get(normalize(topic))
        : undefined;
      if (!eventName) {
        return null;
      }
      const decoded = await registered.decode(log);
      if (!decoded) {
        throw new Error('Observation decoder omitted a supported event.');
      }
      if (
        decoded.assetId !== registered.target.assetId ||
        decoded.eventName !== eventName
      ) {
        throw new Error('Observation decoder output is not registry-bound.');
      }
      return decoded;
    }
  });
}
