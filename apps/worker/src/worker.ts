import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  readGateAReleaseConfig,
  readServerConfig,
  type ServerConfig
} from '@project-dino/config';
import {
  createGateAReleaseAcceptance,
  verifyGateAReleaseAuthorization,
  type GateAReleaseAcceptance,
  type GateAReleaseAuthorization
} from '@project-dino/contracts';
import {
  runObservationWorkerEntrypoint,
  type ObservationWorkerEntrypointController,
  type WorkerProcessPort
} from './worker-entrypoint.js';
import type { ObservationWorkerRuntime } from './worker-runtime.js';

export interface GateAReleaseCompareAndAcceptInput {
  readonly candidate: GateAReleaseAcceptance;
  validateCurrent(current: unknown): void;
}

export type GateAReleaseCompareAndAcceptPort = (
  input: GateAReleaseCompareAndAcceptInput
) => Promise<void>;

export interface StartObservationWorkerInput {
  acceptRelease?: GateAReleaseCompareAndAcceptPort;
  clock?: () => Date;
  createRuntime?: (
    authorization: GateAReleaseAuthorization,
    config: ServerConfig
  ) => ObservationWorkerRuntime | Promise<ObservationWorkerRuntime>;
  env: Record<string, string | undefined>;
  loadManifest(path: string): Promise<string>;
  process: WorkerProcessPort;
  schedule?: (delayMs: number, listener: () => void) => () => void;
}

export async function startObservationWorker(
  input: StartObservationWorkerInput
): Promise<ObservationWorkerEntrypointController> {
  let config: ServerConfig;
  let authorization: GateAReleaseAuthorization | null = null;
  try {
    config = readServerConfig(input.env);
    const release = readGateAReleaseConfig(input.env);
    if (release) {
      if (!input.acceptRelease) {
        throw new Error('Gate A release state is unavailable.');
      }
      const manifestText = await input.loadManifest(release.manifestPath);
      const envelope = JSON.parse(manifestText) as unknown;
      const verification = {
        envelope,
        expected: {
          assetId: release.assetId,
          evidenceIds: release.evidenceIds,
          network: {
            name: 'Robinhood Chain',
            chainId: 4663,
            gasAsset: 'ETH'
          }
        },
        now: input.clock?.() ?? new Date(),
        revokedReleaseIds: release.revokedReleaseIds,
        trustedKeys: release.trustedKeys
      } as const;
      authorization = verifyGateAReleaseAuthorization(verification);
      const candidate = createGateAReleaseAcceptance(authorization, envelope);
      await input.acceptRelease({
        candidate,
        validateCurrent: (current) => {
          if (current !== null) {
            verifyGateAReleaseAuthorization({
              ...verification,
              lastAccepted: current
            });
          }
        }
      });
    }
  } catch {
    throw new Error('Observation worker launch failed.');
  }

  return runObservationWorkerEntrypoint({
    authorization,
    ...(input.clock ? { clock: input.clock } : {}),
    ...(authorization && input.createRuntime
      ? {
          createRuntime: () => input.createRuntime!(authorization, config)
        }
      : {}),
    process: input.process,
    ...(input.schedule ? { schedule: input.schedule } : {})
  });
}

const entrypointPath = process.argv[1];
if (entrypointPath && import.meta.url === pathToFileURL(entrypointPath).href) {
  try {
    await startObservationWorker({
      env: process.env,
      loadManifest: (path) => readFile(path, 'utf8'),
      process: {
        registerSignal: (signal, listener) => {
          process.once(signal, listener);
          return () => process.off(signal, listener);
        },
        write: (message) => {
          process.stdout.write(message);
        }
      }
    });
  } catch {
    process.stderr.write('Observation worker launch failed.\n');
    process.exitCode = 1;
  }
}
