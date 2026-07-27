import { constants } from 'node:fs';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../apps/api/src/app.ts';
import { projectFinalizedReceipts } from '../apps/worker/src/receipt-runtime.ts';
import { runDirectoryObservation } from '../apps/worker/src/directory-observation.ts';
import type {
  AlertAcknowledgementCommand,
  NotificationEnvelope,
  OperationalAlert
} from '../packages/contracts/src/index.ts';
import {
  createBackupRestoreDrill,
  createOperationalIncident,
  createOperationalSloObservation
} from '../packages/contracts/src/operational-evidence.ts';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingChallenge,
  createPublicFindingCorrection,
  createPublicFindingModerationSignal,
  createPublicFindingResponse,
  publicFindingChallengeSchema,
  publicFindingCorrectionSchema,
  publicFindingModerationSignalSchema
} from '../packages/contracts/src/public-verification.ts';
import {
  partnerHandoffSchema,
  type PartnerHandoff
} from '../packages/contracts/src/partner-handoff.ts';
import type { ReceiptResponse } from '../packages/contracts/src/receipts.ts';
import {
  AcknowledgementConflictError,
  PublicVerificationChallengeRepositoryError,
  PublicVerificationCorrectionRepositoryError,
  PublicVerificationModerationSignalRepositoryError,
  AssetDirectoryRepositoryError,
  PostgresAssetDirectoryRepository,
  PublicVerificationRepositoryError,
  PublicVerificationResponseRepositoryError,
  StaleAlertVersionError,
  connectAssetHistoryRepository,
  connectAlertRepository,
  connectEconomicEventRepository,
  connectIssuerWorkspaceRepository,
  connectManifestAcceptanceRepository,
  connectObservationRepository,
  connectOperationalEvidenceRepository,
  connectOperationsSecurityRepository,
  connectPartnerHandoffRepository,
  connectPublicDocumentRepository,
  connectPublicStateRepository,
  connectQualificationRepository,
  connectReceiptRepository,
  createPublicVerificationFindingRepository,
  createPublicVerificationChallengeRepository,
  createPublicVerificationCorrectionRepository,
  createPublicVerificationModerationSignalRepository,
  createPublicVerificationResponseRepository
} from '../packages/database/src/index.ts';
import {
  deriveEconomicLogProjectionId,
  deriveEconomicTransactionObservationId
} from '../packages/database/src/economic-events.ts';

const requireFromDatabase = createRequire(
  new URL('../packages/database/package.json', import.meta.url)
);
const postgres = requireFromDatabase('postgres') as (
  connection: string,
  options?: { max?: number }
) => Parameters<typeof createPublicVerificationResponseRepository>[0];

const commandNames = ['initdb', 'pg_ctl', 'createdb', 'psql'] as const;
type CommandName = (typeof commandNames)[number];
const migrationsDirectory = fileURLToPath(
  new URL('../packages/database/migrations/', import.meta.url)
);

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveCommands(): Promise<Record<CommandName, string>> {
  const directories = [
    process.env.PG_BIN,
    '/opt/homebrew/opt/postgresql@16/bin',
    '/usr/local/opt/postgresql@16/bin'
  ].filter((directory): directory is string => Boolean(directory));

  for (const directory of directories) {
    const paths = Object.fromEntries(
      commandNames.map((name) => [name, join(directory, name)])
    ) as Record<CommandName, string>;
    const available = await Promise.all(
      commandNames.map((name) => executable(paths[name]))
    );
    if (available.every(Boolean)) {
      return paths;
    }
  }

  return Object.fromEntries(commandNames.map((name) => [name, name])) as Record<
    CommandName,
    string
  >;
}

function run(
  command: string,
  args: string[],
  options: { capture?: boolean; env?: NodeJS.ProcessEnv } = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit'
    });
    let output = '';

    if (options.capture) {
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        output += chunk;
      });
    }

    child.on('error', (error) => {
      reject(
        new Error(
          `Could not run ${command}. Install PostgreSQL 16 or set PG_BIN.`,
          { cause: error }
        )
      );
    });
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve(output.trim());
        return;
      }
      reject(
        new Error(
          `${command} failed with ${signal ? `signal ${signal}` : `code ${String(code)}`}`
        )
      );
    });
  });
}

async function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a PostgreSQL test port.'));
        return;
      }
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(address.port);
      });
    });
  });
}

async function runMigration(databaseUrl: string): Promise<void> {
  const packageManager = process.env.npm_execpath;
  if (!packageManager) {
    throw new Error('Run this test through pnpm test:db.');
  }

  const args = [
    packageManager,
    '--filter',
    '@project-dino/database',
    'migrate'
  ];
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  await run(process.execPath, args, { env });
}

async function runMigrations(databaseUrl: string): Promise<void> {
  await runMigration(databaseUrl);
  await runMigration(databaseUrl);
}

function assertEqual(
  actual: unknown,
  expected: unknown,
  description: string
): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${description} did not match.`);
  }
}

function databaseUrlFor(port: number, databaseName: string): string {
  return `postgresql://postgres@127.0.0.1:${String(port)}/${databaseName}`;
}

async function queryScalar(
  commands: Record<CommandName, string>,
  databaseUrl: string,
  command: string
): Promise<string> {
  return run(
    commands.psql,
    [
      '--dbname',
      databaseUrl,
      '--tuples-only',
      '--no-align',
      '--command',
      command
    ],
    { capture: true }
  );
}

async function expectSqlRejection(
  commands: Record<CommandName, string>,
  databaseUrl: string,
  command: string,
  description: string,
  readState: () => Promise<string>
): Promise<void> {
  const before = await readState();
  let rejected = false;
  try {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      command
    ]);
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(`${description} was accepted by PostgreSQL.`);
  }
  assertEqual(await readState(), before, `${description} state`);
}

async function readOperationsSecurityState(
  commands: Record<CommandName, string>,
  databaseUrl: string,
  alertId: string,
  requestId: string
): Promise<string> {
  return queryScalar(
    commands,
    databaseUrl,
    `
      select concat_ws('|',
        'alert', id, network_id, coalesce(asset_id, 'null'), type, severity,
        status, coalesce(evidence_event_id, 'null'), opened_at::text,
        coalesce(acknowledged_at::text, 'null'),
        coalesce(resolved_at::text, 'null'), version::text
      ) from alert where id = '${alertId}';
      select concat_ws('|',
        'audit', id, schema_version::text, coalesce(actor_ref, 'null'),
        action, subject_type, subject_id, coalesce(before_sha256, 'null'),
        coalesce(after_sha256, 'null'), outcome, correlation_id,
        coalesce(request_id::text, 'null'), occurred_at::text
      ) from audit_event where request_id = '${requestId}';
      select concat_ws('|',
        'acknowledgement', id, alert_id, request_id::text, actor_ref,
        reason_family, expected_version::text, resulting_version::text,
        acknowledged_at::text, input_sha256, before_sha256, after_sha256,
        audit_event_id
      ) from alert_acknowledgement where request_id = '${requestId}';
      select concat_ws('|',
        'counts',
        (select count(*) from alert)::text,
        (select count(*) from audit_event)::text,
        (select count(*) from alert_acknowledgement)::text
      )
    `
  );
}

const preOperationsMigrationNames = [
  '001_public_observation.sql',
  '002_manifest_acceptance.sql',
  '003_observation_cursor.sql',
  '004_public_receipt_projection.sql',
  '005_observation_qualification.sql',
  '006_partner_handoff.sql'
] as const;

async function createPreOperationsDatabase(
  commands: Record<CommandName, string>,
  port: number,
  databaseName: string
): Promise<string> {
  await run(commands.createdb, [
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--username',
    'postgres',
    databaseName
  ]);
  const databaseUrl = databaseUrlFor(port, databaseName);
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=1',
    '--command',
    `
      create table schema_migration (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `
  ]);
  for (const name of preOperationsMigrationNames) {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--file',
      join(migrationsDirectory, name)
    ]);
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `insert into schema_migration (name) values ('${name}')`
    ]);
  }
  return databaseUrl;
}

async function dropTestDatabase(
  commands: Record<CommandName, string>,
  port: number,
  databaseName: string
): Promise<void> {
  await run(commands.psql, [
    '--dbname',
    databaseUrlFor(port, 'postgres'),
    '--set',
    'ON_ERROR_STOP=1',
    '--command',
    `drop database if exists ${databaseName} with (force)`
  ]);
}

async function verifyReceiptRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const transactionHash = `0x${'1'.repeat(64)}`;
  const blockHash = `0x${'2'.repeat(64)}`;
  const missingHash = `0x${'3'.repeat(64)}`;
  const contractAddress = `0x${'4'.repeat(40)}`;
  const walletAddress = `0x${'5'.repeat(40)}`;
  const paymentAddress = `0x${'6'.repeat(40)}`;
  const pendingHash = `0x${'7'.repeat(64)}`;
  const orphanedHash = `0x${'8'.repeat(64)}`;
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--command',
    `
      insert into network (id, display_name, chain_id)
      values ('rh-chain', 'Robinhood Chain', 4663);
      insert into chain_event (
        id, network_id, asset_id, transaction_hash, block_number, block_hash,
        log_index, event_name, finality, observed_at, finalized_at
      ) values
      (
        'event:receipt:synthetic', 'rh-chain', null, '${transactionHash}',
        9007199254740993, '${blockHash}', 0, 'Transfer', 'final',
        '2026-01-01T00:01:00.000Z', '2026-01-01T00:01:30.000Z'
      ),
      (
        'event:receipt:pending', 'rh-chain', null, '${pendingHash}',
        9007199254740993, '${blockHash}', 0, 'Transfer', 'pending',
        '2026-01-01T00:01:00.000Z', null
      ),
      (
        'event:receipt:orphaned', 'rh-chain', null, '${orphanedHash}',
        9007199254740993, '${blockHash}', 0, 'Transfer', 'orphaned',
        '2026-01-01T00:01:00.000Z', null
      );
    `
  ]);

  const connection = connectReceiptRepository(databaseUrl);
  const finalized: ReceiptResponse = {
    transactionHash,
    network: {
      name: 'Robinhood Chain',
      chainId: 4663,
      gasAsset: 'ETH'
    },
    status: 'final',
    blockNumber: '9007199254740993',
    blockHash,
    assetDeltas: [
      {
        assetId: 'asset-a',
        contractAddress,
        walletAddress,
        amount: '-900719925474099312345678901234567890',
        decimals: 18
      }
    ],
    paymentDeltas: [
      {
        tokenAddress: paymentAddress,
        walletAddress,
        amount: '900719925474099312345678901234567890',
        decimals: 6
      }
    ],
    policyReferenceId: 'policy:synthetic:1',
    recordStatus: 'not_configured',
    source: 'observed_onchain',
    observedAt: '2026-01-01T00:01:00.000Z'
  };
  const updated: ReceiptResponse = {
    ...finalized,
    recordStatus: 'matched',
    observedAt: '2026-01-01T00:02:00.000Z'
  };

  try {
    assertEqual(
      (
        await connection.repository.listFinalizedCandidates({
          limit: 10,
          networkId: 'rh-chain'
        })
      ).length,
      1,
      'Initial finalized receipt candidate'
    );
    await projectFinalizedReceipts({
      decoder: {
        decode: () =>
          Promise.resolve({
            assetDeltas: finalized.assetDeltas,
            paymentDeltas: finalized.paymentDeltas,
            policyReferenceId: finalized.policyReferenceId
          })
      },
      limit: 10,
      networkId: 'rh-chain',
      repository: connection.repository
    });
    assertEqual(
      await connection.repository.getReceipt(transactionHash),
      finalized,
      'Final public receipt'
    );
    assertEqual(
      await connection.repository.listFinalizedCandidates({
        limit: 10,
        networkId: 'rh-chain'
      }),
      [],
      'Projected receipt candidate checkpoint'
    );

    await connection.repository.upsert(finalized);
    assertEqual(
      await connection.repository.getReceipt(transactionHash),
      finalized,
      'Idempotent receipt replay'
    );

    await connection.repository.upsert(updated);
    assertEqual(
      await connection.repository.getReceipt(transactionHash),
      updated,
      'Newer receipt projection'
    );

    let rollbackRejected = false;
    try {
      await connection.repository.upsert(finalized);
    } catch (error) {
      rollbackRejected =
        error instanceof Error && error.message.includes('roll back');
    }
    if (!rollbackRejected) {
      throw new Error('Receipt rollback was accepted.');
    }

    let conflictRejected = false;
    try {
      await connection.repository.upsert({
        ...updated,
        recordStatus: 'mismatched'
      });
    } catch (error) {
      conflictRejected =
        error instanceof Error && error.message.includes('conflicts');
    }
    if (!conflictRejected) {
      throw new Error('Conflicting receipt replay was accepted.');
    }
    assertEqual(
      await connection.repository.getReceipt(transactionHash),
      updated,
      'Rejected receipt preservation'
    );
    assertEqual(
      await connection.repository.getReceipt(missingHash),
      null,
      'Missing receipt'
    );

    const app = buildApp({ receiptObservation: connection.repository });
    try {
      const response = await app.inject({
        method: 'GET',
        url: `/receipts/${transactionHash}`
      });
      if (response.statusCode !== 200) {
        throw new Error(
          `Unexpected receipt API status: ${response.statusCode}`
        );
      }
      assertEqual(response.json(), updated, 'Public receipt API projection');
    } finally {
      await app.close();
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `
        insert into chain_event (
          id, network_id, asset_id, transaction_hash, block_number, block_hash,
          log_index, event_name, finality, observed_at, finalized_at
        ) values (
          'event:receipt:synthetic:2', 'rh-chain', null, '${transactionHash}',
          9007199254740993, '${blockHash}', 1, 'Payment', 'final',
          '2026-01-01T00:02:30.000Z', '2026-01-01T00:03:00.000Z'
        )
      `
    ]);
    const newerCandidates = await connection.repository.listFinalizedCandidates(
      { limit: 10, networkId: 'rh-chain' }
    );
    assertEqual(
      newerCandidates.map((candidate) => ({
        evidenceFinalizedAt: candidate.evidenceFinalizedAt,
        eventCount: candidate.events.length
      })),
      [
        {
          evidenceFinalizedAt: '2026-01-01T00:03:00.000Z',
          eventCount: 2
        }
      ],
      'Newer finalized receipt candidate'
    );
    let decoderFailureRejected = false;
    try {
      await projectFinalizedReceipts({
        decoder: {
          decode: () => Promise.reject(new Error('synthetic decoder failure'))
        },
        limit: 10,
        networkId: 'rh-chain',
        repository: connection.repository
      });
    } catch (error) {
      decoderFailureRejected =
        error instanceof Error && error.message.includes('decoder failure');
    }
    if (!decoderFailureRejected) {
      throw new Error('Receipt decoder failure was accepted.');
    }
    assertEqual(
      (
        await connection.repository.listFinalizedCandidates({
          limit: 10,
          networkId: 'rh-chain'
        })
      ).length,
      1,
      'Failed receipt candidate retry'
    );
    await projectFinalizedReceipts({
      decoder: {
        decode: () =>
          Promise.resolve({
            assetDeltas: finalized.assetDeltas,
            paymentDeltas: finalized.paymentDeltas,
            policyReferenceId: finalized.policyReferenceId
          })
      },
      limit: 10,
      networkId: 'rh-chain',
      repository: connection.repository
    });
    assertEqual(
      await connection.repository.getReceipt(transactionHash),
      { ...finalized, observedAt: '2026-01-01T00:02:30.000Z' },
      'Newer finalized receipt projection'
    );
    assertEqual(
      await connection.repository.listFinalizedCandidates({
        limit: 10,
        networkId: 'rh-chain'
      }),
      [],
      'Newer finalized receipt checkpoint'
    );

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `update receipt set asset_deltas = '[{"bad":true}]'::jsonb where transaction_hash = '${transactionHash}'`
    ]);

    let rejected = false;
    try {
      await connection.repository.getReceipt(transactionHash);
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error('Malformed receipt row was accepted.');
    }
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "delete from chain_event where id like 'event:receipt:%'"
    ]);
  } finally {
    await connection.close();
  }
}

async function verifyPublicDocumentRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const contractAddressA = `0x${'a'.repeat(40)}`;
  const contractAddressB = `0x${'b'.repeat(40)}`;
  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--command',
    `
      insert into asset (id, network_id, contract_address, display_name, symbol, status)
      values
        ('asset-a', 'rh-chain', '${contractAddressA}', 'Asset A', 'ASA', 'observed'),
        ('asset-b', 'rh-chain', '${contractAddressB}', 'Asset B', 'ASB', 'observed');
      insert into public_manifest (
        id, asset_id, schema_version, version, publisher, issued_at,
        expires_at, content_sha256, signature
      ) values
        ('manifest-a', 'asset-a', '1.0.0', 'v1', 'publisher-a', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', '${shaA}', 'test-signature'),
        ('manifest-b', 'asset-b', '1.0.0', 'v1', 'publisher-b', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', '${shaB}', 'test-signature');
      insert into public_document (
        id, asset_id, manifest_id, title, version, public_url, sha256,
        source_label, publisher, rights_evidence_id, published_at
      ) values
        ('doc-a', 'asset-a', 'manifest-a', 'Current A', '2', 'https://issuer.example/current-a.pdf', '${shaA}', 'declared_by_issuer', 'publisher-a', 'rights-a', '2026-02-01T00:00:00Z'),
        ('doc-b', 'asset-a', 'manifest-a', 'Current B', '2', 'https://partner.example/current-b.pdf', '${shaB}', 'attested_by_partner', 'publisher-b', 'rights-b', '2026-02-01T00:00:00Z'),
        ('doc-c', 'asset-a', 'manifest-a', 'Earlier', '1', 'https://issuer.example/earlier.pdf', '${shaA}', 'declared_by_issuer', 'publisher-a', 'rights-c', '2026-01-15T00:00:00Z'),
        ('doc-other', 'asset-b', 'manifest-b', 'Other asset', '1', 'https://issuer.example/other.pdf', '${shaB}', 'declared_by_issuer', 'publisher-b', 'rights-other', '2026-03-01T00:00:00Z');
    `
  ]);

  const connection = connectPublicDocumentRepository(databaseUrl);
  const publicStateConnection = connectPublicStateRepository(databaseUrl);
  try {
    const documents = await connection.repository.listForAsset({
      assetId: 'asset-a',
      limit: 100
    });
    assertEqual(
      documents.map((document) => document.id),
      ['doc-a', 'doc-b', 'doc-c'],
      'Public document order and asset filter'
    );
    assertEqual(
      documents[1],
      {
        id: 'doc-b',
        assetId: 'asset-a',
        title: 'Current B',
        version: '2',
        url: 'https://partner.example/current-b.pdf',
        sha256: shaB,
        publishedAt: '2026-02-01T00:00:00.000Z',
        source: 'attested_by_partner',
        publisher: 'publisher-b',
        rightsEvidenceId: 'rights-b'
      },
      'Public document projection'
    );
    assertEqual(
      await connection.repository.listForAsset({
        assetId: 'missing-asset',
        limit: 100
      }),
      [],
      'Missing asset documents'
    );
    assertEqual(
      (
        await connection.repository.listForAsset({
          assetId: 'asset-a',
          limit: 2
        })
      ).map((document) => document.id),
      ['doc-a', 'doc-b'],
      'Public document query limit'
    );

    const app = buildApp({
      publicDocuments: connection.repository,
      publicState: publicStateConnection.repository
    });
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/assets/asset-a/documents'
      });
      if (response.statusCode !== 200) {
        throw new Error(
          `Unexpected document API status: ${response.statusCode}`
        );
      }
      const body = response.json<{ data: Array<{ id: string }> }>();
      assertEqual(
        body.data.map((document) => document.id),
        ['doc-a', 'doc-b', 'doc-c'],
        'Public document API projection'
      );
    } finally {
      await app.close();
    }

    let invalidIdentifierRejected = false;
    try {
      await connection.repository.listForAsset({
        assetId: 'invalid asset',
        limit: 100
      });
    } catch {
      invalidIdentifierRejected = true;
    }
    if (!invalidIdentifierRejected) {
      throw new Error('Invalid asset identifier was accepted.');
    }

    let invalidLimitRejected = false;
    try {
      await connection.repository.listForAsset({
        assetId: 'asset-a',
        limit: 101
      });
    } catch {
      invalidLimitRejected = true;
    }
    if (!invalidLimitRejected) {
      throw new Error('Invalid public document limit was accepted.');
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update public_document set public_url = 'not-a-url' where id = 'doc-a'"
    ]);
    let malformedRowRejected = false;
    try {
      await connection.repository.listForAsset({
        assetId: 'asset-a',
        limit: 100
      });
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed public document row was accepted.');
    }
  } finally {
    await connection.close();
    await publicStateConnection.close();
  }
}

async function verifyAssetHistoryRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const transactionA = `0x${'a'.repeat(64)}`;
  const transactionB = `0x${'b'.repeat(64)}`;
  const blockHash = `0x${'c'.repeat(64)}`;
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--command',
    `
      insert into chain_event (
        id, network_id, asset_id, transaction_hash, block_number, block_hash,
        log_index, event_name, finality, observed_at, finalized_at
      ) values
        ('event:history:a:10', 'rh-chain', 'asset-a', '${transactionA}', 10, '${blockHash}', 0, 'Transfer', 'final', '2026-07-14T00:00:00Z', '2026-07-14T00:01:00Z'),
        ('event:history:a:12', 'rh-chain', 'asset-a', '${transactionB}', 12, '${blockHash}', 1, 'PolicyApplied', 'final', '2026-07-14T00:02:00Z', '2026-07-14T00:03:00Z'),
        ('event:history:a:pending', 'rh-chain', 'asset-a', '${transactionA}', 13, '${blockHash}', 2, 'Transfer', 'pending', '2026-07-14T00:04:00Z', null),
        ('event:history:b:14', 'rh-chain', 'asset-b', '${transactionB}', 14, '${blockHash}', 3, 'Transfer', 'final', '2026-07-14T00:05:00Z', '2026-07-14T00:06:00Z');
    `
  ]);

  const connection = connectAssetHistoryRepository(databaseUrl);
  const publicStateConnection = connectPublicStateRepository(databaseUrl);
  try {
    const history = await connection.repository.listForAsset({
      assetId: 'asset-a',
      limit: 100
    });
    assertEqual(
      history.map((event) => event.id),
      ['event:history:a:12', 'event:history:a:10'],
      'Finalized asset history order and filter'
    );
    assertEqual(
      history[0],
      {
        id: 'event:history:a:12',
        assetId: 'asset-a',
        transactionHash: transactionB,
        blockNumber: '12',
        logIndex: 1,
        eventName: 'PolicyApplied',
        finality: 'final',
        observedAt: '2026-07-14T00:02:00.000Z',
        finalizedAt: '2026-07-14T00:03:00.000Z',
        source: 'observed_onchain'
      },
      'Public asset history projection'
    );
    assertEqual(
      (
        await connection.repository.listForAsset({
          assetId: 'asset-a',
          limit: 1
        })
      ).map((event) => event.id),
      ['event:history:a:12'],
      'Public asset history limit'
    );

    const app = buildApp({
      publicHistory: connection.repository,
      publicState: publicStateConnection.repository
    });
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/assets/asset-a/history'
      });
      assertEqual(response.statusCode, 200, 'Public asset history API status');
      assertEqual(
        response
          .json<{ data: Array<{ id: string }> }>()
          .data.map((event) => event.id),
        ['event:history:a:12', 'event:history:a:10'],
        'Public asset history API projection'
      );
    } finally {
      await app.close();
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update chain_event set event_name = 'invalid event' where id = 'event:history:a:12'"
    ]);
    let malformedRowRejected = false;
    try {
      await connection.repository.listForAsset({
        assetId: 'asset-a',
        limit: 100
      });
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed public asset history row was accepted.');
    }
  } finally {
    await connection.close();
    await publicStateConnection.close();
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "delete from chain_event where id like 'event:history:%'"
    ]);
  }
}

async function verifyPublicStateRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const connection = connectPublicStateRepository(databaseUrl);
  try {
    const catalog = await connection.repository.listAssets();
    assertEqual(
      catalog.data.map((asset) => asset.id),
      ['asset-a', 'asset-b'],
      'Public asset order'
    );
    assertEqual(catalog.qualified, false, 'Public asset qualification');
    assertEqual(
      catalog.data[0],
      {
        id: 'asset-a',
        name: 'Asset A',
        symbol: 'ASA',
        chainId: 4663,
        contractAddress: `0x${'a'.repeat(40)}`,
        status: 'observed',
        facts: [
          {
            category: 'contract',
            label: 'Contract identity',
            value: `0x${'a'.repeat(40)}`,
            source: 'observed_onchain',
            observedAt: '2026-07-14T00:00:00.000Z',
            reference: 'https://explorer.example/asset-a'
          }
        ]
      },
      'Public asset projection'
    );
    assertEqual(
      await connection.repository.findAsset('missing-asset'),
      null,
      'Missing public asset'
    );
    assertEqual(
      await connection.repository.findAsset(''),
      null,
      'Invalid public asset identifier'
    );

    const network = await connection.repository.getNetworkStatus();
    assertEqual(
      network,
      {
        networkName: 'Robinhood Chain',
        chainId: 4663,
        status: 'healthy',
        latestObservedBlock: 101,
        providerAgreement: 'agreed',
        accessEnabled: false,
        checkedAt: '2026-07-14T00:12:00.000Z'
      },
      'Qualified public network projection'
    );

    const manifestConnection = connectManifestAcceptanceRepository(databaseUrl);
    const qualificationConnection = connectQualificationRepository(databaseUrl);
    const assetBPayload = {
      manifestId: 'manifest:asset-b:qualification',
      schemaVersion: '1.0.0',
      issuedAt: '2026-07-14T00:00:00.000Z',
      expiresAt: '2027-07-14T00:00:00.000Z',
      publisherId: 'publisher:asset-b',
      approvalReferenceIds: ['approval:asset-b'],
      assetId: 'asset-b',
      name: 'Asset B',
      symbol: 'ASB',
      network: {
        name: 'Robinhood Chain' as const,
        chainId: 4663 as const,
        gasAsset: 'ETH' as const
      },
      contractAddress: `0x${'b'.repeat(40)}`,
      codeHash: 'd'.repeat(64),
      facts: [
        {
          category: 'contract',
          label: 'Contract identity',
          value: `0x${'b'.repeat(40)}`,
          source: 'observed_onchain' as const,
          observedAt: '2026-07-14T00:00:00.000Z',
          reference: 'https://explorer.example/asset-b'
        }
      ],
      documentVersionIds: ['doc-other']
    };
    try {
      await manifestConnection.repository.accept({
        kind: 'asset',
        subjectId: assetBPayload.assetId,
        manifestId: assetBPayload.manifestId,
        publisherId: assetBPayload.publisherId,
        issuedAt: assetBPayload.issuedAt,
        expiresAt: assetBPayload.expiresAt,
        payloadHash: '4'.repeat(64),
        algorithm: 'Ed25519',
        signerKeyId: 'key:asset-b',
        signature: Buffer.alloc(64, 4).toString('base64'),
        payload: assetBPayload
      });
      await qualificationConnection.repository.store({
        networkId: 'rh-chain',
        cycleStatus: 'processed',
        latestObservedBlock: '102',
        checkedAt: '2026-07-14T00:13:00.000Z',
        assets: [
          {
            assetId: 'asset-a',
            manifestId: 'manifest:asset-a:qualification',
            blockNumber: '102',
            state: 'matched',
            evidenceId: 'evidence:code:asset-a:102'
          },
          {
            assetId: assetBPayload.assetId,
            manifestId: assetBPayload.manifestId,
            blockNumber: '102',
            state: 'matched',
            evidenceId: 'evidence:code:asset-b:102'
          }
        ]
      });
    } finally {
      await manifestConnection.close();
      await qualificationConnection.close();
    }

    const qualifiedCatalog = await connection.repository.listAssets();
    assertEqual(
      qualifiedCatalog.qualified,
      true,
      'Complete public asset qualification'
    );
    assertEqual(
      qualifiedCatalog.data[1]?.facts,
      assetBPayload.facts,
      'Accepted manifest fact projection'
    );

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "insert into network (id, display_name, chain_id) values ('other-network', 'Other EVM', 31337)"
    ]);
    const ambiguousNetwork = await connection.repository.getNetworkStatus();
    assertEqual(
      {
        ...ambiguousNetwork,
        checkedAt: 'checked'
      },
      {
        networkName: null,
        chainId: null,
        status: 'unavailable',
        latestObservedBlock: null,
        providerAgreement: 'unknown',
        accessEnabled: false,
        checkedAt: 'checked'
      },
      'Ambiguous public network state'
    );
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "delete from network where id = 'other-network'"
    ]);

    const app = buildApp({ publicState: connection.repository });
    try {
      const assetsResponse = await app.inject({
        method: 'GET',
        url: '/assets'
      });
      const networkResponse = await app.inject({
        method: 'GET',
        url: '/network/status'
      });
      assertEqual(assetsResponse.statusCode, 200, 'Public asset API status');
      assertEqual(networkResponse.statusCode, 200, 'Public network API status');
      assertEqual(
        assetsResponse.json<{ qualified: boolean }>().qualified,
        true,
        'Public asset API qualification'
      );
    } finally {
      await app.close();
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update asset set contract_address = 'invalid' where id = 'asset-b'"
    ]);
    let malformedRowRejected = false;
    try {
      await connection.repository.listAssets();
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed public asset row was accepted.');
    }
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `update asset set contract_address = '0x${'b'.repeat(40)}' where id = 'asset-b'`
    ]);
  } finally {
    await connection.close();
  }
}

async function verifyManifestAcceptanceRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const connection = connectManifestAcceptanceRepository(databaseUrl);
  const payload = {
    manifestId: 'manifest:synthetic-acceptance:1',
    schemaVersion: '1.0.0',
    issuedAt: '2026-07-14T00:00:00.000Z',
    expiresAt: '2026-08-14T00:00:00.000Z',
    publisherId: 'publisher:synthetic',
    approvalReferenceIds: ['approval:synthetic'],
    capabilities: {
      OBSERVE_MAINNET_ENABLED: false,
      PARTNER_PASSPORT_ENABLED: false,
      ISSUER_STUDIO_ENABLED: false,
      RESTRICTED_ASSET_DEPLOYMENT_ENABLED: false,
      PARTNER_HANDOFF_ENABLED: false,
      INLINE_PERMIT_DVP_ENABLED: false,
      AUTHORIZED_TRANSFERS_ENABLED: false,
      RECORDKEEPER_SYNC_ENABLED: false,
      PUBLIC_VERIFICATION_ENABLED: false,
      VERIFIER_STAKING_ENABLED: false,
      VERIFIER_REWARDS_ENABLED: false,
      DINO_TOKEN_INTEGRATION_ENABLED: false,
      ROBINHOOD_APP_INTEGRATION_ENABLED: false,
      PUBLIC_PERMANENT_STORAGE_ENABLED: false,
      RETAIL_ECONOMIC_ACCESS_ENABLED: false,
      ASSET_WRAPPING_ENABLED: false,
      EMBEDDED_TRADING_ENABLED: false,
      PROTOCOL_FEES_ENABLED: false,
      DINO_STAKING_ENABLED: false,
      DINO_FEE_SHARING_ENABLED: false
    }
  };
  const candidate = {
    kind: 'capability' as const,
    subjectId: payload.publisherId,
    manifestId: payload.manifestId,
    publisherId: payload.publisherId,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    payloadHash: 'd'.repeat(64),
    algorithm: 'Ed25519' as const,
    signerKeyId: 'key:synthetic',
    signature: Buffer.alloc(64, 1).toString('base64'),
    payload
  };

  try {
    const accepted = await connection.repository.accept(candidate);
    assertEqual(accepted.status, 'accepted', 'Initial manifest acceptance');
    assertEqual(
      await connection.repository.find('capability', payload.publisherId),
      candidate,
      'Persisted manifest acceptance'
    );
  } finally {
    await connection.close();
  }

  const restarted = connectManifestAcceptanceRepository(databaseUrl);
  try {
    const replay = await restarted.repository.accept(candidate);
    assertEqual(replay.status, 'unchanged', 'Manifest replay');

    const newerPayload = {
      ...payload,
      manifestId: 'manifest:synthetic-acceptance:2',
      issuedAt: '2026-07-15T00:00:00.000Z'
    };
    const newer = {
      ...candidate,
      manifestId: newerPayload.manifestId,
      issuedAt: newerPayload.issuedAt,
      payloadHash: 'e'.repeat(64),
      payload: newerPayload
    };
    assertEqual(
      (await restarted.repository.accept(newer)).status,
      'accepted',
      'Newer manifest acceptance'
    );

    let rollbackRejected = false;
    try {
      await restarted.repository.accept(candidate);
    } catch (error) {
      rollbackRejected =
        error instanceof Error && error.message.includes('roll back');
    }
    if (!rollbackRejected) {
      throw new Error('Persisted manifest rollback was accepted.');
    }

    let conflictRejected = false;
    try {
      await restarted.repository.accept({
        ...newer,
        payloadHash: 'f'.repeat(64)
      });
    } catch (error) {
      conflictRejected =
        error instanceof Error && error.message.includes('conflicts');
    }
    if (!conflictRejected) {
      throw new Error('Same-time manifest conflict was accepted.');
    }

    const concurrentConnection =
      connectManifestAcceptanceRepository(databaseUrl);
    const thirdPayload = {
      ...payload,
      manifestId: 'manifest:synthetic-acceptance:3',
      issuedAt: '2026-07-16T00:00:00.000Z'
    };
    const fourthPayload = {
      ...payload,
      manifestId: 'manifest:synthetic-acceptance:4',
      issuedAt: '2026-07-17T00:00:00.000Z'
    };
    const third = {
      ...candidate,
      manifestId: thirdPayload.manifestId,
      issuedAt: thirdPayload.issuedAt,
      payloadHash: '1'.repeat(64),
      payload: thirdPayload
    };
    const fourth = {
      ...candidate,
      manifestId: fourthPayload.manifestId,
      issuedAt: fourthPayload.issuedAt,
      payloadHash: '2'.repeat(64),
      payload: fourthPayload
    };
    try {
      await Promise.allSettled([
        restarted.repository.accept(third),
        concurrentConnection.repository.accept(fourth)
      ]);
      assertEqual(
        await restarted.repository.find('capability', payload.publisherId),
        fourth,
        'Concurrent manifest ordering'
      );
    } finally {
      await concurrentConnection.close();
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update manifest_acceptance set payload = '{}'::jsonb where manifest_kind = 'capability'"
    ]);
    let malformedRowRejected = false;
    try {
      await restarted.repository.find('capability', payload.publisherId);
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed manifest acceptance row was accepted.');
    }
  } finally {
    await restarted.close();
  }
}

async function verifyQualificationRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const manifestConnection = connectManifestAcceptanceRepository(databaseUrl);
  const assetPayload = {
    manifestId: 'manifest:asset-a:qualification',
    schemaVersion: '1.0.0',
    issuedAt: '2026-07-14T00:00:00.000Z',
    expiresAt: '2027-07-14T00:00:00.000Z',
    publisherId: 'publisher:asset-a',
    approvalReferenceIds: ['approval:asset-a'],
    assetId: 'asset-a',
    name: 'Asset A',
    symbol: 'ASA',
    network: {
      name: 'Robinhood Chain' as const,
      chainId: 4663 as const,
      gasAsset: 'ETH' as const
    },
    contractAddress: `0x${'a'.repeat(40)}`,
    codeHash: 'c'.repeat(64),
    facts: [
      {
        category: 'contract',
        label: 'Contract identity',
        value: `0x${'a'.repeat(40)}`,
        source: 'observed_onchain' as const,
        observedAt: '2026-07-14T00:00:00.000Z',
        reference: 'https://explorer.example/asset-a'
      }
    ],
    documentVersionIds: ['doc-a']
  };
  await manifestConnection.repository.accept({
    kind: 'asset',
    subjectId: assetPayload.assetId,
    manifestId: assetPayload.manifestId,
    publisherId: assetPayload.publisherId,
    issuedAt: assetPayload.issuedAt,
    expiresAt: assetPayload.expiresAt,
    payloadHash: '3'.repeat(64),
    algorithm: 'Ed25519',
    signerKeyId: 'key:asset-a',
    signature: Buffer.alloc(64, 3).toString('base64'),
    payload: assetPayload
  });
  await manifestConnection.close();

  const connection = connectQualificationRepository(databaseUrl);
  const snapshot = {
    networkId: 'rh-chain',
    cycleStatus: 'processed' as const,
    latestObservedBlock: '100',
    checkedAt: '2026-07-14T00:10:00.000Z',
    assets: [
      {
        assetId: assetPayload.assetId,
        manifestId: assetPayload.manifestId,
        blockNumber: '100',
        state: 'matched' as const,
        evidenceId: 'evidence:code:asset-a:100'
      }
    ]
  };
  try {
    assertEqual(
      await connection.repository.store(snapshot),
      { status: 'stored' },
      'Initial qualification snapshot'
    );
    assertEqual(
      await connection.repository.store(snapshot),
      { status: 'unchanged' },
      'Qualification snapshot replay'
    );

    let rollbackRejected = false;
    try {
      await connection.repository.store({
        ...snapshot,
        checkedAt: '2026-07-14T00:09:00.000Z'
      });
    } catch (error) {
      rollbackRejected =
        error instanceof Error && error.message.includes('roll back');
    }
    if (!rollbackRejected) {
      throw new Error('Qualification snapshot rollback was accepted.');
    }

    let conflictRejected = false;
    try {
      await connection.repository.store({
        ...snapshot,
        cycleStatus: 'unqualified'
      });
    } catch (error) {
      conflictRejected =
        error instanceof Error && error.message.includes('conflicts');
    }
    if (!conflictRejected) {
      throw new Error('Qualification snapshot conflict was accepted.');
    }

    let manifestMismatchRejected = false;
    try {
      await connection.repository.store({
        ...snapshot,
        checkedAt: '2026-07-14T00:11:00.000Z',
        assets: [{ ...snapshot.assets[0], manifestId: 'manifest:wrong' }]
      });
    } catch (error) {
      manifestMismatchRejected =
        error instanceof Error && error.message.includes('accepted manifest');
    }
    if (!manifestMismatchRejected) {
      throw new Error('Qualification manifest mismatch was accepted.');
    }

    const newer = {
      ...snapshot,
      latestObservedBlock: '101',
      checkedAt: '2026-07-14T00:12:00.000Z',
      assets: [{ ...snapshot.assets[0], blockNumber: '101' }]
    };
    assertEqual(
      await connection.repository.store(newer),
      { status: 'stored' },
      'Newer qualification snapshot'
    );

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update asset_code_state set evidence_id = 'invalid evidence' where asset_id = 'asset-a'"
    ]);
    let malformedRowRejected = false;
    try {
      await connection.repository.store(newer);
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed qualification row was accepted.');
    }
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      "update asset_code_state set evidence_id = 'evidence:code:asset-a:100' where asset_id = 'asset-a'"
    ]);
  } finally {
    await connection.close();
  }
}

async function verifyObservationRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const networkId = 'rh-chain';
  const anchor99 = `0x${'9'.repeat(64)}`;
  const block100 = `0x${'a'.repeat(64)}`;
  const transactionHash = `0x${'4'.repeat(64)}`;
  const initialCursor = {
    networkId,
    nextBlock: '100',
    anchorBlock: '99',
    anchorHash: anchor99,
    updatedAt: '2026-07-14T00:00:00.000Z'
  };
  const initialConnection = connectObservationRepository(databaseUrl);
  try {
    assertEqual(
      await initialConnection.repository.initializeCursor(initialCursor),
      initialCursor,
      'Initial observation cursor'
    );
  } finally {
    await initialConnection.close();
  }

  const connection = connectObservationRepository(databaseUrl);
  const pendingEvent = {
    id: 'event:synthetic:100:0',
    networkId,
    assetId: 'asset-a',
    transactionHash,
    blockNumber: '100',
    blockHash: block100,
    logIndex: 0,
    eventName: 'Transfer',
    finality: 'pending' as const,
    observedAt: '2026-07-14T00:00:10.000Z',
    finalizedAt: null
  };
  const cursor101 = {
    networkId,
    nextBlock: '101',
    anchorBlock: '100',
    anchorHash: block100,
    updatedAt: '2026-07-14T00:01:00.000Z'
  };
  try {
    assertEqual(
      await connection.repository.findCursor(networkId),
      initialCursor,
      'Restarted observation cursor'
    );
    assertEqual(
      await connection.repository.commitBatch({
        expectedNextBlock: '100',
        cursor: cursor101,
        events: [pendingEvent]
      }),
      cursor101,
      'Observation batch cursor'
    );
    assertEqual(
      await connection.repository.listEventsFrom(networkId, '100'),
      [pendingEvent],
      'Pending observation event'
    );

    let staleWriterRejected = false;
    try {
      await connection.repository.commitBatch({
        expectedNextBlock: '100',
        cursor: { ...cursor101, updatedAt: '2026-07-14T00:02:00.000Z' },
        events: []
      });
    } catch (error) {
      staleWriterRejected =
        error instanceof Error && error.message.includes('changed');
    }
    if (!staleWriterRejected) {
      throw new Error('Stale observation writer was accepted.');
    }

    const rewind100 = {
      ...initialCursor,
      updatedAt: '2026-07-14T00:03:00.000Z'
    };
    await connection.repository.rewindCursor({
      expectedNextBlock: '101',
      cursor: rewind100
    });
    const replayCursor101 = {
      ...cursor101,
      updatedAt: '2026-07-14T00:04:00.000Z'
    };
    await connection.repository.commitBatch({
      expectedNextBlock: '100',
      cursor: replayCursor101,
      events: [pendingEvent]
    });
    assertEqual(
      (await connection.repository.listEventsFrom(networkId, '0')).length,
      1,
      'Idempotent event replay'
    );

    await connection.repository.rewindCursor({
      expectedNextBlock: '101',
      cursor: { ...rewind100, updatedAt: '2026-07-14T00:05:00.000Z' }
    });
    const finalizedEvent = {
      ...pendingEvent,
      finality: 'final' as const,
      finalizedAt: '2026-07-14T00:06:00.000Z'
    };
    await connection.repository.commitBatch({
      expectedNextBlock: '100',
      cursor: { ...cursor101, updatedAt: '2026-07-14T00:06:00.000Z' },
      events: [finalizedEvent]
    });
    assertEqual(
      await connection.repository.listEventsFrom(networkId, '100'),
      [finalizedEvent],
      'Final observation replay'
    );

    await connection.repository.rewindCursor({
      expectedNextBlock: '101',
      cursor: { ...rewind100, updatedAt: '2026-07-14T00:07:00.000Z' }
    });
    let conflictRejected = false;
    try {
      await connection.repository.commitBatch({
        expectedNextBlock: '100',
        cursor: { ...cursor101, updatedAt: '2026-07-14T00:08:00.000Z' },
        events: [
          {
            ...finalizedEvent,
            blockHash: `0x${'b'.repeat(64)}`
          }
        ]
      });
    } catch (error) {
      conflictRejected =
        error instanceof Error && error.message.includes('Conflicting');
    }
    if (!conflictRejected) {
      throw new Error('Conflicting observation identity was accepted.');
    }
    assertEqual(
      await connection.repository.findCursor(networkId),
      { ...rewind100, updatedAt: '2026-07-14T00:07:00.000Z' },
      'Failed batch cursor rollback'
    );
    assertEqual(
      await connection.repository.listEventsFrom(networkId, '100'),
      [finalizedEvent],
      'Failed batch event rollback'
    );

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `update chain_event set transaction_hash = 'invalid' where id = '${pendingEvent.id}'`
    ]);
    let malformedRowRejected = false;
    try {
      await connection.repository.listEventsFrom(networkId, '100');
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed chain event row was accepted.');
    }
  } finally {
    await connection.close();
  }
}

async function verifyAlertRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const critical = {
    id: 'alert:code:synthetic',
    networkId: 'rh-chain',
    assetId: 'asset-a',
    type: 'code' as const,
    severity: 'critical' as const,
    status: 'open' as const,
    evidenceEventId: 'event:synthetic:100:0',
    openedAt: '2026-07-14T00:00:10.000Z'
  };
  const warning = {
    ...critical,
    id: 'alert:role:synthetic',
    type: 'role' as const,
    severity: 'warning' as const,
    evidenceEventId: null,
    openedAt: '2026-07-14T00:02:00.000Z'
  };
  const provider = {
    ...warning,
    id: 'alert:provider:synthetic',
    assetId: null,
    type: 'provider' as const,
    openedAt: '2026-07-14T00:03:00.000Z'
  };

  const initial = connectAlertRepository(databaseUrl);
  try {
    assertEqual(
      (await initial.repository.store(critical)).status,
      'inserted',
      'Initial critical alert'
    );
    await initial.repository.store(warning);
    await initial.repository.store(provider);
  } finally {
    await initial.close();
  }

  const restarted = connectAlertRepository(databaseUrl);
  const publicStateConnection = connectPublicStateRepository(databaseUrl);
  try {
    assertEqual(
      await restarted.repository.store(critical),
      { alert: critical, status: 'unchanged' },
      'Restarted alert replay'
    );
    assertEqual(
      (await restarted.repository.listOpen({ networkId: 'rh-chain' })).map(
        (alert) => alert.id
      ),
      [critical.id, provider.id, warning.id],
      'Alert severity and time order'
    );
    assertEqual(
      await restarted.repository.listOpen({
        networkId: 'rh-chain',
        assetId: 'asset-a'
      }),
      [critical, warning],
      'Alert asset filter'
    );
    assertEqual(
      await restarted.repository.listOpen({
        networkId: 'rh-chain',
        limit: 1
      }),
      [critical],
      'Alert result limit'
    );

    const app = buildApp({
      publicAlerts: restarted.repository,
      publicState: publicStateConnection.repository
    });
    try {
      const globalResponse = await app.inject({
        method: 'GET',
        url: '/alerts'
      });
      assertEqual(globalResponse.statusCode, 200, 'Global alert API status');
      assertEqual(
        globalResponse
          .json<{ data: Array<{ id: string }> }>()
          .data.map((alert) => alert.id),
        [critical.id, provider.id, warning.id],
        'Global alert API order'
      );

      const assetResponse = await app.inject({
        method: 'GET',
        url: '/assets/asset-a/alerts'
      });
      assertEqual(assetResponse.statusCode, 200, 'Asset alert API status');
      assertEqual(
        assetResponse
          .json<{ data: Array<{ id: string }> }>()
          .data.map((alert) => alert.id),
        [critical.id, warning.id],
        'Asset alert API filter'
      );
    } finally {
      await app.close();
    }
    assertEqual(
      await restarted.repository.findById('alert:missing'),
      null,
      'Missing alert'
    );

    let conflictRejected = false;
    try {
      await restarted.repository.store({
        ...critical,
        severity: 'warning'
      });
    } catch (error) {
      conflictRejected =
        error instanceof Error && error.message.includes('conflicts');
    }
    if (!conflictRejected) {
      throw new Error('Conflicting alert replay was accepted.');
    }
    assertEqual(
      await restarted.repository.findById(critical.id),
      critical,
      'Conflicting alert replay preservation'
    );

    let provenanceRejected = false;
    try {
      await restarted.repository.store({
        ...critical,
        id: 'alert:code:mismatched-evidence',
        assetId: 'asset-b'
      });
    } catch (error) {
      provenanceRejected =
        error instanceof Error && error.message.includes('provenance');
    }
    if (!provenanceRejected) {
      throw new Error('Mismatched alert evidence was accepted.');
    }
    assertEqual(
      await restarted.repository.findById('alert:code:mismatched-evidence'),
      null,
      'Rejected alert evidence persistence'
    );

    let invalidIdentifierRejected = false;
    try {
      await restarted.repository.findById('invalid alert');
    } catch {
      invalidIdentifierRejected = true;
    }
    if (!invalidIdentifierRejected) {
      throw new Error('Invalid alert identifier was accepted.');
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `
        insert into alert (
          id, network_id, asset_id, type, severity, status,
          evidence_event_id, opened_at
        ) values (
          'alert:malformed:parser-boundary', 'rh-chain', 'asset-a',
          'unsupported', 'warning', 'open', null,
          '2026-07-14T00:04:00.000Z'
        )
      `
    ]);
    let malformedRowRejected = false;
    try {
      await restarted.repository.listOpen({ networkId: 'rh-chain' });
    } catch {
      malformedRowRejected = true;
    }
    if (!malformedRowRejected) {
      throw new Error('Malformed alert row was accepted.');
    }
  } finally {
    await restarted.close();
    await publicStateConnection.close();
  }
}

async function verifyNotificationOutbox(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const alert = {
    id: 'alert:notification:synthetic',
    networkId: 'rh-chain',
    assetId: 'asset-a',
    type: 'code' as const,
    severity: 'critical' as const,
    status: 'open' as const,
    evidenceEventId: 'event:synthetic:100:0',
    openedAt: '2026-07-14T00:04:00.000Z'
  };
  const connection = connectAlertRepository(databaseUrl);
  const outbox = connection.outbox;
  let envelope: NotificationEnvelope | null;

  try {
    const first = await connection.repository.store(alert);
    const replay = await connection.repository.store(alert);
    assertEqual(first.status, 'inserted', 'Initial notification outbox alert');
    assertEqual(replay.status, 'unchanged', 'Notification outbox alert replay');
    envelope = await outbox.findByAlertId(alert.id);
    if (!envelope) {
      throw new Error('Notification outbox row was not persisted.');
    }
    assertEqual(envelope.alert, alert, 'Notification outbox alert payload');

    const readOutbox = () =>
      queryScalar(
        commands,
        databaseUrl,
        "select id from notification_outbox where alert_id = 'alert:notification:synthetic'"
      );
    await expectSqlRejection(
      commands,
      databaseUrl,
      'update notification_outbox set enqueued_at = now()',
      'Notification outbox update',
      readOutbox
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      'delete from notification_outbox',
      'Notification outbox delete',
      readOutbox
    );

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
      create function reject_notification_outbox_test_insert() returns trigger
      language plpgsql as $$ begin raise exception 'test outbox failure'; end $$;
      create trigger notification_outbox_test_insert
      before insert on notification_outbox for each row
      execute function reject_notification_outbox_test_insert();
      `
    ]);
    const failedAlert = { ...alert, id: 'alert:notification:failed' };
    let rejected = false;
    try {
      await connection.repository.store(failedAlert);
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error('Deliberate notification outbox failure was accepted.');
    }
    assertEqual(
      await connection.repository.findPersistedById(failedAlert.id),
      null,
      'Failed notification outbox alert rollback'
    );
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
      drop trigger notification_outbox_test_insert on notification_outbox;
      drop function reject_notification_outbox_test_insert();
      `
    ]);
  } finally {
    await connection.close();
  }

  const restarted = connectAlertRepository(databaseUrl);
  try {
    assertEqual(
      await restarted.repository.store(alert),
      { alert, status: 'unchanged' },
      'Restarted notification outbox replay'
    );
    assertEqual(
      await restarted.outbox.findByAlertId(alert.id),
      envelope,
      'Restarted canonical notification envelope'
    );
  } finally {
    await restarted.close();
  }
}

async function verifyNotificationOutboxRollback(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  let rejected = false;
  try {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--file',
      join(migrationsDirectory, '008_notification_outbox.down.sql')
    ]);
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error('Notification outbox rollback was accepted with evidence.');
  }
}

function publicFindingFixture(
  suffix: string,
  sharedEvidence?: ReturnType<typeof createPublicEvidence>
) {
  const first =
    sharedEvidence ??
    createPublicEvidence({
      category: 'chain_state',
      sourceRef: `chain:4663:block:${suffix}`,
      digest: 'a'.repeat(64),
      publishedAt: '2026-07-18T02:00:00.000Z'
    });
  const second = createPublicEvidence({
    category: 'public_document',
    sourceRef: `document:public:${suffix}`,
    digest: 'b'.repeat(64),
    publishedAt: '2026-07-18T02:01:00.000Z'
  });
  return createPublicFinding({
    submitterRef: `submitter:public:${suffix}`,
    type: 'source_conflict',
    summaryCode: 'conflicting_public_source',
    policyVersion: '1.0.0',
    state: 'open',
    openedAt: '2026-07-18T02:02:00.000Z',
    evidence: [first, second]
  });
}

function publicFindingResponseFixture(
  finding: ReturnType<typeof publicFindingFixture>,
  suffix: string,
  sharedEvidence?: ReturnType<typeof createPublicEvidence>
) {
  const first =
    sharedEvidence ??
    createPublicEvidence({
      category: 'public_document',
      sourceRef: `document:public:response:${suffix}`,
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T03:00:00.000Z'
    });
  const second = createPublicEvidence({
    category: 'public_official_statement',
    sourceRef: `statement:public:response:${suffix}`,
    digest: 'd'.repeat(64),
    publishedAt: '2026-07-18T03:01:00.000Z'
  });
  return createPublicFindingResponse({
    finding,
    responderRef: `responder:public:${suffix}`,
    kind: 'evidence_submission',
    policyVersion: '1.0.0',
    respondedAt: '2026-07-18T03:02:00.000Z',
    evidence: [first, second]
  });
}

function publicFindingCorrectionFixture(
  finding: ReturnType<typeof publicFindingFixture>,
  suffix: string,
  sharedEvidence?: ReturnType<typeof createPublicEvidence>
) {
  const first =
    sharedEvidence ??
    createPublicEvidence({
      category: 'public_document',
      sourceRef: `document:public:correction:${suffix}`,
      digest: 'e'.repeat(64),
      publishedAt: '2026-07-18T04:00:00.000Z'
    });
  const second = createPublicEvidence({
    category: 'public_official_statement',
    sourceRef: `statement:public:correction:${suffix}`,
    digest: 'f'.repeat(64),
    publishedAt: '2026-07-18T04:01:00.000Z'
  });
  return createPublicFindingCorrection({
    finding,
    proposerRef: `proposer:public:${suffix}`,
    policyVersion: '1.0.0',
    proposedAt: '2026-07-18T04:02:00.000Z',
    replacesEvidenceIds: finding.evidence.map(({ id }) => id),
    replacementEvidence: [first, second]
  });
}

function rehashPublicFindingCorrection(
  content: Omit<
    ReturnType<typeof createPublicFindingCorrection>,
    'id' | 'evidenceHash'
  >
) {
  const hash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
  const id = `correction:${hash(content)}`;
  return publicFindingCorrectionSchema.parse({
    id,
    ...content,
    evidenceHash: hash({ id, ...content })
  });
}

function rehashPublicFindingChallenge(
  content: Omit<
    ReturnType<typeof createPublicFindingChallenge>,
    'id' | 'evidenceHash'
  >
) {
  const hash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
  const id = `challenge:${hash(content)}`;
  return publicFindingChallengeSchema.parse({
    id,
    ...content,
    evidenceHash: hash({ id, ...content })
  });
}

function rehashPublicFindingModerationSignal(
  content: Omit<
    ReturnType<typeof createPublicFindingModerationSignal>,
    'id' | 'signalHash'
  >
) {
  const hash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
  const id = `moderation-signal:${hash(content)}`;
  return publicFindingModerationSignalSchema.parse({
    id,
    ...content,
    signalHash: hash({ id, ...content })
  });
}

async function verifyPublicVerificationFindingRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const firstSql = postgres(databaseUrl);
  const secondSql = postgres(databaseUrl);
  const lockSql = postgres(databaseUrl);
  const observerSql = postgres(databaseUrl);
  const firstRepository = createPublicVerificationFindingRepository(firstSql);
  const secondRepository = createPublicVerificationFindingRepository(secondSql);
  try {
    const downMigration = (
      await readFile(
        join(
          migrationsDirectory,
          '010_public_verification_foundation.down.sql'
        ),
        'utf8'
      )
    ).toLowerCase();
    const lockStatements = [
      ...downMigration.matchAll(
        /lock table public_verification_(?:finding|evidence) in access exclusive mode;/g
      )
    ].map(([statement]) => statement);
    assertEqual(
      lockStatements,
      [
        'lock table public_verification_finding in access exclusive mode;',
        'lock table public_verification_evidence in access exclusive mode;'
      ],
      'Public verification down migration lock order'
    );

    let releaseLocks = () => {};
    let locksAcquired = () => {};
    let locksRejected: (error: unknown) => void = () => {};
    const release = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const acquired = new Promise<void>((resolve, reject) => {
      locksAcquired = resolve;
      locksRejected = reject;
    });
    const lockTransaction = lockSql.begin(async (tx) => {
      try {
        for (const statement of lockStatements) {
          await tx.unsafe(statement);
        }
        locksAcquired();
        await release;
      } catch (error) {
        locksRejected(error);
        throw error;
      }
    });
    const lockedFinding = publicFindingFixture('down-lock');
    let insertFinished = false;
    let insertStarted = false;
    let insert: Promise<void> | undefined;
    try {
      await acquired;
      insert = secondRepository.savePublicFinding(lockedFinding).finally(() => {
        insertFinished = true;
      });
      void insert.catch(() => {});
      insertStarted = true;

      const deadline = Date.now() + 5_000;
      let waitingForFindingLock = false;
      while (!waitingForFindingLock) {
        const rows = await observerSql<{ waiting: boolean }[]>`
          select exists (
            select 1
            from pg_locks waiting_lock
            join pg_class locked_relation
              on locked_relation.oid = waiting_lock.relation
            where not waiting_lock.granted
              and locked_relation.relname = 'public_verification_finding'
          ) as waiting
        `;
        waitingForFindingLock = rows[0]?.waiting === true;
        if (!waitingForFindingLock) {
          if (Date.now() >= deadline) {
            throw new Error(
              'Repository insert did not wait for the public finding lock.'
            );
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      assertEqual(
        insertFinished,
        false,
        'Public finding insert remains blocked by down migration lock'
      );
    } finally {
      releaseLocks();
      try {
        await lockTransaction;
      } finally {
        if (insertStarted && insert) await insert;
      }
    }

    assertEqual(
      await firstRepository.getPublicFinding(lockedFinding.id),
      lockedFinding,
      'Public finding insert completes after down migration lock release'
    );

    const original = publicFindingFixture('original');
    await firstRepository.savePublicFinding(original);
    assertEqual(
      await firstRepository.getPublicFinding(original.id),
      original,
      'Public finding round trip'
    );
    await firstRepository.savePublicFinding(original);

    const concurrent = publicFindingFixture('concurrent');
    const outcomes = await Promise.allSettled([
      firstRepository.savePublicFinding(concurrent),
      secondRepository.savePublicFinding(concurrent)
    ]);
    assertEqual(
      outcomes.map((result) => result.status),
      ['fulfilled', 'fulfilled'],
      'Concurrent public finding replay'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_finding where id = '${concurrent.id}'`
      ),
      '1',
      'Concurrent public finding row count'
    );

    const shared = original.evidence[0];
    const sharedFinding = publicFindingFixture('shared', shared);
    await firstRepository.savePublicFinding(sharedFinding);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_evidence where evidence_id = '${shared.id}'`
      ),
      '2',
      'Shared public evidence relationship count'
    );

    const rollbackFinding = publicFindingFixture('rollback');
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
        create function reject_public_evidence_test_insert() returns trigger
        language plpgsql as $$ begin raise exception 'test evidence failure'; end $$;
        create trigger reject_public_evidence_test_insert
        before insert on public_verification_evidence
        for each row when (new.ordinal = 1)
        execute function reject_public_evidence_test_insert();
      `
    ]);
    try {
      let rejected = false;
      try {
        await firstRepository.savePublicFinding(rollbackFinding);
      } catch {
        rejected = true;
      }
      if (!rejected) {
        throw new Error('Public finding partial write was accepted.');
      }
      assertEqual(
        await queryScalar(
          commands,
          databaseUrl,
          `select concat_ws('|',
            (select count(*) from public_verification_finding where id = '${rollbackFinding.id}'),
            (select count(*) from public_verification_evidence where finding_id = '${rollbackFinding.id}')
          )`
        ),
        '0|0',
        'Public finding evidence rollback'
      );
    } finally {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          drop trigger reject_public_evidence_test_insert on public_verification_evidence;
          drop function reject_public_evidence_test_insert();
        `
      ]);
    }

    const readOriginalState = () =>
      queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_finding where id = '${original.id}'),
          (select count(*) from public_verification_evidence where finding_id = '${original.id}')
        )`
      );
    for (const [table, mutation] of [
      ['public_verification_finding', 'evidence_hash'],
      ['public_verification_evidence', 'evidence_hash']
    ] as const) {
      await expectSqlRejection(
        commands,
        databaseUrl,
        `update ${table} set ${mutation} = '${'0'.repeat(64)}'`,
        `${table} update`,
        readOriginalState
      );
      await expectSqlRejection(
        commands,
        databaseUrl,
        `delete from ${table}`,
        `${table} delete`,
        readOriginalState
      );
    }

    async function expectStoredPublicFindingInvalid(
      description: string,
      mutate: () => Promise<unknown>,
      restore: () => Promise<unknown>
    ): Promise<void> {
      let findingTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      let mutationApplied = false;
      try {
        await firstSql`alter table public_verification_finding disable trigger public_verification_finding_immutable`;
        findingTriggerDisabled = true;
        await firstSql`alter table public_verification_evidence disable trigger public_verification_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await mutate();
        mutationApplied = true;
        let code: string | undefined;
        try {
          await firstRepository.getPublicFinding(original.id);
        } catch (error) {
          code =
            error instanceof PublicVerificationRepositoryError
              ? error.code
              : undefined;
        }
        assertEqual(code, 'stored_record_invalid', description);
      } finally {
        try {
          if (mutationApplied) await restore();
        } finally {
          try {
            if (evidenceTriggerDisabled) {
              await firstSql`alter table public_verification_evidence enable trigger public_verification_evidence_immutable`;
            }
          } finally {
            if (findingTriggerDisabled) {
              await firstSql`alter table public_verification_finding enable trigger public_verification_finding_immutable`;
            }
          }
        }
      }
    }

    await expectStoredPublicFindingInvalid(
      'Stored public finding count mismatch',
      () => firstSql`
        update public_verification_finding set evidence_count = 1
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_finding
        set evidence_count = ${original.evidence.length}
        where id = ${original.id}
      `
    );
    await expectStoredPublicFindingInvalid(
      'Stored public finding ordinal gap',
      () => firstSql`
        update public_verification_evidence set ordinal = ordinal + 5
        where finding_id = ${original.id}
      `,
      async () => {
        for (const [ordinal, item] of original.evidence.entries()) {
          await firstSql`
            update public_verification_evidence set ordinal = ${ordinal}
            where finding_id = ${original.id} and evidence_id = ${item.id}
          `;
        }
      }
    );
    await expectStoredPublicFindingInvalid(
      'Stored public finding hash mismatch',
      () => firstSql`
        update public_verification_finding set evidence_hash = ${'0'.repeat(64)}
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_finding set evidence_hash = ${original.evidenceHash}
        where id = ${original.id}
      `
    );
    await expectStoredPublicFindingInvalid(
      'Stored public evidence hash mismatch',
      () => firstSql`
        update public_verification_evidence set evidence_hash = ${'0'.repeat(64)}
        where finding_id = ${original.id} and ordinal = 0
      `,
      () => firstSql`
        update public_verification_evidence set evidence_hash = ${original.evidence[0].evidenceHash}
        where finding_id = ${original.id} and ordinal = 0
      `
    );

    const beforeDown = await queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from public_verification_finding),
        (select count(*) from public_verification_evidence)
      )`
    );
    let downRejected = false;
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--file',
        join(migrationsDirectory, '010_public_verification_foundation.down.sql')
      ]);
    } catch {
      downRejected = true;
    }
    if (!downRejected) {
      throw new Error(
        'Public verification rollback was accepted with records.'
      );
    }
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_finding),
          (select count(*) from public_verification_evidence)
        )`
      ),
      beforeDown,
      'Public verification rollback preservation'
    );

    await runMigrations(databaseUrl);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '010_public_verification_foundation.sql'"
      ),
      '1',
      'Public verification migration ledger'
    );
  } finally {
    try {
      await observerSql.end();
    } finally {
      try {
        await lockSql.end();
      } finally {
        try {
          await secondSql.end();
        } finally {
          await firstSql.end();
        }
      }
    }
  }
}

async function verifyPublicVerificationResponseRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const firstSql = postgres(databaseUrl);
  const secondSql = postgres(databaseUrl);
  const lockSql = postgres(databaseUrl);
  const observerSql = postgres(databaseUrl);
  const responseSaveSql = postgres(databaseUrl, { max: 1 });
  const findingRepository = createPublicVerificationFindingRepository(firstSql);
  const firstRepository = createPublicVerificationResponseRepository(firstSql);
  const secondRepository =
    createPublicVerificationResponseRepository(secondSql);
  const responseSaveRepository =
    createPublicVerificationResponseRepository(responseSaveSql);
  try {
    const parent = publicFindingFixture('response-parent');
    await findingRepository.savePublicFinding(parent);

    const missingParent = publicFindingFixture('response-missing-parent');
    const missingParentResponse = publicFindingResponseFixture(
      missingParent,
      'missing-parent'
    );
    let missingParentCode: string | undefined;
    try {
      await firstRepository.savePublicFindingResponse(missingParentResponse);
    } catch (error) {
      missingParentCode =
        error instanceof PublicVerificationResponseRepositoryError
          ? error.code
          : undefined;
    }
    assertEqual(
      missingParentCode,
      'finding_unavailable',
      'Missing response parent rejection'
    );

    const original = publicFindingResponseFixture(parent, 'original');
    assertEqual(
      await firstRepository.getPublicFindingResponse(original.id),
      undefined,
      'Missing public finding response'
    );
    await firstRepository.savePublicFindingResponse(original);
    assertEqual(
      await firstRepository.getPublicFindingResponse(original.id),
      original,
      'Public finding response round trip'
    );
    await firstRepository.savePublicFindingResponse(original);

    const concurrent = publicFindingResponseFixture(parent, 'concurrent');
    const outcomes = await Promise.allSettled([
      firstRepository.savePublicFindingResponse(concurrent),
      secondRepository.savePublicFindingResponse(concurrent)
    ]);
    assertEqual(
      outcomes.map((result) => result.status),
      ['fulfilled', 'fulfilled'],
      'Concurrent public finding response replay'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_response where id = '${concurrent.id}'`
      ),
      '1',
      'Concurrent public finding response row count'
    );

    const shared = original.evidence[0];
    const sharedResponse = publicFindingResponseFixture(
      parent,
      'shared',
      shared
    );
    await firstRepository.savePublicFindingResponse(sharedResponse);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_response_evidence where evidence_id = '${shared.id}'`
      ),
      '2',
      'Shared response evidence relationship count'
    );

    const readMissingParentState = () =>
      queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_response where id = 'response:${'0'.repeat(64)}'`
      );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into public_verification_response (
        id, finding_id, responder_ref, kind, policy_version, responded_at,
        evidence_hash, evidence_count
      ) values (
        'response:${'0'.repeat(64)}', 'finding:${'0'.repeat(64)}',
        'responder:missing', 'acknowledgement', '1.0.0', now(),
        '${'0'.repeat(64)}', 1
      )`,
      'Public response missing parent foreign key',
      readMissingParentState
    );

    const rollbackResponse = publicFindingResponseFixture(parent, 'rollback');
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          create function reject_public_response_evidence_test_insert()
          returns trigger language plpgsql as $$
          begin raise exception 'test response evidence failure'; end;
          $$;
          create trigger reject_public_response_evidence_test_insert
          before insert on public_verification_response_evidence
          for each row when (new.ordinal = 1)
          execute function reject_public_response_evidence_test_insert();
        `
      ]);
      let rejected = false;
      try {
        await firstRepository.savePublicFindingResponse(rollbackResponse);
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('Response partial write was accepted.');
      assertEqual(
        await queryScalar(
          commands,
          databaseUrl,
          `select concat_ws('|',
            (select count(*) from public_verification_response where id = '${rollbackResponse.id}'),
            (select count(*) from public_verification_response_evidence where response_id = '${rollbackResponse.id}')
          )`
        ),
        '0|0',
        'Public response evidence rollback'
      );
    } finally {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          drop trigger if exists reject_public_response_evidence_test_insert
          on public_verification_response_evidence;
          drop function if exists reject_public_response_evidence_test_insert();
        `
      ]);
    }

    const readOriginalState = () =>
      queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_response where id = '${original.id}'),
          (select count(*) from public_verification_response_evidence where response_id = '${original.id}')
        )`
      );
    for (const [table, column] of [
      ['public_verification_response', 'evidence_hash'],
      ['public_verification_response_evidence', 'evidence_hash']
    ] as const) {
      await expectSqlRejection(
        commands,
        databaseUrl,
        `update ${table} set ${column} = '${'0'.repeat(64)}'`,
        `${table} update`,
        readOriginalState
      );
      await expectSqlRejection(
        commands,
        databaseUrl,
        `delete from ${table}`,
        `${table} delete`,
        readOriginalState
      );
    }

    async function expectStoredPublicResponseInvalid(
      description: string,
      mutate: () => Promise<unknown>,
      restore: () => Promise<unknown>
    ): Promise<void> {
      let responseTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      let mutationApplied = false;
      try {
        await firstSql`alter table public_verification_response disable trigger public_verification_response_immutable`;
        responseTriggerDisabled = true;
        await firstSql`alter table public_verification_response_evidence disable trigger public_verification_response_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await mutate();
        mutationApplied = true;
        let code: string | undefined;
        try {
          await firstRepository.getPublicFindingResponse(original.id);
        } catch (error) {
          code =
            error instanceof PublicVerificationResponseRepositoryError
              ? error.code
              : undefined;
        }
        assertEqual(code, 'stored_record_invalid', description);
      } finally {
        try {
          if (mutationApplied) await restore();
        } finally {
          try {
            if (evidenceTriggerDisabled) {
              await firstSql`alter table public_verification_response_evidence enable trigger public_verification_response_evidence_immutable`;
            }
          } finally {
            if (responseTriggerDisabled) {
              await firstSql`alter table public_verification_response enable trigger public_verification_response_immutable`;
            }
          }
        }
      }
    }

    await expectStoredPublicResponseInvalid(
      'Stored public response count mismatch',
      () => firstSql`
        update public_verification_response set evidence_count = 1
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_response
        set evidence_count = ${original.evidence.length}
        where id = ${original.id}
      `
    );
    await expectStoredPublicResponseInvalid(
      'Stored public response ordinal gap',
      () => firstSql`
        update public_verification_response_evidence set ordinal = ordinal + 5
        where response_id = ${original.id}
      `,
      async () => {
        for (const [ordinal, item] of original.evidence.entries()) {
          await firstSql`
            update public_verification_response_evidence set ordinal = ${ordinal}
            where response_id = ${original.id} and evidence_id = ${item.id}
          `;
        }
      }
    );
    await expectStoredPublicResponseInvalid(
      'Stored public response hash mismatch',
      () => firstSql`
        update public_verification_response set evidence_hash = ${'0'.repeat(64)}
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_response set evidence_hash = ${original.evidenceHash}
        where id = ${original.id}
      `
    );
    await expectStoredPublicResponseInvalid(
      'Stored public response evidence hash mismatch',
      () => firstSql`
        update public_verification_response_evidence
        set evidence_hash = ${'0'.repeat(64)}
        where response_id = ${original.id} and ordinal = 0
      `,
      () => firstSql`
        update public_verification_response_evidence
        set evidence_hash = ${original.evidence[0].evidenceHash}
        where response_id = ${original.id} and ordinal = 0
      `
    );

    const otherParent = publicFindingFixture('response-other-parent');
    await findingRepository.savePublicFinding(otherParent);
    await expectStoredPublicResponseInvalid(
      'Stored public response parent mismatch',
      () => firstSql`
        update public_verification_response set finding_id = ${otherParent.id}
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_response set finding_id = ${parent.id}
        where id = ${original.id}
      `
    );

    const partial = publicFindingResponseFixture(parent, 'partial');
    let partialSetupTriggerDisabled = false;
    try {
      await firstSql`alter table public_verification_response disable trigger public_verification_response_immutable`;
      partialSetupTriggerDisabled = true;
      await firstSql`
        insert into public_verification_response (
          id, finding_id, responder_ref, kind, policy_version, responded_at,
          evidence_hash, evidence_count
        ) values (
          ${partial.id}, ${partial.findingId}, ${partial.responderRef},
          ${partial.kind}, ${partial.policyVersion}, ${partial.respondedAt},
          ${partial.evidenceHash}, ${partial.evidence.length}
        )
      `;
    } finally {
      if (partialSetupTriggerDisabled) {
        await firstSql`alter table public_verification_response enable trigger public_verification_response_immutable`;
      }
    }
    try {
      let partialCode: string | undefined;
      try {
        await firstRepository.savePublicFindingResponse(partial);
      } catch (error) {
        partialCode =
          error instanceof PublicVerificationResponseRepositoryError
            ? error.code
            : undefined;
      }
      assertEqual(
        partialCode,
        'stored_record_conflict',
        'Partial response replay rejection'
      );
      assertEqual(
        await queryScalar(
          commands,
          databaseUrl,
          `select count(*) from public_verification_response_evidence where response_id = '${partial.id}'`
        ),
        '0',
        'Partial response replay does not repair evidence'
      );
    } finally {
      let partialCleanupTriggerDisabled = false;
      try {
        await firstSql`alter table public_verification_response disable trigger public_verification_response_immutable`;
        partialCleanupTriggerDisabled = true;
        await firstSql`delete from public_verification_response where id = ${partial.id}`;
      } finally {
        if (partialCleanupTriggerDisabled) {
          await firstSql`alter table public_verification_response enable trigger public_verification_response_immutable`;
        }
      }
    }

    const downMigration = (
      await readFile(
        join(migrationsDirectory, '011_public_verification_response.down.sql'),
        'utf8'
      )
    ).toLowerCase();
    const lockStatements = [
      ...downMigration.matchAll(
        /lock table public_verification_response(?:_evidence)? in access exclusive mode;/g
      )
    ].map(([statement]) => statement);
    assertEqual(
      lockStatements,
      [
        'lock table public_verification_response in access exclusive mode;',
        'lock table public_verification_response_evidence in access exclusive mode;'
      ],
      'Public response down migration lock order'
    );

    let releaseLocks = () => {};
    let locksAcquired: (pid: number) => void = () => {};
    let locksRejected: (error: unknown) => void = () => {};
    const release = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const acquired = new Promise<number>((resolve, reject) => {
      locksAcquired = resolve;
      locksRejected = reject;
    });
    const lockTransaction = lockSql.begin(async (tx) => {
      try {
        for (const statement of lockStatements) await tx.unsafe(statement);
        const rows = await tx<{ pid: number }[]>`
          select pg_backend_pid() as pid
        `;
        const lockPid = rows[0]?.pid;
        if (lockPid === undefined) {
          throw new Error('Could not identify the down-lock backend.');
        }
        locksAcquired(lockPid);
        await release;
      } catch (error) {
        locksRejected(error);
        throw error;
      }
    });
    const lockedResponse = publicFindingResponseFixture(parent, 'down-lock');
    let insertFinished = false;
    let insertStarted = false;
    let insert: Promise<void> | undefined;
    try {
      const lockPid = await acquired;
      const insertPidRows = await responseSaveSql<{ pid: number }[]>`
        select pg_backend_pid() as pid
      `;
      const insertPid = insertPidRows[0]?.pid;
      if (insertPid === undefined) {
        throw new Error('Could not identify the response-save backend.');
      }
      insert = responseSaveRepository
        .savePublicFindingResponse(lockedResponse)
        .finally(() => {
          insertFinished = true;
        });
      void insert.catch(() => {});
      insertStarted = true;
      const deadline = Date.now() + 5_000;
      let waitingForResponseLock = false;
      while (!waitingForResponseLock) {
        const rows = await observerSql<{ waiting: boolean }[]>`
          select exists (
            select 1 from pg_locks waiting_lock
            join pg_class locked_relation
              on locked_relation.oid = waiting_lock.relation
            where waiting_lock.pid = ${insertPid}
              and waiting_lock.database = (
                select oid from pg_database where datname = current_database()
              )
              and waiting_lock.mode = 'RowExclusiveLock'
              and not waiting_lock.granted
              and locked_relation.relname = 'public_verification_response'
              and locked_relation.oid = 'public_verification_response'::regclass
              and ${lockPid} = any(pg_blocking_pids(waiting_lock.pid))
          ) as waiting
        `;
        waitingForResponseLock = rows[0]?.waiting === true;
        if (!waitingForResponseLock) {
          if (Date.now() >= deadline) {
            throw new Error('Response insert did not wait for the down lock.');
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      assertEqual(
        insertFinished,
        false,
        'Response insert remains blocked by down migration lock'
      );
    } finally {
      releaseLocks();
      try {
        await lockTransaction;
      } finally {
        if (insertStarted && insert) await insert;
      }
    }
    assertEqual(
      await firstRepository.getPublicFindingResponse(lockedResponse.id),
      lockedResponse,
      'Response insert completes after down migration lock release'
    );

    const beforeDown = await queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from public_verification_response),
        (select count(*) from public_verification_response_evidence)
      )`
    );
    let downRejected = false;
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--file',
        join(migrationsDirectory, '011_public_verification_response.down.sql')
      ]);
    } catch {
      downRejected = true;
    }
    if (!downRejected) {
      throw new Error('Response rollback was accepted with records.');
    }
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_response),
          (select count(*) from public_verification_response_evidence)
        )`
      ),
      beforeDown,
      'Public response rollback preservation'
    );
    await runMigrations(databaseUrl);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '011_public_verification_response.sql'"
      ),
      '1',
      'Public response migration ledger'
    );
  } finally {
    try {
      await observerSql.end();
    } finally {
      try {
        await lockSql.end();
      } finally {
        try {
          await responseSaveSql.end();
        } finally {
          try {
            await secondSql.end();
          } finally {
            await firstSql.end();
          }
        }
      }
    }
  }
}

async function verifyPublicVerificationCorrectionRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const firstSql = postgres(databaseUrl);
  const secondSql = postgres(databaseUrl);
  const correctionSaveSql = postgres(databaseUrl, { max: 1 });
  const lockSql = postgres(databaseUrl);
  const observerSql = postgres(databaseUrl);
  const findingRepository = createPublicVerificationFindingRepository(firstSql);
  const firstRepository =
    createPublicVerificationCorrectionRepository(firstSql);
  const secondRepository =
    createPublicVerificationCorrectionRepository(secondSql);
  const correctionSaveRepository =
    createPublicVerificationCorrectionRepository(correctionSaveSql);

  const correctionCounts = (id: string) =>
    queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from public_verification_correction where id = '${id}'),
        (select count(*) from public_verification_correction_target where correction_id = '${id}'),
        (select count(*) from public_verification_correction_evidence where correction_id = '${id}')
      )`
    );
  const expectCorrectionError = async (
    operation: Promise<unknown>,
    expectedCode: string,
    description: string
  ) => {
    let code: string | undefined;
    try {
      await operation;
    } catch (error) {
      code =
        error instanceof PublicVerificationCorrectionRepositoryError
          ? error.code
          : undefined;
    }
    assertEqual(code, expectedCode, description);
  };

  try {
    const parent = publicFindingFixture('correction-parent');
    await findingRepository.savePublicFinding(parent);

    const missingParent = publicFindingFixture('correction-missing-parent');
    const missingParentCorrection = publicFindingCorrectionFixture(
      missingParent,
      'missing-parent'
    );
    await expectCorrectionError(
      firstRepository.savePublicFindingCorrection(missingParentCorrection),
      'finding_unavailable',
      'Missing correction parent rejection'
    );
    assertEqual(
      await correctionCounts(missingParentCorrection.id),
      '0|0|0',
      'Missing correction parent writes'
    );

    const unavailableTargetEvidence = createPublicEvidence({
      category: 'chain_state',
      sourceRef: 'chain:4663:block:correction-unavailable-target',
      digest: '9'.repeat(64),
      publishedAt: '2026-07-18T04:03:00.000Z'
    });
    const availableTargetBase = publicFindingCorrectionFixture(
      parent,
      'unavailable-target'
    );
    const unavailableTarget = rehashPublicFindingCorrection({
      findingId: availableTargetBase.findingId,
      proposerRef: availableTargetBase.proposerRef,
      policyVersion: availableTargetBase.policyVersion,
      proposedAt: availableTargetBase.proposedAt,
      replacesEvidenceIds: [unavailableTargetEvidence.id],
      replacementEvidence: [...availableTargetBase.replacementEvidence]
    });
    await expectCorrectionError(
      firstRepository.savePublicFindingCorrection(unavailableTarget),
      'correction_target_unavailable',
      'Unavailable correction target rejection'
    );
    assertEqual(
      await correctionCounts(unavailableTarget.id),
      '0|0|0',
      'Unavailable correction target writes'
    );

    const original = publicFindingCorrectionFixture(parent, 'original');
    assertEqual(
      await firstRepository.getPublicFindingCorrection(original.id),
      undefined,
      'Missing public finding correction'
    );
    await firstRepository.savePublicFindingCorrection(original);
    assertEqual(
      await firstRepository.getPublicFindingCorrection(original.id),
      original,
      'Public finding correction round trip'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select string_agg(evidence_id, ',' order by ordinal)
         from public_verification_correction_target
         where correction_id = '${original.id}'`
      ),
      original.replacesEvidenceIds.join(','),
      'Public finding correction target order'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select string_agg(evidence_id, ',' order by ordinal)
         from public_verification_correction_evidence
         where correction_id = '${original.id}'`
      ),
      original.replacementEvidence.map(({ id }) => id).join(','),
      'Public finding correction replacement order'
    );
    await firstRepository.savePublicFindingCorrection(original);

    const concurrent = publicFindingCorrectionFixture(parent, 'concurrent');
    const concurrentOutcomes = await Promise.allSettled([
      firstRepository.savePublicFindingCorrection(concurrent),
      secondRepository.savePublicFindingCorrection(concurrent)
    ]);
    assertEqual(
      concurrentOutcomes.map(({ status }) => status),
      ['fulfilled', 'fulfilled'],
      'Concurrent public finding correction replay'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_correction where id = '${concurrent.id}'`
      ),
      '1',
      'Concurrent public finding correction row count'
    );

    const sharedReplacement = original.replacementEvidence[0];
    if (!sharedReplacement)
      throw new Error('Missing shared correction evidence.');
    const sharedCorrection = publicFindingCorrectionFixture(
      parent,
      'shared',
      sharedReplacement
    );
    await firstRepository.savePublicFindingCorrection(sharedCorrection);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select count(*) from public_verification_correction_evidence where evidence_id = '${sharedReplacement.id}'`
      ),
      '2',
      'Shared correction evidence relationship count'
    );

    for (const failure of [
      {
        suffix: 'target',
        table: 'public_verification_correction_target',
        functionName: 'reject_public_correction_target_test_insert',
        message: 'test correction target failure'
      },
      {
        suffix: 'replacement',
        table: 'public_verification_correction_evidence',
        functionName: 'reject_public_correction_evidence_test_insert',
        message: 'test correction evidence failure'
      }
    ] as const) {
      const rollback = publicFindingCorrectionFixture(
        parent,
        `rollback-${failure.suffix}`
      );
      try {
        await run(commands.psql, [
          '--dbname',
          databaseUrl,
          '--set',
          'ON_ERROR_STOP=1',
          '--command',
          `
            create function ${failure.functionName}()
            returns trigger language plpgsql as $$
            begin raise exception '${failure.message}'; end;
            $$;
            create trigger ${failure.functionName}
            before insert on ${failure.table}
            for each row when (new.ordinal = 1)
            execute function ${failure.functionName}();
          `
        ]);
        let rejected = false;
        try {
          await firstRepository.savePublicFindingCorrection(rollback);
        } catch {
          rejected = true;
        }
        if (!rejected) {
          throw new Error(
            `Correction ${failure.suffix} partial write was accepted.`
          );
        }
        assertEqual(
          await correctionCounts(rollback.id),
          '0|0|0',
          `Public correction ${failure.suffix} rollback`
        );
      } finally {
        await run(commands.psql, [
          '--dbname',
          databaseUrl,
          '--set',
          'ON_ERROR_STOP=1',
          '--command',
          `
            drop trigger if exists ${failure.functionName} on ${failure.table};
            drop function if exists ${failure.functionName}();
          `
        ]);
      }
    }

    const originalCounts = await correctionCounts(original.id);
    for (const [table, column] of [
      ['public_verification_correction', 'evidence_hash'],
      ['public_verification_correction_target', 'ordinal'],
      ['public_verification_correction_evidence', 'evidence_hash']
    ] as const) {
      await expectSqlRejection(
        commands,
        databaseUrl,
        `update ${table} set ${column} = ${column}`,
        `${table} update`,
        () => correctionCounts(original.id)
      );
      await expectSqlRejection(
        commands,
        databaseUrl,
        `delete from ${table}`,
        `${table} delete`,
        () => correctionCounts(original.id)
      );
      assertEqual(
        await correctionCounts(original.id),
        originalCounts,
        `${table} immutability preservation`
      );
    }

    async function expectStoredCorrectionInvalid(
      correction: ReturnType<typeof publicFindingCorrectionFixture>,
      description: string,
      mutate: () => Promise<unknown>,
      restore: () => Promise<unknown>,
      disableTargetForeignKeys = false
    ): Promise<void> {
      let correctionTriggerDisabled = false;
      let targetTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      let mutationApplied = false;
      try {
        await firstSql`alter table public_verification_correction disable trigger public_verification_correction_immutable`;
        correctionTriggerDisabled = true;
        if (disableTargetForeignKeys) {
          await firstSql`alter table public_verification_correction_target disable trigger all`;
        } else {
          await firstSql`alter table public_verification_correction_target disable trigger public_verification_correction_target_immutable`;
        }
        targetTriggerDisabled = true;
        await firstSql`alter table public_verification_correction_evidence disable trigger public_verification_correction_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await mutate();
        mutationApplied = true;
        await expectCorrectionError(
          firstRepository.getPublicFindingCorrection(correction.id),
          'stored_record_invalid',
          description
        );
      } finally {
        try {
          if (mutationApplied) await restore();
        } finally {
          try {
            if (evidenceTriggerDisabled) {
              await firstSql`alter table public_verification_correction_evidence enable trigger public_verification_correction_evidence_immutable`;
            }
          } finally {
            try {
              if (targetTriggerDisabled) {
                if (disableTargetForeignKeys) {
                  await firstSql`alter table public_verification_correction_target enable trigger all`;
                } else {
                  await firstSql`alter table public_verification_correction_target enable trigger public_verification_correction_target_immutable`;
                }
              }
            } finally {
              if (correctionTriggerDisabled) {
                await firstSql`alter table public_verification_correction enable trigger public_verification_correction_immutable`;
              }
            }
          }
        }
      }
    }

    await expectStoredCorrectionInvalid(
      original,
      'Stored correction target count mismatch',
      () => firstSql`
        update public_verification_correction set target_count = 1
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_correction set target_count = ${original.replacesEvidenceIds.length}
        where id = ${original.id}
      `
    );
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction replacement count mismatch',
      () => firstSql`
        update public_verification_correction set replacement_evidence_count = 1
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_correction
        set replacement_evidence_count = ${original.replacementEvidence.length}
        where id = ${original.id}
      `
    );
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction target ordinal gap',
      () => firstSql`
        update public_verification_correction_target set ordinal = ordinal + 5
        where correction_id = ${original.id}
      `,
      async () => {
        for (const [
          ordinal,
          evidenceId
        ] of original.replacesEvidenceIds.entries()) {
          await firstSql`
            update public_verification_correction_target set ordinal = ${ordinal}
            where correction_id = ${original.id} and evidence_id = ${evidenceId}
          `;
        }
      }
    );
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction replacement ordinal gap',
      () => firstSql`
        update public_verification_correction_evidence set ordinal = ordinal + 5
        where correction_id = ${original.id}
      `,
      async () => {
        for (const [ordinal, item] of original.replacementEvidence.entries()) {
          await firstSql`
            update public_verification_correction_evidence set ordinal = ${ordinal}
            where correction_id = ${original.id} and evidence_id = ${item.id}
          `;
        }
      }
    );
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction hash mismatch',
      () => firstSql`
        update public_verification_correction set evidence_hash = ${'0'.repeat(64)}
        where id = ${original.id}
      `,
      () => firstSql`
        update public_verification_correction set evidence_hash = ${original.evidenceHash}
        where id = ${original.id}
      `
    );
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction replacement hash mismatch',
      () => firstSql`
        update public_verification_correction_evidence
        set evidence_hash = ${'0'.repeat(64)}
        where correction_id = ${original.id} and ordinal = 0
      `,
      () => firstSql`
        update public_verification_correction_evidence
        set evidence_hash = ${sharedReplacement.evidenceHash}
        where correction_id = ${original.id} and ordinal = 0
      `
    );

    const ownershipCorrection = publicFindingCorrectionFixture(
      parent,
      'ownership'
    );
    await firstRepository.savePublicFindingCorrection(ownershipCorrection);
    const ownershipTarget = ownershipCorrection.replacesEvidenceIds[0];
    const originalTarget = original.replacesEvidenceIds[0];
    if (!ownershipTarget || !originalTarget) {
      throw new Error('Missing correction ownership target.');
    }
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction target finding ownership mismatch',
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            delete from public_verification_correction_target
            where correction_id = ${ownershipCorrection.id} and ordinal = 0
          `;
          await tx`
            update public_verification_correction_target
            set correction_id = ${ownershipCorrection.id}
            where correction_id = ${original.id} and ordinal = 0
          `;
        }),
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            update public_verification_correction_target
            set correction_id = ${original.id}
            where correction_id = ${ownershipCorrection.id}
              and evidence_id = ${originalTarget}
          `;
          await tx`
            insert into public_verification_correction_target (
              correction_id, finding_id, evidence_id, ordinal
            ) values (
              ${ownershipCorrection.id}, ${ownershipCorrection.findingId},
              ${ownershipTarget}, 0
            )
          `;
        })
    );

    const ownershipReplacement = ownershipCorrection.replacementEvidence[0];
    if (!ownershipReplacement) {
      throw new Error('Missing correction ownership replacement.');
    }
    await expectStoredCorrectionInvalid(
      original,
      'Stored correction replacement parent link mismatch',
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            delete from public_verification_correction_evidence
            where correction_id = ${ownershipCorrection.id} and ordinal = 0
          `;
          await tx`
            update public_verification_correction_evidence
            set correction_id = ${ownershipCorrection.id}
            where correction_id = ${original.id} and ordinal = 0
          `;
        }),
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            update public_verification_correction_evidence
            set correction_id = ${original.id}
            where correction_id = ${ownershipCorrection.id}
              and evidence_id = ${sharedReplacement.id}
          `;
          await tx`
            insert into public_verification_correction_evidence (
              correction_id, evidence_id, ordinal, category, source_ref,
              digest, published_at, evidence_hash
            ) values (
              ${ownershipCorrection.id}, ${ownershipReplacement.id}, 0,
              ${ownershipReplacement.category}, ${ownershipReplacement.sourceRef},
              ${ownershipReplacement.digest}, ${ownershipReplacement.publishedAt},
              ${ownershipReplacement.evidenceHash}
            )
          `;
        })
    );

    const thirdTarget = createPublicEvidence({
      category: 'signed_manifest',
      sourceRef: 'manifest:public:correction-membership:third',
      digest: '8'.repeat(64),
      publishedAt: '2026-07-18T04:04:00.000Z'
    });
    const thirdTargetParent = publicFindingFixture(
      'correction-membership-foreign',
      thirdTarget
    );
    await findingRepository.savePublicFinding(thirdTargetParent);
    const membershipParent = createPublicFinding({
      submitterRef: 'submitter:public:correction-membership',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'open',
      openedAt: '2026-07-18T04:05:00.000Z',
      evidence: [...parent.evidence]
    });
    await findingRepository.savePublicFinding(membershipParent);
    const membershipBase = publicFindingCorrectionFixture(
      membershipParent,
      'membership'
    );
    const membershipCorrection = rehashPublicFindingCorrection({
      findingId: membershipBase.findingId,
      proposerRef: membershipBase.proposerRef,
      policyVersion: membershipBase.policyVersion,
      proposedAt: membershipBase.proposedAt,
      replacesEvidenceIds: [
        thirdTarget.id,
        ...membershipBase.replacesEvidenceIds.slice(1)
      ],
      replacementEvidence: [...membershipBase.replacementEvidence]
    });
    assertEqual(
      membershipParent.evidence.some(({ id }) => id === thirdTarget.id),
      false,
      'Stored correction target membership precondition'
    );
    await expectStoredCorrectionInvalid(
      membershipCorrection,
      'Stored correction absent target membership',
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            insert into public_verification_correction (
              id, finding_id, proposer_ref, policy_version, proposed_at,
              evidence_hash, target_count, replacement_evidence_count
            ) values (
              ${membershipCorrection.id}, ${membershipCorrection.findingId},
              ${membershipCorrection.proposerRef}, ${membershipCorrection.policyVersion},
              ${membershipCorrection.proposedAt}, ${membershipCorrection.evidenceHash},
              ${membershipCorrection.replacesEvidenceIds.length},
              ${membershipCorrection.replacementEvidence.length}
            )
          `;
          for (const [
            ordinal,
            evidenceId
          ] of membershipCorrection.replacesEvidenceIds.entries()) {
            await tx`
              insert into public_verification_correction_target (
                correction_id, finding_id, evidence_id, ordinal
              ) values (
                ${membershipCorrection.id}, ${membershipCorrection.findingId},
                ${evidenceId}, ${ordinal}
              )
            `;
          }
          for (const [
            ordinal,
            item
          ] of membershipCorrection.replacementEvidence.entries()) {
            await tx`
              insert into public_verification_correction_evidence (
                correction_id, evidence_id, ordinal, category, source_ref,
                digest, published_at, evidence_hash
              ) values (
                ${membershipCorrection.id}, ${item.id}, ${ordinal},
                ${item.category}, ${item.sourceRef}, ${item.digest},
                ${item.publishedAt}, ${item.evidenceHash}
              )
            `;
          }
        }),
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            delete from public_verification_correction_evidence
            where correction_id = ${membershipCorrection.id}
          `;
          await tx`
            delete from public_verification_correction_target
            where correction_id = ${membershipCorrection.id}
          `;
          await tx`
            delete from public_verification_correction
            where id = ${membershipCorrection.id}
          `;
        }),
      true
    );

    const partial = publicFindingCorrectionFixture(parent, 'partial');
    let partialTriggerDisabled = false;
    try {
      await firstSql`alter table public_verification_correction disable trigger public_verification_correction_immutable`;
      partialTriggerDisabled = true;
      await firstSql`
        insert into public_verification_correction (
          id, finding_id, proposer_ref, policy_version, proposed_at,
          evidence_hash, target_count, replacement_evidence_count
        ) values (
          ${partial.id}, ${partial.findingId}, ${partial.proposerRef},
          ${partial.policyVersion}, ${partial.proposedAt}, ${partial.evidenceHash},
          ${partial.replacesEvidenceIds.length}, ${partial.replacementEvidence.length}
        )
      `;
    } finally {
      if (partialTriggerDisabled) {
        await firstSql`alter table public_verification_correction enable trigger public_verification_correction_immutable`;
      }
    }
    try {
      await expectCorrectionError(
        firstRepository.savePublicFindingCorrection(partial),
        'stored_record_conflict',
        'Partial correction replay rejection'
      );
      assertEqual(
        await correctionCounts(partial.id),
        '1|0|0',
        'Partial correction replay does not repair children'
      );
    } finally {
      let cleanupTriggerDisabled = false;
      try {
        await firstSql`alter table public_verification_correction disable trigger public_verification_correction_immutable`;
        cleanupTriggerDisabled = true;
        await firstSql`delete from public_verification_correction where id = ${partial.id}`;
      } finally {
        if (cleanupTriggerDisabled) {
          await firstSql`alter table public_verification_correction enable trigger public_verification_correction_immutable`;
        }
      }
    }

    const zeroCorrection = `correction:${'0'.repeat(64)}`;
    const missingFinding = `finding:${'0'.repeat(64)}`;
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into public_verification_correction (
        id, finding_id, proposer_ref, policy_version, proposed_at,
        evidence_hash, target_count, replacement_evidence_count
      ) values (
        '${zeroCorrection}', '${missingFinding}', 'proposer:public:missing',
        '1.0.0', now(), '${'0'.repeat(64)}', 1, 1
      )`,
      'Public correction missing finding foreign key',
      () => correctionCounts(zeroCorrection)
    );

    const directMissingTarget = publicFindingCorrectionFixture(
      parent,
      'direct-missing-target'
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `begin;
       insert into public_verification_correction (
         id, finding_id, proposer_ref, policy_version, proposed_at,
         evidence_hash, target_count, replacement_evidence_count
       ) values (
         '${directMissingTarget.id}', '${directMissingTarget.findingId}',
         '${directMissingTarget.proposerRef}', '${directMissingTarget.policyVersion}',
         '${directMissingTarget.proposedAt}', '${directMissingTarget.evidenceHash}', 1, 1
       );
       insert into public_verification_correction_target (
         correction_id, finding_id, evidence_id, ordinal
       ) values (
         '${directMissingTarget.id}', '${directMissingTarget.findingId}',
         '${unavailableTargetEvidence.id}', 0
       );
       commit;`,
      'Public correction missing target composite foreign key',
      () => correctionCounts(directMissingTarget.id)
    );

    const otherParent = publicFindingFixture('correction-other-parent');
    await findingRepository.savePublicFinding(otherParent);
    const wrongParentTarget = publicFindingCorrectionFixture(
      parent,
      'direct-wrong-parent-target'
    );
    const otherParentEvidence = otherParent.evidence[0];
    if (!otherParentEvidence) throw new Error('Missing other parent evidence.');
    await expectSqlRejection(
      commands,
      databaseUrl,
      `begin;
       insert into public_verification_correction (
         id, finding_id, proposer_ref, policy_version, proposed_at,
         evidence_hash, target_count, replacement_evidence_count
       ) values (
         '${wrongParentTarget.id}', '${wrongParentTarget.findingId}',
         '${wrongParentTarget.proposerRef}', '${wrongParentTarget.policyVersion}',
         '${wrongParentTarget.proposedAt}', '${wrongParentTarget.evidenceHash}', 1, 1
       );
       insert into public_verification_correction_target (
         correction_id, finding_id, evidence_id, ordinal
       ) values (
         '${wrongParentTarget.id}', '${otherParent.id}',
         '${otherParentEvidence.id}', 0
       );
       commit;`,
      'Public correction target finding mismatch foreign key',
      () => correctionCounts(wrongParentTarget.id)
    );

    const downMigration = (
      await readFile(
        join(
          migrationsDirectory,
          '012_public_verification_correction.down.sql'
        ),
        'utf8'
      )
    ).toLowerCase();
    const lockStatements = [
      ...downMigration.matchAll(
        /lock table public_verification_correction(?:_target|_evidence)? in access exclusive mode;/g
      )
    ].map(([statement]) => statement);
    assertEqual(
      lockStatements,
      [
        'lock table public_verification_correction in access exclusive mode;',
        'lock table public_verification_correction_target in access exclusive mode;',
        'lock table public_verification_correction_evidence in access exclusive mode;'
      ],
      'Public correction down migration lock order'
    );

    let releaseLocks = () => {};
    let locksAcquired: (pid: number) => void = () => {};
    let locksRejected: (error: unknown) => void = () => {};
    const release = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const acquired = new Promise<number>((resolve, reject) => {
      locksAcquired = resolve;
      locksRejected = reject;
    });
    const lockTransaction = lockSql.begin(async (tx) => {
      try {
        for (const statement of lockStatements) await tx.unsafe(statement);
        const rows = await tx<
          { pid: number }[]
        >`select pg_backend_pid() as pid`;
        const pid = rows[0]?.pid;
        if (pid === undefined) throw new Error('Missing correction lock PID.');
        locksAcquired(pid);
        await release;
      } catch (error) {
        locksRejected(error);
        throw error;
      }
    });
    const lockedCorrection = publicFindingCorrectionFixture(
      parent,
      'down-lock'
    );
    let insertFinished = false;
    let insertStarted = false;
    let insert: Promise<void> | undefined;
    try {
      const blockerPid = await acquired;
      const insertPidRows = await correctionSaveSql<{ pid: number }[]>`
        select pg_backend_pid() as pid
      `;
      const insertPid = insertPidRows[0]?.pid;
      if (insertPid === undefined)
        throw new Error('Missing correction insert PID.');
      const databaseRows = await observerSql<
        { database_oid: number; relation_oid: number }[]
      >`
        select (
          select oid::int from pg_database where datname = current_database()
        ) as database_oid,
        'public_verification_correction'::regclass::oid::int as relation_oid
      `;
      const databaseOid = databaseRows[0]?.database_oid;
      const relationOid = databaseRows[0]?.relation_oid;
      if (databaseOid === undefined || relationOid === undefined) {
        throw new Error('Missing correction lock object identifiers.');
      }
      insert = correctionSaveRepository
        .savePublicFindingCorrection(lockedCorrection)
        .finally(() => {
          insertFinished = true;
        });
      void insert.catch(() => {});
      insertStarted = true;
      const deadline = Date.now() + 5_000;
      let observed = false;
      while (!observed) {
        const rows = await observerSql<
          {
            insert_pid: number;
            database_oid: number;
            relation_oid: number;
            relation_name: string;
            mode: string;
            blockers: number[];
          }[]
        >`
          select waiting_lock.pid as insert_pid,
            waiting_lock.database::int as database_oid,
            waiting_lock.relation::int as relation_oid,
            locked_relation.relname as relation_name,
            waiting_lock.mode,
            pg_blocking_pids(waiting_lock.pid) as blockers
          from pg_locks waiting_lock
          join pg_class locked_relation on locked_relation.oid = waiting_lock.relation
          where waiting_lock.pid = ${insertPid}
            and waiting_lock.database = ${databaseOid}
            and waiting_lock.relation = ${relationOid}
            and waiting_lock.mode = 'RowExclusiveLock'
            and not waiting_lock.granted
            and locked_relation.relname = 'public_verification_correction'
            and ${blockerPid} = any(pg_blocking_pids(waiting_lock.pid))
        `;
        const row = rows[0];
        observed =
          row?.insert_pid === insertPid &&
          row.database_oid === databaseOid &&
          row.relation_oid === relationOid &&
          row.relation_name === 'public_verification_correction' &&
          row.mode === 'RowExclusiveLock' &&
          row.blockers.includes(blockerPid);
        if (!observed) {
          if (Date.now() >= deadline) {
            throw new Error(
              'Correction insert did not wait for the down lock.'
            );
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      assertEqual(
        insertFinished,
        false,
        'Correction insert remains blocked by down migration lock'
      );
    } finally {
      releaseLocks();
      try {
        await lockTransaction;
      } finally {
        if (insertStarted && insert) await insert;
      }
    }
    assertEqual(
      await firstRepository.getPublicFindingCorrection(lockedCorrection.id),
      lockedCorrection,
      'Correction insert completes after down migration lock release'
    );

    const beforeDown = await queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from public_verification_correction),
        (select count(*) from public_verification_correction_target),
        (select count(*) from public_verification_correction_evidence)
      )`
    );
    let downRejected = false;
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--file',
        join(migrationsDirectory, '012_public_verification_correction.down.sql')
      ]);
    } catch {
      downRejected = true;
    }
    if (!downRejected) {
      throw new Error('Correction rollback was accepted with records.');
    }
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_correction),
          (select count(*) from public_verification_correction_target),
          (select count(*) from public_verification_correction_evidence)
        )`
      ),
      beforeDown,
      'Public correction rollback preservation'
    );
    await runMigrations(databaseUrl);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '012_public_verification_correction.sql'"
      ),
      '1',
      'Public correction migration ledger'
    );
  } finally {
    try {
      let correctionTriggerDisabled = false;
      let targetTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      try {
        await firstSql`alter table public_verification_correction disable trigger public_verification_correction_immutable`;
        correctionTriggerDisabled = true;
        await firstSql`alter table public_verification_correction_target disable trigger public_verification_correction_target_immutable`;
        targetTriggerDisabled = true;
        await firstSql`alter table public_verification_correction_evidence disable trigger public_verification_correction_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await firstSql`delete from public_verification_correction_evidence`;
        await firstSql`delete from public_verification_correction_target`;
        await firstSql`delete from public_verification_correction`;
        assertEqual(
          await queryScalar(
            commands,
            databaseUrl,
            `select concat_ws('|',
              (select count(*) from public_verification_correction),
              (select count(*) from public_verification_correction_target),
              (select count(*) from public_verification_correction_evidence)
            )`
          ),
          '0|0|0',
          'Public correction cleanup'
        );
      } finally {
        try {
          if (evidenceTriggerDisabled) {
            await firstSql`alter table public_verification_correction_evidence enable trigger public_verification_correction_evidence_immutable`;
          }
        } finally {
          try {
            if (targetTriggerDisabled) {
              await firstSql`alter table public_verification_correction_target enable trigger public_verification_correction_target_immutable`;
            }
          } finally {
            if (correctionTriggerDisabled) {
              await firstSql`alter table public_verification_correction enable trigger public_verification_correction_immutable`;
            }
          }
        }
      }
    } finally {
      try {
        await observerSql.end();
      } finally {
        try {
          await lockSql.end();
        } finally {
          try {
            await correctionSaveSql.end();
          } finally {
            try {
              await secondSql.end();
            } finally {
              await firstSql.end();
            }
          }
        }
      }
    }
  }
}

async function verifyPublicVerificationChallengeRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const firstSql = postgres(databaseUrl);
  const secondSql = postgres(databaseUrl);
  const challengeSaveSql = postgres(databaseUrl, { max: 1 });
  const lockSql = postgres(databaseUrl);
  const observerSql = postgres(databaseUrl);
  const repository = createPublicVerificationChallengeRepository(firstSql);
  const secondRepository =
    createPublicVerificationChallengeRepository(secondSql);
  const challengeSaveRepository =
    createPublicVerificationChallengeRepository(challengeSaveSql);
  const findingRepository = createPublicVerificationFindingRepository(firstSql);
  const parent = createPublicFinding({
    submitterRef: 'submitter:public:challenge-db',
    type: 'source_conflict',
    summaryCode: 'conflicting_public_source',
    policyVersion: '1.0.0',
    state: 'open',
    openedAt: '2026-07-19T01:00:00.000Z',
    evidence: [
      createPublicEvidence({
        category: 'chain_state',
        sourceRef: 'chain:challenge-db',
        digest: '3'.repeat(64),
        publishedAt: '2026-07-19T01:00:00.000Z'
      })
    ]
  });
  const newEvidence = createPublicEvidence({
    category: 'public_document',
    sourceRef: 'document:challenge-db-new',
    digest: '4'.repeat(64),
    publishedAt: '2026-07-19T01:01:00.000Z'
  });
  const original = createPublicFindingChallenge({
    finding: parent,
    challengerRef: 'challenger:public:db',
    reasonCode: 'material_public_evidence_omitted',
    policyVersion: '1.0.0',
    challengedAt: '2026-07-19T01:02:00.000Z',
    evidence: [parent.evidence[0]!, newEvidence]
  });
  const challengeState = async (id: string): Promise<string> =>
    (
      await firstSql.unsafe(
        `select concat(
          (select count(*) from public_verification_challenge where id = '${id}'),
          '|',
          (select count(*) from public_verification_challenge_evidence where challenge_id = '${id}')
        ) as value`
      )
    )[0]!.value as string;
  const expectChallengeError = async (
    operation: Promise<unknown>,
    expectedCode: string,
    description: string
  ): Promise<void> => {
    let code: string | undefined;
    try {
      await operation;
    } catch (error) {
      code =
        error instanceof PublicVerificationChallengeRepositoryError
          ? error.code
          : undefined;
    }
    assertEqual(code, expectedCode, description);
  };

  try {
    const missingParent = publicFindingFixture('challenge-missing-parent');
    const missingParentChallenge = createPublicFindingChallenge({
      finding: missingParent,
      challengerRef: 'challenger:public:missing-parent',
      reasonCode: 'material_public_evidence_omitted',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:03:00.000Z',
      evidence: [missingParent.evidence[0]!, newEvidence]
    });
    await expectChallengeError(
      repository.savePublicFindingChallenge(missingParentChallenge),
      'finding_unavailable',
      'Missing challenge finding rejection'
    );
    assertEqual(
      await challengeState(missingParentChallenge.id),
      '0|0',
      'Missing challenge finding writes'
    );

    await findingRepository.savePublicFinding(parent);
    const overlapOnly = rehashPublicFindingChallenge({
      findingId: parent.id,
      challengerRef: 'challenger:public:overlap-only',
      reasonCode: 'material_public_evidence_omitted',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:04:00.000Z',
      evidence: [...parent.evidence]
    });
    await expectChallengeError(
      repository.savePublicFindingChallenge(overlapOnly),
      'challenge_evidence_not_new',
      'Challenge without new evidence rejection'
    );
    assertEqual(
      await challengeState(overlapOnly.id),
      '0|0',
      'Challenge without new evidence writes'
    );

    assertEqual(
      await repository.getPublicFindingChallenge(original.id),
      undefined,
      'Missing public finding challenge'
    );
    await repository.savePublicFindingChallenge(original);
    const retained = await repository.getPublicFindingChallenge(original.id);
    assertEqual(retained, original, 'Public finding challenge round trip');
    assertEqual(
      retained?.evidence.map(({ id }) => id),
      original.evidence.map(({ id }) => id),
      'Public finding challenge evidence order'
    );
    assertEqual(
      [Object.isFrozen(retained), Object.isFrozen(retained?.evidence)],
      [true, true],
      'Public finding challenge freezing'
    );
    await repository.savePublicFindingChallenge(original);
    assertEqual(
      await challengeState(original.id),
      '1|2',
      'Public finding challenge exact replay'
    );

    const concurrentEvidence = createPublicEvidence({
      category: 'public_official_statement',
      sourceRef: 'statement:challenge-db-concurrent',
      digest: '5'.repeat(64),
      publishedAt: '2026-07-19T01:05:00.000Z'
    });
    const concurrent = createPublicFindingChallenge({
      finding: parent,
      challengerRef: 'challenger:public:concurrent',
      reasonCode: 'conflicting_public_evidence',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:06:00.000Z',
      evidence: [parent.evidence[0]!, concurrentEvidence]
    });
    const concurrentOutcomes = await Promise.allSettled([
      repository.savePublicFindingChallenge(concurrent),
      secondRepository.savePublicFindingChallenge(concurrent)
    ]);
    assertEqual(
      concurrentOutcomes.map(({ status }) => status),
      ['fulfilled', 'fulfilled'],
      'Concurrent public finding challenge replay'
    );
    assertEqual(
      await challengeState(concurrent.id),
      '1|2',
      'Concurrent public finding challenge row counts'
    );

    const rollbackEvidence = createPublicEvidence({
      category: 'signed_manifest',
      sourceRef: 'manifest:challenge-db-rollback',
      digest: '6'.repeat(64),
      publishedAt: '2026-07-19T01:07:00.000Z'
    });
    const rollback = createPublicFindingChallenge({
      finding: parent,
      challengerRef: 'challenger:public:rollback',
      reasonCode: 'material_public_evidence_omitted',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:08:00.000Z',
      evidence: [parent.evidence[0]!, rollbackEvidence]
    });
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          create function reject_public_challenge_evidence_test_insert()
          returns trigger language plpgsql as $$
          begin raise exception 'test challenge evidence failure'; end;
          $$;
          create trigger reject_public_challenge_evidence_test_insert
          before insert on public_verification_challenge_evidence
          for each row when (new.ordinal = 1)
          execute function reject_public_challenge_evidence_test_insert();
        `
      ]);
      await expectChallengeError(
        repository.savePublicFindingChallenge(rollback),
        'persistence_unavailable',
        'Challenge evidence transaction failure'
      );
      assertEqual(
        await challengeState(rollback.id),
        '0|0',
        'Public finding challenge transaction rollback'
      );
    } finally {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          drop trigger if exists reject_public_challenge_evidence_test_insert
            on public_verification_challenge_evidence;
          drop function if exists reject_public_challenge_evidence_test_insert();
        `
      ]);
    }

    const originalState = await challengeState(original.id);
    for (const [table, column] of [
      ['public_verification_challenge', 'evidence_hash'],
      ['public_verification_challenge_evidence', 'evidence_hash']
    ] as const) {
      for (const action of ['update', 'delete'] as const) {
        let message: string | undefined;
        try {
          if (action === 'update') {
            await firstSql.unsafe(
              `update ${table} set ${column} = ${column} where ${table === 'public_verification_challenge' ? 'id' : 'challenge_id'} = '${original.id}'`
            );
          } else {
            await firstSql.unsafe(
              `delete from ${table} where ${table === 'public_verification_challenge' ? 'id' : 'challenge_id'} = '${original.id}'`
            );
          }
        } catch (error) {
          message = error instanceof Error ? error.message : undefined;
        }
        assertEqual(
          message,
          'Public verification challenge records are immutable.',
          `${table} ${action} immutable message`
        );
        assertEqual(
          await challengeState(original.id),
          originalState,
          `${table} ${action} preservation`
        );
      }
    }

    const originalFirstEvidence = original.evidence[0]!;
    async function expectStoredChallengeInvalid(
      description: string,
      mutate: () => Promise<unknown>,
      restoreSql: string
    ): Promise<void> {
      let parentTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      let mutationApplied = false;
      try {
        await firstSql`alter table public_verification_challenge disable trigger public_verification_challenge_immutable`;
        parentTriggerDisabled = true;
        await firstSql`alter table public_verification_challenge_evidence disable trigger public_verification_challenge_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await mutate();
        mutationApplied = true;
        await expectChallengeError(
          repository.getPublicFindingChallenge(original.id),
          'stored_record_invalid',
          description
        );
      } finally {
        try {
          if (mutationApplied) {
            await firstSql.begin((tx) => tx.unsafe(restoreSql));
          }
        } finally {
          try {
            if (evidenceTriggerDisabled) {
              await firstSql`alter table public_verification_challenge_evidence enable trigger public_verification_challenge_evidence_immutable`;
            }
          } finally {
            if (parentTriggerDisabled) {
              await firstSql`alter table public_verification_challenge enable trigger public_verification_challenge_immutable`;
            }
          }
        }
      }
      assertEqual(
        await repository.getPublicFindingChallenge(original.id),
        original,
        `${description} restoration`
      );
    }

    await expectStoredChallengeInvalid(
      'Stored challenge evidence count mismatch',
      () => firstSql`
        update public_verification_challenge set evidence_count = 1
        where id = ${original.id}
      `,
      `update public_verification_challenge set evidence_count = ${original.evidence.length} where id = '${original.id}'`
    );
    await expectStoredChallengeInvalid(
      'Stored challenge evidence ordinal gap',
      () => firstSql`
        update public_verification_challenge_evidence set ordinal = ordinal + 5
        where challenge_id = ${original.id}
      `,
      `update public_verification_challenge_evidence set ordinal = case evidence_id when '${original.evidence[0]!.id}' then 0 when '${original.evidence[1]!.id}' then 1 end where challenge_id = '${original.id}'`
    );
    await expectStoredChallengeInvalid(
      'Stored challenge evidence hash mismatch',
      () => firstSql`
        update public_verification_challenge_evidence
        set evidence_hash = ${'0'.repeat(64)}
        where challenge_id = ${original.id} and ordinal = 0
      `,
      `update public_verification_challenge_evidence set evidence_hash = '${originalFirstEvidence.evidenceHash}' where challenge_id = '${original.id}' and ordinal = 0`
    );
    await expectStoredChallengeInvalid(
      'Stored challenge hash mismatch',
      () => firstSql`
        update public_verification_challenge set evidence_hash = ${'0'.repeat(64)}
        where id = ${original.id}
      `,
      `update public_verification_challenge set evidence_hash = '${original.evidenceHash}' where id = '${original.id}'`
    );

    const ownershipEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-db-ownership',
      digest: '7'.repeat(64),
      publishedAt: '2026-07-19T01:09:00.000Z'
    });
    const ownership = createPublicFindingChallenge({
      finding: parent,
      challengerRef: 'challenger:public:ownership',
      reasonCode: 'material_public_evidence_omitted',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:10:00.000Z',
      evidence: [parent.evidence[0]!, ownershipEvidence]
    });
    await repository.savePublicFindingChallenge(ownership);
    await expectStoredChallengeInvalid(
      'Stored challenge child ownership mismatch',
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            delete from public_verification_challenge_evidence
            where challenge_id = ${ownership.id} and ordinal = 1
          `;
          await tx`
            update public_verification_challenge_evidence
            set challenge_id = ${ownership.id}
            where challenge_id = ${original.id} and ordinal = 1
          `;
          const movedRows = await tx<{ challenge_id: string }[]>`
            select challenge_id
            from public_verification_challenge_evidence
            where evidence_id = ${newEvidence.id}
          `;
          assertEqual(
            movedRows.map(({ challenge_id: challengeId }) => challengeId),
            [ownership.id],
            'Stored challenge exact child ownership mutation'
          );
        }),
      `update public_verification_challenge_evidence set challenge_id = '${original.id}' where challenge_id = '${ownership.id}' and evidence_id = '${newEvidence.id}';
       insert into public_verification_challenge_evidence (
         challenge_id, evidence_id, ordinal, category, source_ref, digest,
         published_at, evidence_hash
       ) values (
         '${ownership.id}', '${ownershipEvidence.id}', 1,
         '${ownershipEvidence.category}', '${ownershipEvidence.sourceRef}',
         '${ownershipEvidence.digest}', '${ownershipEvidence.publishedAt}',
         '${ownershipEvidence.evidenceHash}'
       )`
    );
    assertEqual(
      await repository.getPublicFindingChallenge(original.id),
      original,
      'Stored challenge ownership original restoration'
    );
    assertEqual(
      await repository.getPublicFindingChallenge(ownership.id),
      ownership,
      'Stored challenge ownership aggregate restoration'
    );

    let overlapParentTriggerDisabled = false;
    let overlapEvidenceTriggerDisabled = false;
    try {
      await firstSql`alter table public_verification_challenge disable trigger public_verification_challenge_immutable`;
      overlapParentTriggerDisabled = true;
      await firstSql`alter table public_verification_challenge_evidence disable trigger public_verification_challenge_evidence_immutable`;
      overlapEvidenceTriggerDisabled = true;
      await firstSql.begin(async (tx) => {
        await tx`
          insert into public_verification_challenge (
            id, finding_id, challenger_ref, reason_code, policy_version,
            challenged_at, evidence_hash, evidence_count
          ) values (
            ${overlapOnly.id}, ${overlapOnly.findingId},
            ${overlapOnly.challengerRef}, ${overlapOnly.reasonCode},
            ${overlapOnly.policyVersion}, ${overlapOnly.challengedAt},
            ${overlapOnly.evidenceHash}, ${overlapOnly.evidence.length}
          )
        `;
        for (const [ordinal, item] of overlapOnly.evidence.entries()) {
          await tx`
            insert into public_verification_challenge_evidence (
              challenge_id, evidence_id, ordinal, category, source_ref,
              digest, published_at, evidence_hash
            ) values (
              ${overlapOnly.id}, ${item.id}, ${ordinal}, ${item.category},
              ${item.sourceRef}, ${item.digest}, ${item.publishedAt},
              ${item.evidenceHash}
            )
          `;
        }
      });
      await expectChallengeError(
        repository.getPublicFindingChallenge(overlapOnly.id),
        'stored_record_invalid',
        'Stored challenge all-evidence overlap'
      );
    } finally {
      try {
        if (overlapEvidenceTriggerDisabled && overlapParentTriggerDisabled) {
          await firstSql.begin(async (tx) => {
            await tx`
              delete from public_verification_challenge_evidence
              where challenge_id = ${overlapOnly.id}
            `;
            await tx`
              delete from public_verification_challenge
              where id = ${overlapOnly.id}
            `;
          });
        }
      } finally {
        try {
          if (overlapEvidenceTriggerDisabled) {
            await firstSql`alter table public_verification_challenge_evidence enable trigger public_verification_challenge_evidence_immutable`;
          }
        } finally {
          if (overlapParentTriggerDisabled) {
            await firstSql`alter table public_verification_challenge enable trigger public_verification_challenge_immutable`;
          }
        }
      }
    }
    assertEqual(
      await repository.getPublicFindingChallenge(overlapOnly.id),
      undefined,
      'Stored challenge overlap fixture cleanup'
    );
    assertEqual(
      await repository.getPublicFindingChallenge(original.id),
      original,
      'Stored challenge overlap original restoration'
    );

    const partialEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-db-partial',
      digest: '8'.repeat(64),
      publishedAt: '2026-07-19T01:11:00.000Z'
    });
    const partial = createPublicFindingChallenge({
      finding: parent,
      challengerRef: 'challenger:public:partial',
      reasonCode: 'material_public_evidence_omitted',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-19T01:12:00.000Z',
      evidence: [parent.evidence[0]!, partialEvidence]
    });
    await firstSql`
      insert into public_verification_challenge (
        id, finding_id, challenger_ref, reason_code, policy_version,
        challenged_at, evidence_hash, evidence_count
      ) values (
        ${partial.id}, ${partial.findingId}, ${partial.challengerRef},
        ${partial.reasonCode}, ${partial.policyVersion}, ${partial.challengedAt},
        ${partial.evidenceHash}, ${partial.evidence.length}
      )
    `;
    try {
      await expectChallengeError(
        repository.savePublicFindingChallenge(partial),
        'stored_record_conflict',
        'Partial challenge replay rejection'
      );
      assertEqual(
        await challengeState(partial.id),
        '1|0',
        'Partial challenge replay does not repair children'
      );
    } finally {
      let partialTriggerDisabled = false;
      try {
        await firstSql`alter table public_verification_challenge disable trigger public_verification_challenge_immutable`;
        partialTriggerDisabled = true;
        await firstSql`delete from public_verification_challenge where id = ${partial.id}`;
      } finally {
        if (partialTriggerDisabled) {
          await firstSql`alter table public_verification_challenge enable trigger public_verification_challenge_immutable`;
        }
      }
    }

    const zeroChallenge = `challenge:${'0'.repeat(64)}`;
    const zeroFinding = `finding:${'0'.repeat(64)}`;
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into public_verification_challenge (
        id, finding_id, challenger_ref, reason_code, policy_version,
        challenged_at, evidence_hash, evidence_count
      ) values (
        '${zeroChallenge}', '${zeroFinding}', 'challenger:public:missing',
        'material_public_evidence_omitted', '1.0.0', now(),
        '${'0'.repeat(64)}', 1
      )`,
      'Public challenge missing finding foreign key',
      () => challengeState(zeroChallenge)
    );
    assertEqual(
      await challengeState(zeroChallenge),
      '0|0',
      'Public challenge missing finding writes'
    );

    const downMigrationSource = await readFile(
      join(migrationsDirectory, '013_public_verification_challenge.down.sql'),
      'utf8'
    );
    const downMigration = downMigrationSource.toLowerCase();
    const lockStatements = [
      ...downMigration.matchAll(
        /lock table public_verification_challenge(?:_evidence)? in access exclusive mode;/g
      )
    ].map(([statement]) => statement);
    assertEqual(
      lockStatements,
      [
        'lock table public_verification_challenge in access exclusive mode;',
        'lock table public_verification_challenge_evidence in access exclusive mode;'
      ],
      'Public challenge down migration lock order'
    );

    let releaseLocks = () => {};
    let locksAcquired: (pid: number) => void = () => {};
    let locksRejected: (error: unknown) => void = () => {};
    const release = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const acquired = new Promise<number>((resolve, reject) => {
      locksAcquired = resolve;
      locksRejected = reject;
    });
    let lockedChallenge:
      ReturnType<typeof createPublicFindingChallenge> | undefined;
    let insertFinished = false;
    let insertStarted = false;
    let insert: Promise<void> | undefined;
    const lockTransaction = lockSql.begin(async (tx) => {
      try {
        for (const statement of lockStatements) await tx.unsafe(statement);
        const rows = await tx<{ pid: number }[]>`
          select pg_backend_pid() as pid
        `;
        const pid = rows[0]?.pid;
        if (pid === undefined) throw new Error('Missing challenge lock PID.');
        locksAcquired(pid);
        await release;
      } catch (error) {
        locksRejected(error);
        throw error;
      }
    });
    try {
      const lockedEvidence = createPublicEvidence({
        category: 'public_document',
        sourceRef: 'document:challenge-db-down-lock',
        digest: '9'.repeat(64),
        publishedAt: '2026-07-19T01:13:00.000Z'
      });
      lockedChallenge = createPublicFindingChallenge({
        finding: parent,
        challengerRef: 'challenger:public:down-lock',
        reasonCode: 'material_public_evidence_omitted',
        policyVersion: '1.0.0',
        challengedAt: '2026-07-19T01:14:00.000Z',
        evidence: [parent.evidence[0]!, lockedEvidence]
      });
      const blockerPid = await acquired;
      const insertPidRows = await challengeSaveSql<{ pid: number }[]>`
        select pg_backend_pid() as pid
      `;
      const insertPid = insertPidRows[0]?.pid;
      if (insertPid === undefined)
        throw new Error('Missing challenge insert PID.');
      const databaseRows = await observerSql<
        { database_oid: number; relation_oid: number; relation_name: string }[]
      >`
        select (
          select oid::int from pg_database where datname = current_database()
        ) as database_oid,
        'public_verification_challenge'::regclass::oid::int as relation_oid,
        'public_verification_challenge'::regclass::text as relation_name
      `;
      const databaseOid = databaseRows[0]?.database_oid;
      const relationOid = databaseRows[0]?.relation_oid;
      const relationName = databaseRows[0]?.relation_name;
      if (
        databaseOid === undefined ||
        relationOid === undefined ||
        relationName !== 'public_verification_challenge'
      ) {
        throw new Error('Missing challenge lock object identifiers.');
      }
      insert = challengeSaveRepository
        .savePublicFindingChallenge(lockedChallenge)
        .finally(() => {
          insertFinished = true;
        });
      void insert.catch(() => {});
      insertStarted = true;
      const deadline = Date.now() + 5_000;
      let observed = false;
      while (!observed) {
        const rows = await observerSql<
          {
            insert_pid: number;
            database_oid: number;
            relation_oid: number;
            relation_name: string;
            mode: string;
            granted: boolean;
            blockers: number[];
          }[]
        >`
          select waiting_lock.pid as insert_pid,
            waiting_lock.database::int as database_oid,
            waiting_lock.relation::int as relation_oid,
            locked_relation.relname as relation_name,
            waiting_lock.mode, waiting_lock.granted,
            pg_blocking_pids(waiting_lock.pid) as blockers
          from pg_locks waiting_lock
          join pg_class locked_relation on locked_relation.oid = waiting_lock.relation
          where waiting_lock.pid = ${insertPid}
            and waiting_lock.database = ${databaseOid}
            and waiting_lock.relation = ${relationOid}
            and waiting_lock.mode = 'RowExclusiveLock'
            and not waiting_lock.granted
            and locked_relation.relname = ${relationName}
            and ${blockerPid} = any(pg_blocking_pids(waiting_lock.pid))
        `;
        const row = rows[0];
        observed =
          row?.insert_pid === insertPid &&
          row.database_oid === databaseOid &&
          row.relation_oid === relationOid &&
          row.relation_name === relationName &&
          row.mode === 'RowExclusiveLock' &&
          row.granted === false &&
          row.blockers.includes(blockerPid);
        if (!observed) {
          if (Date.now() >= deadline) {
            throw new Error('Challenge insert did not wait for the down lock.');
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      assertEqual(
        insertFinished,
        false,
        'Challenge insert remains blocked by down migration lock'
      );
    } finally {
      releaseLocks();
      try {
        await lockTransaction;
      } finally {
        if (insertStarted && insert) await insert;
      }
    }
    if (!lockedChallenge) {
      throw new Error('Missing down-lock challenge fixture.');
    }
    assertEqual(
      await repository.getPublicFindingChallenge(lockedChallenge.id),
      lockedChallenge,
      'Challenge insert completes after down migration lock release'
    );

    const beforeDown = await queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from public_verification_challenge),
        (select count(*) from public_verification_challenge_evidence)
      )`
    );
    let downMessage: string | undefined;
    try {
      await challengeSaveSql.unsafe(downMigrationSource);
    } catch (error) {
      downMessage = error instanceof Error ? error.message : undefined;
      await challengeSaveSql.unsafe('rollback');
    }
    assertEqual(
      downMessage,
      'Refusing to remove public verification challenge records.',
      'Public challenge rollback refusal message'
    );
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        `select concat_ws('|',
          (select count(*) from public_verification_challenge),
          (select count(*) from public_verification_challenge_evidence)
        )`
      ),
      beforeDown,
      'Public challenge rollback preservation'
    );
    await runMigrations(databaseUrl);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '013_public_verification_challenge.sql'"
      ),
      '1',
      'Public challenge migration ledger'
    );
  } finally {
    try {
      let parentTriggerDisabled = false;
      let evidenceTriggerDisabled = false;
      try {
        await firstSql`alter table public_verification_challenge disable trigger public_verification_challenge_immutable`;
        parentTriggerDisabled = true;
        await firstSql`alter table public_verification_challenge_evidence disable trigger public_verification_challenge_evidence_immutable`;
        evidenceTriggerDisabled = true;
        await firstSql`delete from public_verification_challenge_evidence`;
        await firstSql`delete from public_verification_challenge`;
        assertEqual(
          await queryScalar(
            commands,
            databaseUrl,
            `select concat_ws('|',
              (select count(*) from public_verification_challenge),
              (select count(*) from public_verification_challenge_evidence)
            )`
          ),
          '0|0',
          'Public challenge cleanup'
        );
      } finally {
        try {
          if (evidenceTriggerDisabled) {
            await firstSql`alter table public_verification_challenge_evidence enable trigger public_verification_challenge_evidence_immutable`;
          }
        } finally {
          if (parentTriggerDisabled) {
            await firstSql`alter table public_verification_challenge enable trigger public_verification_challenge_immutable`;
          }
        }
      }
    } finally {
      try {
        await observerSql.end();
      } finally {
        try {
          await lockSql.end();
        } finally {
          try {
            await challengeSaveSql.end();
          } finally {
            try {
              await secondSql.end();
            } finally {
              await firstSql.end();
            }
          }
        }
      }
    }
  }
}

async function verifyPublicVerificationModerationSignalRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const firstSql = postgres(databaseUrl);
  const secondSql = postgres(databaseUrl);
  const inserterSql = postgres(databaseUrl, { max: 1 });
  const foreignKeySql = postgres(databaseUrl, { max: 1 });
  const lockSql = postgres(databaseUrl);
  const observerSql = postgres(databaseUrl);
  const repository =
    createPublicVerificationModerationSignalRepository(firstSql);
  const secondRepository =
    createPublicVerificationModerationSignalRepository(secondSql);
  const inserterRepository =
    createPublicVerificationModerationSignalRepository(inserterSql);
  const findingRepository = createPublicVerificationFindingRepository(firstSql);
  const firstFinding = publicFindingFixture('moderation-db-first');
  const secondFinding = publicFindingFixture('moderation-db-second');
  const original = createPublicFindingModerationSignal({
    finding: firstFinding,
    reporterRef: 'reporter:public:moderation-db',
    reasonCode: 'manipulation_indicator',
    policyVersion: '1.0.0',
    signaledAt: '2026-07-19T02:00:00.000Z',
    targetEvidenceIds: [
      firstFinding.evidence[1]!.id,
      firstFinding.evidence[0]!.id
    ]
  });
  const rowCount = () =>
    queryScalar(
      commands,
      databaseUrl,
      `select concat(
        (select count(*) from public_verification_moderation_signal),
        '|',
        (select count(*) from public_verification_moderation_signal_target)
      )`
    );
  const signalState = (id: string) =>
    queryScalar(
      commands,
      databaseUrl,
      `select concat(
        (select count(*) from public_verification_moderation_signal where id = '${id}'),
        '|',
        (select count(*) from public_verification_moderation_signal_target where moderation_signal_id = '${id}')
      )`
    );
  const assertDeepEqual = assertEqual;
  const expectRepositoryError = async (
    operation: Promise<unknown>,
    expectedCode: string,
    description: string
  ): Promise<void> => {
    let code: string | undefined;
    try {
      await operation;
    } catch (error) {
      code =
        error instanceof PublicVerificationModerationSignalRepositoryError
          ? error.code
          : undefined;
    }
    assertEqual(code, expectedCode, description);
  };
  const expectModerationForeignKeyRejection = async (
    command: string,
    relationship: {
      sourceTable: string;
      sourceColumns: string[];
      referencedTable: string;
      referencedColumns: string[];
    },
    description: string,
    readState: () => Promise<string>
  ): Promise<void> => {
    const constraints = await foreignKeySql<
      {
        conname: string;
        definition: string;
        source_columns: string[];
        referenced_columns: string[];
      }[]
    >`
      select constraint_record.conname,
        pg_get_constraintdef(constraint_record.oid) as definition,
        array(
          select source_attribute.attname
          from unnest(constraint_record.conkey) with ordinality
            source_key(attnum, ordinal)
          join pg_attribute source_attribute
            on source_attribute.attrelid = constraint_record.conrelid
            and source_attribute.attnum = source_key.attnum
          order by source_key.ordinal
        ) as source_columns,
        array(
          select referenced_attribute.attname
          from unnest(constraint_record.confkey) with ordinality
            referenced_key(attnum, ordinal)
          join pg_attribute referenced_attribute
            on referenced_attribute.attrelid = constraint_record.confrelid
            and referenced_attribute.attnum = referenced_key.attnum
          order by referenced_key.ordinal
        ) as referenced_columns
      from pg_constraint constraint_record
      join pg_class source_relation
        on source_relation.oid = constraint_record.conrelid
      join pg_class referenced_relation
        on referenced_relation.oid = constraint_record.confrelid
      where constraint_record.contype = 'f'
        and source_relation.relname = ${relationship.sourceTable}
        and referenced_relation.relname = ${relationship.referencedTable}
    `;
    const matchingConstraints = constraints.filter(
      ({
        source_columns: sourceColumns,
        referenced_columns: referencedColumns
      }) =>
        JSON.stringify(sourceColumns) ===
          JSON.stringify(relationship.sourceColumns) &&
        JSON.stringify(referencedColumns) ===
          JSON.stringify(relationship.referencedColumns)
    );
    assertEqual(
      matchingConstraints.length,
      1,
      `${description} authoritative constraint lookup`
    );
    const constraint = matchingConstraints[0];
    if (!constraint || constraint.definition.length === 0) {
      throw new Error(`${description} constraint definition was unavailable.`);
    }

    const before = await readState();
    let postgresError:
      { name?: string; code?: string; constraint_name?: string } | undefined;
    try {
      await foreignKeySql.begin((tx) => tx.unsafe(command));
    } catch (error) {
      if (error instanceof Error) {
        postgresError = error;
      }
    }
    assertEqual(
      postgresError?.name,
      'PostgresError',
      `${description} error type`
    );
    assertEqual(postgresError?.code, '23503', `${description} error code`);
    assertEqual(
      postgresError?.constraint_name,
      constraint.conname,
      `${description} constraint name`
    );
    assertEqual(await readState(), before, `${description} total state`);
  };
  const clearSignals = async (description: string): Promise<void> => {
    let parentTriggerDisabled = false;
    let targetTriggerDisabled = false;
    try {
      await firstSql`alter table public_verification_moderation_signal disable trigger public_verification_moderation_signal_immutable`;
      parentTriggerDisabled = true;
      await firstSql`alter table public_verification_moderation_signal_target disable trigger public_verification_moderation_signal_target_immutable`;
      targetTriggerDisabled = true;
      await firstSql`delete from public_verification_moderation_signal_target`;
      await firstSql`delete from public_verification_moderation_signal`;
    } finally {
      try {
        if (targetTriggerDisabled) {
          await firstSql`alter table public_verification_moderation_signal_target enable trigger public_verification_moderation_signal_target_immutable`;
        }
      } finally {
        if (parentTriggerDisabled) {
          await firstSql`alter table public_verification_moderation_signal enable trigger public_verification_moderation_signal_immutable`;
        }
      }
    }
    assertEqual(await rowCount(), '0|0', description);
  };

  try {
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '014_public_verification_moderation_signal.sql'"
      ),
      '1',
      'Public moderation signal migration ledger'
    );

    const missingFinding = publicFindingFixture('moderation-db-missing');
    const missingFindingSignal = createPublicFindingModerationSignal({
      finding: missingFinding,
      reporterRef: 'reporter:public:missing-finding',
      reasonCode: 'spam_or_duplicate',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:01:00.000Z',
      targetEvidenceIds: [missingFinding.evidence[0]!.id]
    });
    await expectRepositoryError(
      repository.savePublicFindingModerationSignal(missingFindingSignal),
      'finding_unavailable',
      'Missing moderation signal finding rejection'
    );
    assertEqual(await rowCount(), '0|0', 'Missing moderation signal writes');

    await findingRepository.savePublicFinding(firstFinding);
    await findingRepository.savePublicFinding(secondFinding);
    const absentTarget = rehashPublicFindingModerationSignal({
      findingId: firstFinding.id,
      reporterRef: 'reporter:public:absent-target',
      reasonCode: 'private_data_exposure_risk',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:02:00.000Z',
      targetEvidenceIds: [`evidence:${'0'.repeat(64)}`]
    });
    await expectRepositoryError(
      repository.savePublicFindingModerationSignal(absentTarget),
      'moderation_target_unavailable',
      'Unavailable moderation signal target rejection'
    );
    assertEqual(await rowCount(), '0|0', 'Unavailable target signal writes');

    assertEqual(
      await repository.getPublicFindingModerationSignal(original.id),
      undefined,
      'Missing public finding moderation signal'
    );
    await repository.savePublicFindingModerationSignal(original);
    const retained = await repository.getPublicFindingModerationSignal(
      original.id
    );
    assertDeepEqual(retained, original, 'Public moderation signal round trip');
    assertDeepEqual(
      retained?.targetEvidenceIds,
      original.targetEvidenceIds,
      'Public moderation signal target order'
    );
    assertEqual(
      [Object.isFrozen(retained), Object.isFrozen(retained?.targetEvidenceIds)],
      [true, true],
      'Public moderation signal freezing'
    );
    await repository.savePublicFindingModerationSignal(original);
    assertEqual(
      await signalState(original.id),
      '1|2',
      'Public moderation signal exact replay'
    );

    const concurrent = createPublicFindingModerationSignal({
      finding: secondFinding,
      reporterRef: 'reporter:public:moderation-concurrent',
      reasonCode: 'harassment_or_doxxing_risk',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:03:00.000Z',
      targetEvidenceIds: secondFinding.evidence.map(({ id }) => id)
    });
    const concurrentOutcomes = await Promise.allSettled([
      repository.savePublicFindingModerationSignal(concurrent),
      secondRepository.savePublicFindingModerationSignal(concurrent)
    ]);
    assertEqual(
      concurrentOutcomes.map(({ status }) => status),
      ['fulfilled', 'fulfilled'],
      'Concurrent public moderation signal replay'
    );
    assertEqual(
      await signalState(concurrent.id),
      '1|2',
      'Concurrent public moderation signal rows'
    );

    const rollback = createPublicFindingModerationSignal({
      finding: secondFinding,
      reporterRef: 'reporter:public:moderation-rollback',
      reasonCode: 'spam_or_duplicate',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:04:00.000Z',
      targetEvidenceIds: secondFinding.evidence.map(({ id }) => id)
    });
    const beforeRollback = await rowCount();
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          create function reject_public_moderation_target_test_insert()
          returns trigger language plpgsql as $$
          begin raise exception 'test moderation target failure'; end;
          $$;
          create trigger reject_public_moderation_target_test_insert
          before insert on public_verification_moderation_signal_target
          for each row when (new.ordinal = 1)
          execute function reject_public_moderation_target_test_insert();
        `
      ]);
      await expectRepositoryError(
        repository.savePublicFindingModerationSignal(rollback),
        'persistence_unavailable',
        'Moderation signal target transaction failure'
      );
      assertEqual(
        await rowCount(),
        beforeRollback,
        'Public moderation signal transaction total rollback'
      );
      assertEqual(
        await signalState(rollback.id),
        '0|0',
        'Public moderation signal transaction rollback'
      );
    } finally {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--command',
        `
          drop trigger if exists reject_public_moderation_target_test_insert
            on public_verification_moderation_signal_target;
          drop function if exists reject_public_moderation_target_test_insert();
        `
      ]);
    }

    const immutableState = await rowCount();
    for (const table of [
      'public_verification_moderation_signal',
      'public_verification_moderation_signal_target'
    ] as const) {
      for (const action of ['update', 'delete'] as const) {
        let message: string | undefined;
        try {
          if (action === 'update') {
            await firstSql.unsafe(
              `update ${table} set ${table === 'public_verification_moderation_signal' ? 'signal_hash = signal_hash' : 'ordinal = ordinal'} where ${table === 'public_verification_moderation_signal' ? 'id' : 'moderation_signal_id'} = '${original.id}'`
            );
          } else {
            await firstSql.unsafe(
              `delete from ${table} where ${table === 'public_verification_moderation_signal' ? 'id' : 'moderation_signal_id'} = '${original.id}'`
            );
          }
        } catch (error) {
          message = error instanceof Error ? error.message : undefined;
        }
        assertEqual(
          message,
          'Public verification moderation signal records are immutable.',
          `${table} ${action} immutable message`
        );
        assertEqual(
          await rowCount(),
          immutableState,
          `${table} ${action} preservation`
        );
      }
    }

    const ownership = createPublicFindingModerationSignal({
      finding: firstFinding,
      reporterRef: 'reporter:public:moderation-ownership',
      reasonCode: 'private_data_exposure_risk',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:05:00.000Z',
      targetEvidenceIds: firstFinding.evidence.map(({ id }) => id)
    });
    await repository.savePublicFindingModerationSignal(ownership);

    async function expectStoredSignalInvalid(
      description: string,
      mutate: () => Promise<unknown>,
      restoreSql: string,
      afterMutation?: () => Promise<void>
    ): Promise<void> {
      let parentTriggerDisabled = false;
      let targetTriggerDisabled = false;
      let mutationApplied = false;
      const before = await rowCount();
      try {
        await firstSql`alter table public_verification_moderation_signal disable trigger public_verification_moderation_signal_immutable`;
        parentTriggerDisabled = true;
        await firstSql`alter table public_verification_moderation_signal_target disable trigger public_verification_moderation_signal_target_immutable`;
        targetTriggerDisabled = true;
        await mutate();
        mutationApplied = true;
        await afterMutation?.();
        await expectRepositoryError(
          repository.getPublicFindingModerationSignal(original.id),
          'stored_record_invalid',
          description
        );
      } finally {
        try {
          if (mutationApplied) {
            await firstSql.begin((tx) => tx.unsafe(restoreSql));
          }
        } finally {
          try {
            if (targetTriggerDisabled) {
              await firstSql`alter table public_verification_moderation_signal_target enable trigger public_verification_moderation_signal_target_immutable`;
            }
          } finally {
            if (parentTriggerDisabled) {
              await firstSql`alter table public_verification_moderation_signal enable trigger public_verification_moderation_signal_immutable`;
            }
          }
        }
      }
      assertEqual(await rowCount(), before, `${description} cleanup rows`);
      assertDeepEqual(
        await repository.getPublicFindingModerationSignal(original.id),
        original,
        `${description} restoration`
      );
    }

    await expectStoredSignalInvalid(
      'Stored moderation signal target count mismatch',
      () => firstSql`
        update public_verification_moderation_signal set target_count = 1
        where id = ${original.id}
      `,
      `update public_verification_moderation_signal set target_count = 2
       where id = '${original.id}'`
    );
    await expectStoredSignalInvalid(
      'Stored moderation signal target ordinal gap',
      () => firstSql`
        update public_verification_moderation_signal_target set ordinal = ordinal + 5
        where moderation_signal_id = ${original.id}
      `,
      `update public_verification_moderation_signal_target
       set ordinal = case evidence_id
         when '${original.targetEvidenceIds[0]!}' then 0
         when '${original.targetEvidenceIds[1]!}' then 1
       end
       where moderation_signal_id = '${original.id}'`
    );
    await expectStoredSignalInvalid(
      'Stored moderation signal hash mismatch',
      () => firstSql`
        update public_verification_moderation_signal set signal_hash = ${'0'.repeat(64)}
        where id = ${original.id}
      `,
      `update public_verification_moderation_signal
       set signal_hash = '${original.signalHash}' where id = '${original.id}'`
    );
    const movedEvidenceId = original.targetEvidenceIds[0]!;
    await expectStoredSignalInvalid(
      'Stored moderation signal child ownership mismatch',
      () =>
        firstSql.begin(async (tx) => {
          await tx`
            delete from public_verification_moderation_signal_target
            where moderation_signal_id = ${ownership.id}
              and evidence_id = ${movedEvidenceId}
          `;
          await tx`
            update public_verification_moderation_signal_target
            set moderation_signal_id = ${ownership.id}, ordinal = 1
            where moderation_signal_id = ${original.id}
              and evidence_id = ${movedEvidenceId}
          `;
        }),
      `update public_verification_moderation_signal_target
       set moderation_signal_id = '${original.id}', ordinal = 0
       where moderation_signal_id = '${ownership.id}'
         and evidence_id = '${movedEvidenceId}';
       insert into public_verification_moderation_signal_target (
         moderation_signal_id, finding_id, evidence_id, ordinal
       ) values (
         '${ownership.id}', '${ownership.findingId}', '${movedEvidenceId}', 1
       )`,
      async () => {
        const movedRows = await firstSql<
          {
            moderation_signal_id: string;
            finding_id: string;
            evidence_id: string;
          }[]
        >`
          select moderation_signal_id, finding_id, evidence_id
          from public_verification_moderation_signal_target
          where moderation_signal_id = ${ownership.id}
            and evidence_id = ${movedEvidenceId}
        `;
        assertDeepEqual(
          movedRows,
          [
            {
              moderation_signal_id: ownership.id,
              finding_id: ownership.findingId,
              evidence_id: movedEvidenceId
            }
          ],
          'Stored moderation signal exact child ownership mutation'
        );
      }
    );
    assertDeepEqual(
      await repository.getPublicFindingModerationSignal(ownership.id),
      ownership,
      'Stored moderation signal ownership aggregate restoration'
    );

    const partial = createPublicFindingModerationSignal({
      finding: secondFinding,
      reporterRef: 'reporter:public:moderation-partial',
      reasonCode: 'manipulation_indicator',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:06:00.000Z',
      targetEvidenceIds: secondFinding.evidence.map(({ id }) => id)
    });
    await firstSql`
      insert into public_verification_moderation_signal (
        id, finding_id, reporter_ref, reason_code, policy_version,
        signaled_at, signal_hash, target_count
      ) values (
        ${partial.id}, ${partial.findingId}, ${partial.reporterRef},
        ${partial.reasonCode}, ${partial.policyVersion}, ${partial.signaledAt},
        ${partial.signalHash}, ${partial.targetEvidenceIds.length}
      )
    `;
    await expectRepositoryError(
      repository.savePublicFindingModerationSignal(partial),
      'stored_record_conflict',
      'Partial moderation signal replay conflict'
    );
    assertEqual(
      await signalState(partial.id),
      '1|0',
      'Partial moderation signal remains unrepaired'
    );

    await clearSignals('Public moderation signal destructive fixture cleanup');

    const missingId = `moderation-signal:${'1'.repeat(64)}`;
    const missingFindingId = `finding:${'1'.repeat(64)}`;
    await expectModerationForeignKeyRejection(
      `insert into public_verification_moderation_signal (
        id, finding_id, reporter_ref, reason_code, policy_version,
        signaled_at, signal_hash, target_count
      ) values (
        '${missingId}', '${missingFindingId}', 'reporter:public:direct-missing',
        'spam_or_duplicate', '1.0.0', now(), '${'1'.repeat(64)}', 1
      )`,
      {
        sourceTable: 'public_verification_moderation_signal',
        sourceColumns: ['finding_id'],
        referencedTable: 'public_verification_finding',
        referencedColumns: ['id']
      },
      'Direct missing moderation finding foreign key',
      rowCount
    );
    assertEqual(await rowCount(), '0|0', 'Missing finding FK rows');

    const mismatched = createPublicFindingModerationSignal({
      finding: firstFinding,
      reporterRef: 'reporter:public:direct-mismatch',
      reasonCode: 'spam_or_duplicate',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:07:00.000Z',
      targetEvidenceIds: [firstFinding.evidence[0]!.id]
    });
    await expectModerationForeignKeyRejection(
      `insert into public_verification_moderation_signal (
         id, finding_id, reporter_ref, reason_code, policy_version,
         signaled_at, signal_hash, target_count
       ) values (
         '${mismatched.id}', '${mismatched.findingId}', '${mismatched.reporterRef}',
         '${mismatched.reasonCode}', '${mismatched.policyVersion}',
         '${mismatched.signaledAt}', '${mismatched.signalHash}', 1
       );
       insert into public_verification_moderation_signal_target (
         moderation_signal_id, finding_id, evidence_id, ordinal
       ) values (
         '${mismatched.id}', '${secondFinding.id}',
         '${secondFinding.evidence[0]!.id}', 0
       );`,
      {
        sourceTable: 'public_verification_moderation_signal_target',
        sourceColumns: ['moderation_signal_id', 'finding_id'],
        referencedTable: 'public_verification_moderation_signal',
        referencedColumns: ['id', 'finding_id']
      },
      'Direct mismatched moderation signal ownership foreign key',
      rowCount
    );
    assertEqual(await rowCount(), '0|0', 'Mismatched ownership FK rows');

    const missingTarget = rehashPublicFindingModerationSignal({
      findingId: firstFinding.id,
      reporterRef: 'reporter:public:direct-missing-target',
      reasonCode: 'spam_or_duplicate',
      policyVersion: '1.0.0',
      signaledAt: '2026-07-19T02:08:00.000Z',
      targetEvidenceIds: [`evidence:${'2'.repeat(64)}`]
    });
    await expectModerationForeignKeyRejection(
      `insert into public_verification_moderation_signal (
         id, finding_id, reporter_ref, reason_code, policy_version,
         signaled_at, signal_hash, target_count
       ) values (
         '${missingTarget.id}', '${missingTarget.findingId}',
         '${missingTarget.reporterRef}', '${missingTarget.reasonCode}',
         '${missingTarget.policyVersion}', '${missingTarget.signaledAt}',
         '${missingTarget.signalHash}', 1
       );
       insert into public_verification_moderation_signal_target (
         moderation_signal_id, finding_id, evidence_id, ordinal
       ) values (
         '${missingTarget.id}', '${missingTarget.findingId}',
         '${missingTarget.targetEvidenceIds[0]!}', 0
       );`,
      {
        sourceTable: 'public_verification_moderation_signal_target',
        sourceColumns: ['finding_id', 'evidence_id'],
        referencedTable: 'public_verification_evidence',
        referencedColumns: ['finding_id', 'evidence_id']
      },
      'Direct missing moderation target foreign key',
      rowCount
    );
    assertEqual(await rowCount(), '0|0', 'Missing target FK rows');

    const downMigrationSource = await readFile(
      join(
        migrationsDirectory,
        '014_public_verification_moderation_signal.down.sql'
      ),
      'utf8'
    );
    const downMigration = downMigrationSource.toLowerCase();
    const lockStatements = [
      ...downMigration.matchAll(
        /lock table public_verification_moderation_signal(?:_target)? in access exclusive mode;/g
      )
    ].map(([statement]) => statement);
    assertEqual(
      lockStatements,
      [
        'lock table public_verification_moderation_signal in access exclusive mode;',
        'lock table public_verification_moderation_signal_target in access exclusive mode;'
      ],
      'Public moderation signal down migration lock order'
    );

    let releaseLocks = () => {};
    let locksAcquired: (pid: number) => void = () => {};
    let locksRejected: (error: unknown) => void = () => {};
    const release = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const acquired = new Promise<number>((resolve, reject) => {
      locksAcquired = resolve;
      locksRejected = reject;
    });
    const lockTransaction = lockSql.begin(async (tx) => {
      try {
        const pidRows = await tx<
          { pid: number }[]
        >`select pg_backend_pid() as pid`;
        const pid = pidRows[0]?.pid;
        if (pid === undefined)
          throw new Error('Missing moderation blocker PID.');
        await tx`lock table public_verification_moderation_signal in access exclusive mode`;
        await tx`lock table public_verification_moderation_signal_target in access exclusive mode`;
        locksAcquired(pid);
        await release;
      } catch (error) {
        locksRejected(error);
        throw error;
      }
    });
    let insert: Promise<void> | undefined;
    let insertStarted = false;
    let lockedSignal:
      ReturnType<typeof createPublicFindingModerationSignal> | undefined;
    try {
      lockedSignal = createPublicFindingModerationSignal({
        finding: firstFinding,
        reporterRef: 'reporter:public:moderation-down-lock',
        reasonCode: 'manipulation_indicator',
        policyVersion: '1.0.0',
        signaledAt: '2026-07-19T02:09:00.000Z',
        targetEvidenceIds: firstFinding.evidence.map(({ id }) => id)
      });
      const blockerPid = await acquired;
      const inserterPidRows = await inserterSql<{ pid: number }[]>`
        select pg_backend_pid() as pid
      `;
      const inserterPid = inserterPidRows[0]?.pid;
      if (inserterPid === undefined) {
        throw new Error('Missing moderation inserter PID.');
      }
      const objectRows = await observerSql<
        { database_oid: number; relation_oid: number; relation_name: string }[]
      >`
        select (
          select oid::int from pg_database where datname = current_database()
        ) as database_oid,
        'public_verification_moderation_signal'::regclass::oid::int as relation_oid,
        'public_verification_moderation_signal'::regclass::text as relation_name
      `;
      const databaseOid = objectRows[0]?.database_oid;
      const relationOid = objectRows[0]?.relation_oid;
      const relationName = objectRows[0]?.relation_name;
      if (
        databaseOid === undefined ||
        relationOid === undefined ||
        relationName !== 'public_verification_moderation_signal'
      ) {
        throw new Error('Missing moderation lock object identifiers.');
      }
      let insertFinished = false;
      insert = inserterRepository
        .savePublicFindingModerationSignal(lockedSignal)
        .finally(() => {
          insertFinished = true;
        });
      void insert.catch(() => {});
      insertStarted = true;
      const deadline = Date.now() + 5_000;
      let observed = false;
      while (!observed) {
        const rows = await observerSql<
          {
            inserter_pid: number;
            database_oid: number;
            relation_oid: number;
            relation_name: string;
            mode: string;
            granted: boolean;
            blockers: number[];
          }[]
        >`
          select waiting_lock.pid as inserter_pid,
            waiting_lock.database::int as database_oid,
            waiting_lock.relation::int as relation_oid,
            locked_relation.relname as relation_name,
            waiting_lock.mode, waiting_lock.granted,
            pg_blocking_pids(waiting_lock.pid) as blockers
          from pg_locks waiting_lock
          join pg_class locked_relation on locked_relation.oid = waiting_lock.relation
          where waiting_lock.pid = ${inserterPid}
            and waiting_lock.database = ${databaseOid}
            and waiting_lock.relation = ${relationOid}
            and waiting_lock.mode = 'RowExclusiveLock'
            and not waiting_lock.granted
            and locked_relation.relname = ${relationName}
            and ${blockerPid} = any(pg_blocking_pids(waiting_lock.pid))
        `;
        const row = rows[0];
        observed =
          row?.inserter_pid === inserterPid &&
          row.database_oid === databaseOid &&
          row.relation_oid === relationOid &&
          row.relation_name === relationName &&
          row.mode === 'RowExclusiveLock' &&
          row.granted === false &&
          row.blockers.includes(blockerPid);
        if (!observed) {
          if (Date.now() >= deadline) {
            throw new Error(
              'Moderation signal insert did not wait for the down lock.'
            );
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      assertEqual(
        insertFinished,
        false,
        'Moderation signal insert remains blocked by down migration lock'
      );
    } finally {
      releaseLocks();
      try {
        await lockTransaction;
      } finally {
        if (insertStarted && insert) await insert;
      }
    }
    if (!lockedSignal) throw new Error('Missing down-lock moderation signal.');
    assertDeepEqual(
      await repository.getPublicFindingModerationSignal(lockedSignal.id),
      lockedSignal,
      'Moderation signal insert completes after down lock release'
    );

    const beforeDown = await rowCount();
    let downMessage: string | undefined;
    try {
      await inserterSql.unsafe(downMigrationSource);
    } catch (error) {
      downMessage = error instanceof Error ? error.message : undefined;
      await inserterSql.unsafe('rollback');
    }
    assertEqual(
      downMessage,
      'Refusing to remove public verification moderation signal records.',
      'Public moderation signal rollback refusal message'
    );
    assertEqual(
      await rowCount(),
      beforeDown,
      'Public moderation rollback preservation'
    );

    await clearSignals('Public moderation signal cleanup');
    await runMigrations(databaseUrl);
    assertEqual(
      await queryScalar(
        commands,
        databaseUrl,
        "select count(*) from schema_migration where name = '014_public_verification_moderation_signal.sql'"
      ),
      '1',
      'Public moderation signal migration replay ledger'
    );
  } finally {
    try {
      if ((await rowCount()) !== '0|0') {
        await clearSignals('Public moderation signal final cleanup');
      }
    } finally {
      try {
        await observerSql.end();
      } finally {
        try {
          await lockSql.end();
        } finally {
          try {
            await foreignKeySql.end();
          } finally {
            try {
              await inserterSql.end();
            } finally {
              try {
                await secondSql.end();
              } finally {
                await firstSql.end();
              }
            }
          }
        }
      }
    }
  }
}

async function verifyOperationalEvidence(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const evidenceHash = 'a'.repeat(64);
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=1',
    '--command',
    `
      insert into operational_slo_observation (
        id, service, outcome, latency_bucket, sampled_at, evidence_hash
      ) values (
        'slo:${'b'.repeat(64)}', 'api', 'met', 'under_1s',
        '2026-07-17T00:00:00.000Z', '${evidenceHash}'
      );
      insert into operational_incident (
        id, severity, state, opened_at, resolved_at, evidence_hash
      ) values (
        'incident:${'c'.repeat(64)}', 'high', 'resolved',
        '2026-07-17T00:00:00.000Z', '2026-07-17T00:05:00.000Z',
        '${evidenceHash}'
      );
      insert into backup_restore_drill (
        id, backup_outcome, restore_outcome, verified_at, evidence_hash
      ) values (
        'drill:${'d'.repeat(64)}', 'passed', 'unavailable',
        '2026-07-17T00:00:00.000Z', '${evidenceHash}'
      );
    `
  ]);

  const readState = () =>
    queryScalar(
      commands,
      databaseUrl,
      `
        select concat_ws('|',
          (select count(*) from operational_slo_observation)::text,
          (select count(*) from operational_incident)::text,
          (select count(*) from backup_restore_drill)::text
        )
      `
    );
  for (const table of [
    'operational_slo_observation',
    'operational_incident',
    'backup_restore_drill'
  ]) {
    await expectSqlRejection(
      commands,
      databaseUrl,
      `update ${table} set evidence_hash = '${'e'.repeat(64)}'`,
      `${table} update`,
      readState
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `delete from ${table}`,
      `${table} delete`,
      readState
    );
  }

  let rollbackRejected = false;
  try {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--file',
      join(migrationsDirectory, '009_operational_evidence.down.sql')
    ]);
  } catch {
    rollbackRejected = true;
  }
  if (!rollbackRejected) {
    throw new Error(
      'Operational evidence rollback was accepted with evidence.'
    );
  }
  assertEqual(await readState(), '1|1|1', 'Operational evidence preservation');
}

async function verifyConcurrentOperationalEvidenceReplay(
  commands: Record<CommandName, string>,
  databaseUrl: string,
  table: string,
  triggerName: string,
  evidenceId: string,
  store: (
    repository: ReturnType<
      typeof connectOperationalEvidenceRepository
    >['repository']
  ) => Promise<unknown>,
  evidence: unknown,
  description: string
): Promise<void> {
  const first = connectOperationalEvidenceRepository(databaseUrl);
  const second = connectOperationalEvidenceRepository(databaseUrl);
  const functionName = `${triggerName}_function`;
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=1',
    '--command',
    `create function ${functionName}() returns trigger language plpgsql as $$
      begin
        perform pg_sleep(0.2);
        return new;
      end
    $$;
    create trigger ${triggerName}
    before insert on ${table}
    for each row when (new.id = '${evidenceId}')
    execute function ${functionName}()`
  ]);
  try {
    const results = await Promise.allSettled([
      store(first.repository),
      store(second.repository)
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    assertEqual(
      {
        fulfilled: fulfilled.length,
        rejected: results.length - fulfilled.length
      },
      { fulfilled: 2, rejected: 0 },
      `${description} outcomes`
    );
    assertEqual(
      fulfilled.map((result) => result.value),
      [evidence, evidence],
      `${description} evidence`
    );
  } finally {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `drop trigger ${triggerName} on ${table}; drop function ${functionName}()`
    ]);
    await second.close();
    await first.close();
  }
}

async function verifyOperationalEvidenceRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const connection = connectOperationalEvidenceRepository(databaseUrl);
  const slo = createOperationalSloObservation({
    service: 'worker',
    outcome: 'unavailable',
    latencyBucket: 'over_5s',
    sampledAt: '2026-07-17T01:00:00.000Z'
  });
  const incident = createOperationalIncident({
    severity: 'critical',
    state: 'open',
    openedAt: '2026-07-17T01:00:00.000Z'
  });
  const drill = createBackupRestoreDrill({
    backupOutcome: 'failed',
    restoreOutcome: 'passed',
    verifiedAt: '2026-07-17T01:00:00.000Z'
  });

  try {
    assertEqual(
      await connection.repository.storeSloObservation(slo),
      slo,
      'Operational SLO storage'
    );
    assertEqual(
      await connection.repository.storeIncident(incident),
      incident,
      'Operational incident storage'
    );
    assertEqual(
      await connection.repository.storeBackupRestoreDrill(drill),
      drill,
      'Operational drill storage'
    );
    assertEqual(
      await connection.repository.storeSloObservation(slo),
      slo,
      'Operational SLO exact replay'
    );
    assertEqual(
      await connection.repository.storeIncident(incident),
      incident,
      'Operational incident exact replay'
    );
    assertEqual(
      await connection.repository.storeBackupRestoreDrill(drill),
      drill,
      'Operational drill exact replay'
    );
    const concurrentSlo = createOperationalSloObservation({
      service: 'worker',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: '2026-07-17T01:01:00.000Z'
    });
    const concurrentIncident = createOperationalIncident({
      severity: 'high',
      state: 'open',
      openedAt: '2026-07-17T01:01:00.000Z'
    });
    const concurrentDrill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'failed',
      verifiedAt: '2026-07-17T01:01:00.000Z'
    });
    await verifyConcurrentOperationalEvidenceReplay(
      commands,
      databaseUrl,
      'operational_slo_observation',
      'delay_operational_slo_test_insert',
      concurrentSlo.id,
      (repository) => repository.storeSloObservation(concurrentSlo),
      concurrentSlo,
      'Concurrent operational SLO exact replay'
    );
    await verifyConcurrentOperationalEvidenceReplay(
      commands,
      databaseUrl,
      'operational_incident',
      'delay_operational_incident_test_insert',
      concurrentIncident.id,
      (repository) => repository.storeIncident(concurrentIncident),
      concurrentIncident,
      'Concurrent operational incident exact replay'
    );
    await verifyConcurrentOperationalEvidenceReplay(
      commands,
      databaseUrl,
      'backup_restore_drill',
      'delay_backup_restore_drill_test_insert',
      concurrentDrill.id,
      (repository) => repository.storeBackupRestoreDrill(concurrentDrill),
      concurrentDrill,
      'Concurrent operational drill exact replay'
    );
    assertEqual(
      await connection.repository.findSloObservation(slo.id),
      slo,
      'Operational SLO strict lookup'
    );
    assertEqual(
      await connection.repository.findIncident(incident.id),
      incident,
      'Operational incident strict lookup'
    );
    assertEqual(
      await connection.repository.findBackupRestoreDrill(drill.id),
      drill,
      'Operational drill strict lookup'
    );
  } finally {
    await connection.close();
  }
}

async function verifyOperationsSecurityRepository(
  databaseUrl: string
): Promise<{ alertId: string; requestId: string }> {
  const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';
  const alerts: OperationalAlert[] = [
    {
      id: 'alert:operations:identical',
      networkId: 'rh-chain',
      assetId: 'asset-a',
      type: 'role',
      severity: 'warning',
      status: 'open',
      evidenceEventId: null,
      openedAt: '2026-07-14T01:00:00.000Z'
    },
    {
      id: 'alert:operations:stale',
      networkId: 'rh-chain',
      assetId: 'asset-a',
      type: 'pause',
      severity: 'critical',
      status: 'open',
      evidenceEventId: null,
      openedAt: '2026-07-14T01:01:00.000Z'
    },
    {
      id: 'alert:operations:conflict',
      networkId: 'rh-chain',
      assetId: 'asset-a',
      type: 'policy',
      severity: 'warning',
      status: 'open',
      evidenceEventId: null,
      openedAt: '2026-07-14T01:02:00.000Z'
    }
  ];
  const alertConnection = connectAlertRepository(databaseUrl);
  try {
    for (const alert of alerts) {
      assertEqual(
        (await alertConnection.repository.store(alert)).status,
        'inserted',
        `${alert.id} seed`
      );
    }
  } finally {
    await alertConnection.close();
  }

  const commandFor = (
    alert: OperationalAlert,
    requestId: string,
    reasonFamily: AlertAcknowledgementCommand['reasonFamily']
  ): AlertAcknowledgementCommand => ({
    alertId: alert.id,
    actorRef,
    requestId,
    expectedVersion: 0,
    reasonFamily,
    acknowledgedAt: '2026-07-14T01:10:00.000Z'
  });
  const originalCommand = commandFor(
    alerts[0],
    '018f6f4f-4e26-7e9a-9f3f-42f951c9f470',
    'investigation_started'
  );
  const first = connectOperationsSecurityRepository(databaseUrl);
  const second = connectOperationsSecurityRepository(databaseUrl);
  let originalAcknowledgement: Awaited<
    ReturnType<typeof first.repository.acknowledge>
  >;
  try {
    const identicalResults = await Promise.allSettled([
      first.repository.acknowledge(originalCommand),
      second.repository.acknowledge(originalCommand)
    ]);
    const identicalFulfilled = identicalResults.filter(
      (result) => result.status === 'fulfilled'
    );
    const identicalRejected = identicalResults.filter(
      (result) => result.status === 'rejected'
    );
    assertEqual(
      {
        fulfilled: identicalFulfilled.length,
        rejected: identicalRejected.length
      },
      { fulfilled: 2, rejected: 0 },
      'Concurrent exact replay outcomes'
    );
    const firstAcknowledgement = identicalFulfilled[0]?.value;
    const secondAcknowledgement = identicalFulfilled[1]?.value;
    if (!firstAcknowledgement || !secondAcknowledgement) {
      throw new Error('Concurrent exact replay did not return two results.');
    }
    assertEqual(
      firstAcknowledgement,
      secondAcknowledgement,
      'Concurrent exact replay acknowledgement'
    );
    originalAcknowledgement = firstAcknowledgement;

    const staleResults = await Promise.allSettled([
      first.repository.acknowledge(
        commandFor(
          alerts[1],
          '018f6f4f-4e26-7e9a-9f3f-42f951c9f471',
          'investigation_started'
        )
      ),
      second.repository.acknowledge(
        commandFor(
          alerts[1],
          '018f6f4f-4e26-7e9a-9f3f-42f951c9f472',
          'mitigation_in_progress'
        )
      )
    ]);
    const staleFulfilled = staleResults.filter(
      (result) => result.status === 'fulfilled'
    );
    const staleRejected = staleResults.filter(
      (result) => result.status === 'rejected'
    );
    assertEqual(
      {
        fulfilled: staleFulfilled.length,
        rejected: staleRejected.length,
        staleErrors: staleRejected.filter(
          (result) => result.reason instanceof StaleAlertVersionError
        ).length
      },
      { fulfilled: 1, rejected: 1, staleErrors: 1 },
      'Concurrent stale writer outcomes'
    );

    const conflictRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f473';
    const conflictResults = await Promise.allSettled([
      first.repository.acknowledge(
        commandFor(alerts[2], conflictRequestId, 'investigation_started')
      ),
      second.repository.acknowledge(
        commandFor(alerts[2], conflictRequestId, 'known_condition')
      )
    ]);
    const conflictFulfilled = conflictResults.filter(
      (result) => result.status === 'fulfilled'
    );
    const conflictRejected = conflictResults.filter(
      (result) => result.status === 'rejected'
    );
    assertEqual(
      {
        fulfilled: conflictFulfilled.length,
        rejected: conflictRejected.length,
        conflictErrors: conflictRejected.filter(
          (result) => result.reason instanceof AcknowledgementConflictError
        ).length
      },
      { fulfilled: 1, rejected: 1, conflictErrors: 1 },
      'Concurrent conflicting replay outcomes'
    );
  } finally {
    await second.close();
    await first.close();
  }

  const restarted = connectOperationsSecurityRepository(databaseUrl);
  try {
    assertEqual(
      await restarted.repository.acknowledge(originalCommand),
      originalAcknowledgement,
      'Restarted exact acknowledgement replay'
    );
  } finally {
    await restarted.close();
  }

  const ingestion = connectAlertRepository(databaseUrl);
  try {
    const beforeReplay = await ingestion.repository.findPersistedById(
      originalCommand.alertId
    );
    assertEqual(
      await ingestion.repository.store(alerts[0]),
      { alert: alerts[0], status: 'unchanged' },
      'Acknowledged monitoring alert replay'
    );
    assertEqual(
      await ingestion.repository.findPersistedById(originalCommand.alertId),
      beforeReplay,
      'Acknowledged monitoring alert projection preservation'
    );
    assertEqual(
      { status: beforeReplay?.status, version: beforeReplay?.version },
      { status: 'acknowledged', version: 1 },
      'Acknowledged monitoring alert lifecycle'
    );
  } finally {
    await ingestion.close();
  }

  return {
    alertId: originalCommand.alertId,
    requestId: originalCommand.requestId
  };
}

async function verifyOperationsSecurityDatabaseGuards(
  commands: Record<CommandName, string>,
  databaseUrl: string,
  acknowledged: { alertId: string; requestId: string }
): Promise<void> {
  const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';
  const openAlerts: OperationalAlert[] = [
    'projection-prefix',
    'audit-prefix',
    'semantic-mismatch',
    'direct-projection',
    'direct-linkage',
    'delete-guard'
  ].map((suffix, index) => ({
    id: `alert:operations:${suffix}`,
    networkId: 'rh-chain',
    assetId: 'asset-a',
    type: 'document',
    severity: 'warning',
    status: 'open',
    evidenceEventId: null,
    openedAt: `2026-07-14T02:0${String(index)}:00.000Z`
  }));
  const alertConnection = connectAlertRepository(databaseUrl);
  try {
    for (const alert of openAlerts) {
      assertEqual(
        (await alertConnection.repository.store(alert)).status,
        'inserted',
        `${alert.id} guard seed`
      );
    }
  } finally {
    await alertConnection.close();
  }

  const stateFor = (alertId: string, requestId: string) =>
    readOperationsSecurityState(commands, databaseUrl, alertId, requestId);
  const projectionRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f474';
  await expectSqlRejection(
    commands,
    databaseUrl,
    `
      begin;
      update alert set
        status = 'acknowledged', version = 1,
        acknowledged_at = '2026-07-14T02:10:00.000Z'
      where id = '${openAlerts[0].id}';
      commit;
    `,
    'Projection-only acknowledgement transaction',
    () => stateFor(openAlerts[0].id, projectionRequestId)
  );

  const auditPrefixRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f475';
  await expectSqlRejection(
    commands,
    databaseUrl,
    `
      begin;
      update alert set
        status = 'acknowledged', version = 1,
        acknowledged_at = '2026-07-14T02:11:00.000Z'
      where id = '${openAlerts[1].id}';
      insert into audit_event (
        id, schema_version, actor_ref, action, subject_type, subject_id,
        before_sha256, after_sha256, outcome, correlation_id, request_id,
        occurred_at
      ) values (
        'audit:${auditPrefixRequestId}', 1, '${actorRef}',
        'alert.acknowledged', 'alert', '${openAlerts[1].id}',
        '${'1'.repeat(64)}', '${'2'.repeat(64)}', 'accepted',
        '${auditPrefixRequestId}', '${auditPrefixRequestId}',
        '2026-07-14T02:11:00.000Z'
      );
      commit;
    `,
    'Alert and audit prefix transaction',
    () => stateFor(openAlerts[1].id, auditPrefixRequestId)
  );

  const mismatchRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f476';
  await expectSqlRejection(
    commands,
    databaseUrl,
    `
      begin;
      update alert set
        status = 'acknowledged', version = 1,
        acknowledged_at = '2026-07-14T02:12:00.000Z'
      where id = '${openAlerts[2].id}';
      insert into audit_event (
        id, schema_version, actor_ref, action, subject_type, subject_id,
        before_sha256, after_sha256, outcome, correlation_id, request_id,
        occurred_at
      ) values (
        'audit:${mismatchRequestId}', 1, '${actorRef}',
        'alert.acknowledged', 'alert', '${openAlerts[2].id}',
        '${'3'.repeat(64)}', '${'4'.repeat(64)}', 'accepted',
        '${mismatchRequestId}', '${mismatchRequestId}',
        '2026-07-14T02:12:00.000Z'
      );
      insert into alert_acknowledgement (
        id, alert_id, request_id, actor_ref, reason_family,
        expected_version, resulting_version, acknowledged_at, input_sha256,
        before_sha256, after_sha256, audit_event_id
      ) values (
        'ack:${mismatchRequestId}', '${openAlerts[2].id}',
        '${mismatchRequestId}', '${actorRef}', 'investigation_started',
        0, 1, '2026-07-14T02:12:00.000Z', '${'5'.repeat(64)}',
        '${'3'.repeat(64)}', '${'6'.repeat(64)}',
        'audit:${mismatchRequestId}'
      );
      commit;
    `,
    'Semantically mismatched acknowledgement transaction',
    () => stateFor(openAlerts[2].id, mismatchRequestId)
  );

  const acknowledgedState = () =>
    stateFor(acknowledged.alertId, acknowledged.requestId);
  await expectSqlRejection(
    commands,
    databaseUrl,
    `update audit_event set before_sha256 = '${'7'.repeat(64)}'
      where request_id = '${acknowledged.requestId}'`,
    'Audit event update',
    acknowledgedState
  );
  await expectSqlRejection(
    commands,
    databaseUrl,
    `update alert_acknowledgement set reason_family = 'duplicate_alert'
      where request_id = '${acknowledged.requestId}'`,
    'Alert acknowledgement update',
    acknowledgedState
  );
  await expectSqlRejection(
    commands,
    databaseUrl,
    `delete from alert_acknowledgement
      where request_id = '${acknowledged.requestId}'`,
    'Alert acknowledgement deletion',
    acknowledgedState
  );
  await expectSqlRejection(
    commands,
    databaseUrl,
    `delete from alert where id = '${openAlerts[5].id}'`,
    'Alert deletion',
    () => stateFor(openAlerts[5].id, '018f6f4f-4e26-7e9a-9f3f-42f951c9f479')
  );

  const directProjectionRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f477';
  await expectSqlRejection(
    commands,
    databaseUrl,
    `
      begin;
      update alert set
        status = 'acknowledged', version = 1,
        acknowledged_at = '2026-07-14T02:13:00.000Z'
      where id = '${openAlerts[3].id}';
      commit;
    `,
    'Direct projection-only lifecycle transition',
    () => stateFor(openAlerts[3].id, directProjectionRequestId)
  );

  const directLinkageRequestId = '018f6f4f-4e26-7e9a-9f3f-42f951c9f478';
  await expectSqlRejection(
    commands,
    databaseUrl,
    `
      begin;
      update alert set
        status = 'acknowledged', version = 1,
        acknowledged_at = '2026-07-14T02:14:00.000Z'
      where id = '${openAlerts[4].id}';
      insert into audit_event (
        id, schema_version, actor_ref, action, subject_type, subject_id,
        before_sha256, after_sha256, outcome, correlation_id, request_id,
        occurred_at
      ) values (
        'audit:${directLinkageRequestId}', 1, '${actorRef}',
        'alert.acknowledged', 'alert', '${openAlerts[4].id}',
        '${'8'.repeat(64)}', '${'9'.repeat(64)}', 'accepted',
        '${directLinkageRequestId}', '${directLinkageRequestId}',
        '2026-07-14T02:14:00.000Z'
      );
      insert into alert_acknowledgement (
        id, alert_id, request_id, actor_ref, reason_family,
        expected_version, resulting_version, acknowledged_at, input_sha256,
        before_sha256, after_sha256, audit_event_id
      ) values (
        'ack:${directLinkageRequestId}', '${openAlerts[4].id}',
        '${directLinkageRequestId}', '${actorRef}', 'known_condition',
        0, 1, '2026-07-14T02:14:01.000Z', '${'a'.repeat(64)}',
        '${'8'.repeat(64)}', '${'9'.repeat(64)}',
        'audit:${directLinkageRequestId}'
      );
      commit;
    `,
    'Direct mismatched acknowledgement linkage',
    () => stateFor(openAlerts[4].id, directLinkageRequestId)
  );
}

async function verifyPreOperationsUpgradeDatabases(
  commands: Record<CommandName, string>,
  port: number
): Promise<void> {
  const legacyAuditDatabase = 'project_dino_legacy_audit';
  const legacyAlertDatabase = 'project_dino_legacy_alert';
  let verificationFailure: { error: unknown } | undefined;
  try {
    const legacyAuditUrl = await createPreOperationsDatabase(
      commands,
      port,
      legacyAuditDatabase
    );
    const legacyAlertUrl = await createPreOperationsDatabase(
      commands,
      port,
      legacyAlertDatabase
    );

    await run(commands.psql, [
      '--dbname',
      legacyAuditUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
        insert into audit_event (
          id, action, subject_type, subject_id, outcome, correlation_id,
          occurred_at
        ) values (
          'audit:legacy:pre-007', 'legacy.recorded', 'legacy',
          'legacy:subject', 'accepted', 'legacy:correlation',
          '2026-07-14T03:00:00.000Z'
        )
      `
    ]);
    await runMigrations(legacyAuditUrl);
    assertEqual(
      await queryScalar(
        commands,
        legacyAuditUrl,
        "select schema_version from audit_event where id = 'audit:legacy:pre-007'"
      ),
      '0',
      'Legacy audit schema version'
    );
    await expectSqlRejection(
      commands,
      legacyAuditUrl,
      "delete from audit_event where id = 'audit:legacy:pre-007'",
      'Unreferenced legacy audit deletion',
      () =>
        queryScalar(
          commands,
          legacyAuditUrl,
          `
            select concat_ws('|',
              id, schema_version::text, coalesce(actor_ref, 'null'), action,
              subject_type, subject_id, coalesce(before_sha256, 'null'),
              coalesce(after_sha256, 'null'), outcome, correlation_id,
              coalesce(request_id::text, 'null'), occurred_at::text,
              (select count(*) from audit_event)::text
            ) from audit_event where id = 'audit:legacy:pre-007'
          `
        )
    );
    assertEqual(
      await queryScalar(
        commands,
        legacyAuditUrl,
        'select count(*) from schema_migration'
      ),
      '17',
      'Legacy audit migration ledger count'
    );
    assertEqual(
      await queryScalar(
        commands,
        legacyAuditUrl,
        "select count(*) from schema_migration where name = '007_operations_security.sql'"
      ),
      '1',
      'Legacy audit migration 007 ledger count'
    );
    await expectSqlRejection(
      commands,
      legacyAuditUrl,
      `
        insert into audit_event (
          id, schema_version, actor_ref, action, subject_type, subject_id,
          before_sha256, after_sha256, outcome, correlation_id, request_id,
          occurred_at
        ) values (
          'audit:legacy:post-007', 0, null, 'legacy.recorded', 'legacy',
          'legacy:subject', null, null, 'accepted', 'legacy:correlation', null,
          '2026-07-14T03:01:00.000Z'
        )
      `,
      'Post-007 legacy audit insert',
      () =>
        queryScalar(
          commands,
          legacyAuditUrl,
          "select count(*)::text || '|' || min(schema_version)::text || '|' || max(schema_version)::text from audit_event"
        )
    );

    await run(commands.psql, [
      '--dbname',
      legacyAlertUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
        insert into network (id, display_name, chain_id)
        values ('legacy-network', 'Legacy Network', 31337);
        insert into asset (
          id, network_id, contract_address, display_name, symbol, status
        ) values (
          'legacy-asset', 'legacy-network', '0x${'b'.repeat(40)}',
          'Legacy Asset', 'LGA', 'observed'
        );
        insert into alert (
          id, network_id, asset_id, type, severity, status,
          evidence_event_id, opened_at, acknowledged_at
        ) values (
          'alert:legacy:acknowledged', 'legacy-network', 'legacy-asset',
          'role', 'warning', 'acknowledged', null,
          '2026-07-14T03:00:00.000Z', '2026-07-14T03:05:00.000Z'
        )
      `
    ]);
    let migrationRejected = false;
    try {
      await runMigration(legacyAlertUrl);
    } catch {
      migrationRejected = true;
    }
    if (!migrationRejected) {
      throw new Error('Legacy acknowledged alert migration was accepted.');
    }
    assertEqual(
      await queryScalar(
        commands,
        legacyAlertUrl,
        'select count(*) from schema_migration'
      ),
      '6',
      'Legacy acknowledged alert ledger count'
    );
    assertEqual(
      await queryScalar(
        commands,
        legacyAlertUrl,
        `
          select concat_ws('|',
            (select count(*) from schema_migration
              where name = '007_operations_security.sql'),
            (select count(*) from information_schema.columns
              where table_schema = 'public' and table_name = 'alert'
                and column_name = 'version'),
            (select count(*) from information_schema.tables
              where table_schema = 'public'
                and table_name = 'alert_acknowledgement'),
            (select status from alert
              where id = 'alert:legacy:acknowledged')
          )
        `
      ),
      '0|0|0|acknowledged',
      'Legacy acknowledged alert transactional migration failure'
    );
  } catch (error: unknown) {
    verificationFailure = { error };
  }

  const dropResults = await Promise.allSettled([
    dropTestDatabase(commands, port, legacyAuditDatabase),
    dropTestDatabase(commands, port, legacyAlertDatabase)
  ]);
  const dropFailures = dropResults.filter(
    (result) => result.status === 'rejected'
  );
  if (verificationFailure) {
    for (const failure of dropFailures) {
      process.stderr.write(
        `Pre-007 database cleanup failed: ${String(failure.reason)}\n`
      );
    }
    throw verificationFailure.error;
  }
  if (dropFailures.length > 0) {
    throw new Error('Pre-007 upgrade database cleanup failed.');
  }
}

async function verifyPartnerHandoffRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  type PreparedHandoff = Extract<PartnerHandoff, { status: 'prepared' }>;
  type RedirectedHandoff = Extract<PartnerHandoff, { status: 'redirected' }>;
  type CallbackTerminalHandoff = Extract<
    PartnerHandoff,
    { status: 'completed' | 'declined' | 'cancelled' }
  >;

  const prepared = partnerHandoffSchema.parse({
    handoffId: 'handoff:synthetic:durable:1',
    tenantId: 'tenant:synthetic:1',
    partnerId: 'partner:synthetic:1',
    offeringId: 'offering:synthetic:1',
    opaqueSessionId: 'session:synthetic:1',
    partnerOrigin: 'https://partner.example',
    stateTokenHash: 'a'.repeat(64),
    callbackKeyId: 'key:synthetic:callback:1',
    issuedAt: '2026-07-15T10:00:00.000Z',
    expiresAt: '2026-07-15T10:15:00.000Z',
    status: 'prepared',
    mode: 'local_synthetic',
    productionEnabled: false
  }) as PreparedHandoff;
  const redirected = partnerHandoffSchema.parse({
    ...prepared,
    status: 'redirected',
    redirectedAt: '2026-07-15T10:01:00.000Z'
  }) as RedirectedHandoff;

  const makePrepared = (handoffId: string): PreparedHandoff =>
    partnerHandoffSchema.parse({
      ...prepared,
      handoffId,
      opaqueSessionId: `session:${handoffId}`
    }) as PreparedHandoff;
  const makeRedirected = (artifact: PreparedHandoff): RedirectedHandoff =>
    partnerHandoffSchema.parse({
      ...artifact,
      status: 'redirected',
      redirectedAt: '2026-07-15T10:01:00.000Z'
    }) as RedirectedHandoff;
  const makeCompleted = (
    artifact: RedirectedHandoff,
    callbackNonce: string,
    payloadHash = 'b'.repeat(64)
  ): CallbackTerminalHandoff =>
    partnerHandoffSchema.parse({
      ...artifact,
      status: 'completed',
      callbackNonce,
      callbackIssuedAt: '2026-07-15T10:02:00.000Z',
      callbackExpiresAt: '2026-07-15T10:10:00.000Z',
      payloadHash,
      signerKeyId: artifact.callbackKeyId,
      opaquePartnerReference: `partner-reference:${artifact.handoffId}`
    }) as CallbackTerminalHandoff;
  const assertTerminalSnapshot = (
    snapshot: Awaited<
      ReturnType<
        ReturnType<typeof connectPartnerHandoffRepository>['repository']['load']
      >
    >,
    artifact: CallbackTerminalHandoff,
    description: string
  ): void => {
    assertEqual(snapshot?.artifact, artifact, `${description} artifact`);
    if (!snapshot?.consumedNonce) {
      throw new Error(`${description} nonce was not stored.`);
    }
    assertEqual(
      {
        partnerId: snapshot.consumedNonce.partnerId,
        signerKeyId: snapshot.consumedNonce.signerKeyId,
        callbackNonce: snapshot.consumedNonce.callbackNonce,
        handoffId: snapshot.consumedNonce.handoffId,
        payloadHash: snapshot.consumedNonce.payloadHash
      },
      {
        partnerId: artifact.partnerId,
        signerKeyId: artifact.signerKeyId,
        callbackNonce: artifact.callbackNonce,
        handoffId: artifact.handoffId,
        payloadHash: artifact.payloadHash
      },
      `${description} nonce identity`
    );
    if (
      new Date(snapshot.consumedNonce.consumedAt).toISOString() !==
      snapshot.consumedNonce.consumedAt
    ) {
      throw new Error(`${description} nonce timestamp was not canonical.`);
    }
  };

  const connection = connectPartnerHandoffRepository(databaseUrl);
  try {
    assertEqual(
      await connection.repository.commit({
        expected: null,
        artifact: prepared
      }),
      'stored',
      'Prepared handoff commit'
    );
    assertEqual(
      await connection.repository.load(prepared.handoffId),
      { artifact: prepared, consumedNonce: null },
      'Prepared handoff load'
    );
    assertEqual(
      await connection.repository.commit({
        expected: null,
        artifact: prepared
      }),
      'unchanged',
      'Prepared handoff replay'
    );
    assertEqual(
      await connection.repository.load(prepared.handoffId),
      { artifact: prepared, consumedNonce: null },
      'Prepared handoff replay preservation'
    );
    assertEqual(
      await connection.repository.commit({
        expected: prepared,
        artifact: redirected
      }),
      'stored',
      'Redirected handoff commit'
    );
  } finally {
    await connection.close();
  }

  const primary = connectPartnerHandoffRepository(databaseUrl);
  const secondary = connectPartnerHandoffRepository(databaseUrl);
  try {
    assertEqual(
      await primary.repository.load(redirected.handoffId),
      { artifact: redirected, consumedNonce: null },
      'Restarted redirected handoff load'
    );

    const roundTripPrepared = makePrepared('handoff:roundtrip:prepared');
    const roundTripRedirectedBase = makePrepared(
      'handoff:roundtrip:redirected'
    );
    const roundTripRedirected = makeRedirected(roundTripRedirectedBase);
    const roundTripCompletedBase = makePrepared('handoff:roundtrip:completed');
    const roundTripCompletedRedirected = makeRedirected(roundTripCompletedBase);
    const roundTripCompleted = makeCompleted(
      roundTripCompletedRedirected,
      'nonce:roundtrip:completed'
    );
    const roundTripDeclinedBase = makePrepared('handoff:roundtrip:declined');
    const roundTripDeclinedRedirected = makeRedirected(roundTripDeclinedBase);
    const roundTripDeclined = partnerHandoffSchema.parse({
      ...roundTripDeclinedRedirected,
      status: 'declined',
      callbackNonce: 'nonce:roundtrip:declined',
      callbackIssuedAt: '2026-07-15T10:02:00.000Z',
      callbackExpiresAt: '2026-07-15T10:10:00.000Z',
      payloadHash: 'c'.repeat(64),
      signerKeyId: roundTripDeclinedRedirected.callbackKeyId
    }) as CallbackTerminalHandoff;
    const roundTripCancelledBase = makePrepared('handoff:roundtrip:cancelled');
    const roundTripCancelledRedirected = makeRedirected(roundTripCancelledBase);
    const roundTripCancelled = partnerHandoffSchema.parse({
      ...roundTripCancelledRedirected,
      status: 'cancelled',
      callbackNonce: 'nonce:roundtrip:cancelled',
      callbackIssuedAt: '2026-07-15T10:02:00.000Z',
      callbackExpiresAt: '2026-07-15T10:10:00.000Z',
      payloadHash: 'd'.repeat(64),
      signerKeyId: roundTripCancelledRedirected.callbackKeyId
    }) as CallbackTerminalHandoff;
    const roundTripUnavailableBase = makePrepared(
      'handoff:roundtrip:unavailable'
    );
    const roundTripUnavailable = partnerHandoffSchema.parse({
      ...roundTripUnavailableBase,
      status: 'unavailable',
      unavailableAt: '2026-07-15T10:03:00.000Z'
    });
    const roundTripExpiredBase = makePrepared('handoff:roundtrip:expired');
    const roundTripExpired = partnerHandoffSchema.parse({
      ...roundTripExpiredBase,
      status: 'expired',
      expiredAt: '2026-07-15T10:15:00.000Z'
    });

    const transitions: ReadonlyArray<
      ReadonlyArray<{
        expected: PartnerHandoff | null;
        artifact: PartnerHandoff;
      }>
    > = [
      [{ expected: null, artifact: roundTripPrepared }],
      [
        { expected: null, artifact: roundTripRedirectedBase },
        {
          expected: roundTripRedirectedBase,
          artifact: roundTripRedirected
        }
      ],
      [
        { expected: null, artifact: roundTripCompletedBase },
        {
          expected: roundTripCompletedBase,
          artifact: roundTripCompletedRedirected
        },
        {
          expected: roundTripCompletedRedirected,
          artifact: roundTripCompleted
        }
      ],
      [
        { expected: null, artifact: roundTripDeclinedBase },
        {
          expected: roundTripDeclinedBase,
          artifact: roundTripDeclinedRedirected
        },
        {
          expected: roundTripDeclinedRedirected,
          artifact: roundTripDeclined
        }
      ],
      [
        { expected: null, artifact: roundTripCancelledBase },
        {
          expected: roundTripCancelledBase,
          artifact: roundTripCancelledRedirected
        },
        {
          expected: roundTripCancelledRedirected,
          artifact: roundTripCancelled
        }
      ],
      [
        { expected: null, artifact: roundTripUnavailableBase },
        {
          expected: roundTripUnavailableBase,
          artifact: roundTripUnavailable
        }
      ],
      [
        { expected: null, artifact: roundTripExpiredBase },
        { expected: roundTripExpiredBase, artifact: roundTripExpired }
      ]
    ];

    for (const statusTransitions of transitions) {
      for (const transition of statusTransitions) {
        assertEqual(
          await primary.repository.commit(transition),
          'stored',
          `${transition.artifact.status} round-trip commit`
        );
      }
      const artifact = statusTransitions.at(-1)?.artifact;
      if (!artifact) {
        throw new Error('Partner handoff round-trip was empty.');
      }
      const snapshot = await primary.repository.load(artifact.handoffId);
      assertEqual(
        snapshot?.artifact,
        artifact,
        `${artifact.status} round-trip artifact`
      );
      if (['completed', 'declined', 'cancelled'].includes(artifact.status)) {
        assertTerminalSnapshot(
          snapshot,
          artifact as CallbackTerminalHandoff,
          `${artifact.status} round-trip`
        );
      } else {
        assertEqual(
          snapshot?.consumedNonce,
          null,
          `${artifact.status} round-trip nonce`
        );
      }
    }

    const identicalConcurrent = makePrepared('handoff:concurrent:identical');
    const identicalResults = await Promise.all([
      primary.repository.commit({
        expected: null,
        artifact: identicalConcurrent
      }),
      secondary.repository.commit({
        expected: null,
        artifact: identicalConcurrent
      })
    ]);
    assertEqual(
      [...identicalResults].sort(),
      ['stored', 'unchanged'],
      'Identical concurrent preparation'
    );
    assertEqual(
      await primary.repository.load(identicalConcurrent.handoffId),
      { artifact: identicalConcurrent, consumedNonce: null },
      'Identical concurrent preparation preservation'
    );

    const differentConcurrent = makePrepared('handoff:concurrent:different');
    const competingConcurrent = partnerHandoffSchema.parse({
      ...differentConcurrent,
      opaqueSessionId: 'session:concurrent:competing'
    });
    const differentResults = await Promise.all([
      primary.repository.commit({
        expected: null,
        artifact: differentConcurrent
      }),
      secondary.repository.commit({
        expected: null,
        artifact: competingConcurrent
      })
    ]);
    assertEqual(
      [...differentResults].sort(),
      ['conflict', 'stored'],
      'Different concurrent preparation'
    );
    const concurrentWinner =
      differentResults[0] === 'stored'
        ? differentConcurrent
        : competingConcurrent;
    assertEqual(
      await primary.repository.load(differentConcurrent.handoffId),
      { artifact: concurrentWinner, consumedNonce: null },
      'Different concurrent preparation preservation'
    );

    const atomicPrepared = makePrepared('handoff:callback:atomic');
    const atomicRedirected = makeRedirected(atomicPrepared);
    const atomicCompleted = makeCompleted(
      atomicRedirected,
      'nonce:synthetic:1'
    );
    assertEqual(
      await primary.repository.commit({
        expected: null,
        artifact: atomicPrepared
      }),
      'stored',
      'Atomic callback preparation'
    );
    assertEqual(
      await primary.repository.commit({
        expected: atomicPrepared,
        artifact: atomicRedirected
      }),
      'stored',
      'Atomic callback redirect'
    );
    assertEqual(
      await primary.repository.commit({
        expected: atomicRedirected,
        artifact: atomicCompleted
      }),
      'stored',
      'Atomic callback terminal commit'
    );
    assertTerminalSnapshot(
      await primary.repository.load(atomicCompleted.handoffId),
      atomicCompleted,
      'Atomic callback terminal load'
    );
    assertEqual(
      await primary.repository.commit({
        expected: atomicRedirected,
        artifact: atomicCompleted
      }),
      'callback_replay',
      'Exact callback replay'
    );
    assertTerminalSnapshot(
      await primary.repository.load(atomicCompleted.handoffId),
      atomicCompleted,
      'Exact callback replay preservation'
    );

    const invariantFailures: string[] = [];
    const checkInvariant = async (
      description: string,
      check: () => Promise<void> | void
    ): Promise<void> => {
      try {
        await check();
      } catch (error) {
        invariantFailures.push(`${description}: ${String(error)}`);
      }
    };

    const absentTerminal = makeCompleted(
      makeRedirected(makePrepared('handoff:callback:absent-terminal')),
      'nonce:callback:absent-terminal'
    );
    await checkInvariant('absent callback terminal result', async () => {
      assertEqual(
        await primary.repository.commit({
          expected: null,
          artifact: absentTerminal
        }),
        'conflict',
        'Absent callback terminal commit'
      );
    });
    await checkInvariant('absent callback terminal persistence', async () => {
      assertEqual(
        await primary.repository.load(absentTerminal.handoffId),
        null,
        'Absent callback terminal preservation'
      );
    });
    await checkInvariant('absent callback terminal nonce', async () => {
      assertEqual(
        await run(
          commands.psql,
          [
            '--dbname',
            databaseUrl,
            '--tuples-only',
            '--no-align',
            '--command',
            `select count(*) from partner_callback_nonce where partner_id = '${absentTerminal.partnerId}' and signer_key_id = '${absentTerminal.signerKeyId}' and callback_nonce = '${absentTerminal.callbackNonce}'`
          ],
          { capture: true }
        ),
        '0',
        'Absent callback terminal nonce preservation'
      );
    });

    const terminalRegressionPrepared = makePrepared(
      'handoff:callback:terminal-regression'
    );
    const terminalRegressionRedirected = makeRedirected(
      terminalRegressionPrepared
    );
    const terminalRegressionCompleted = makeCompleted(
      terminalRegressionRedirected,
      'nonce:callback:terminal-regression'
    );
    await primary.repository.commit({
      expected: null,
      artifact: terminalRegressionPrepared
    });
    await primary.repository.commit({
      expected: terminalRegressionPrepared,
      artifact: terminalRegressionRedirected
    });
    await primary.repository.commit({
      expected: terminalRegressionRedirected,
      artifact: terminalRegressionCompleted
    });
    const terminalSnapshot = await primary.repository.load(
      terminalRegressionCompleted.handoffId
    );
    assertTerminalSnapshot(
      terminalSnapshot,
      terminalRegressionCompleted,
      'Terminal regression setup'
    );
    await checkInvariant('terminal handoff regression result', async () => {
      assertEqual(
        await primary.repository.commit({
          expected: terminalRegressionCompleted,
          artifact: terminalRegressionRedirected
        }),
        'conflict',
        'Terminal handoff regression'
      );
    });
    await checkInvariant(
      'terminal handoff regression persistence',
      async () => {
        assertEqual(
          await primary.repository.load(terminalRegressionCompleted.handoffId),
          terminalSnapshot,
          'Terminal handoff regression preservation'
        );
      }
    );
    if (invariantFailures.length > 0) {
      throw new Error(
        `Partner handoff nonce invariant checks failed:\n${invariantFailures.join('\n')}`
      );
    }

    const concurrentCallbackPrepared = makePrepared(
      'handoff:callback:concurrent'
    );
    const concurrentCallbackRedirected = makeRedirected(
      concurrentCallbackPrepared
    );
    const concurrentCallbackCompleted = makeCompleted(
      concurrentCallbackRedirected,
      'nonce:callback:concurrent'
    );
    await primary.repository.commit({
      expected: null,
      artifact: concurrentCallbackPrepared
    });
    await primary.repository.commit({
      expected: concurrentCallbackPrepared,
      artifact: concurrentCallbackRedirected
    });
    const concurrentCallbackResults = await Promise.all([
      primary.repository.commit({
        expected: concurrentCallbackRedirected,
        artifact: concurrentCallbackCompleted
      }),
      secondary.repository.commit({
        expected: concurrentCallbackRedirected,
        artifact: concurrentCallbackCompleted
      })
    ]);
    assertEqual(
      [...concurrentCallbackResults].sort(),
      ['callback_replay', 'stored'],
      'Concurrent callback nonce consumption'
    );
    assertTerminalSnapshot(
      await primary.repository.load(concurrentCallbackCompleted.handoffId),
      concurrentCallbackCompleted,
      'Concurrent callback nonce preservation'
    );

    const replayOtherPrepared = makePrepared('handoff:callback:other');
    const replayOtherRedirected = makeRedirected(replayOtherPrepared);
    const replayOtherCompleted = makeCompleted(
      replayOtherRedirected,
      concurrentCallbackCompleted.callbackNonce,
      'e'.repeat(64)
    );
    await primary.repository.commit({
      expected: null,
      artifact: replayOtherPrepared
    });
    await primary.repository.commit({
      expected: replayOtherPrepared,
      artifact: replayOtherRedirected
    });
    assertEqual(
      await primary.repository.commit({
        expected: replayOtherRedirected,
        artifact: replayOtherCompleted
      }),
      'callback_replay',
      'Cross-handoff callback replay'
    );
    assertEqual(
      await primary.repository.load(replayOtherRedirected.handoffId),
      { artifact: replayOtherRedirected, consumedNonce: null },
      'Cross-handoff callback replay preservation'
    );

    const rollbackPrepared = makePrepared('handoff:callback:rollback');
    const rollbackRedirected = makeRedirected(rollbackPrepared);
    const rollbackPayloadHash = 'f'.repeat(64);
    const rollbackCompleted = makeCompleted(
      rollbackRedirected,
      'nonce:callback:rollback',
      rollbackPayloadHash
    );
    await primary.repository.commit({
      expected: null,
      artifact: rollbackPrepared
    });
    await primary.repository.commit({
      expected: rollbackPrepared,
      artifact: rollbackRedirected
    });
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `alter table partner_handoff add constraint partner_handoff_test_reject_payload check (payload_sha256 is distinct from '${rollbackPayloadHash}')`
    ]);
    let rollbackRejected = false;
    try {
      await primary.repository.commit({
        expected: rollbackRedirected,
        artifact: rollbackCompleted
      });
    } catch {
      rollbackRejected = true;
    } finally {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--command',
        'alter table partner_handoff drop constraint partner_handoff_test_reject_payload'
      ]);
    }
    if (!rollbackRejected) {
      throw new Error('Terminal callback constraint failure was accepted.');
    }
    assertEqual(
      await primary.repository.load(rollbackRedirected.handoffId),
      { artifact: rollbackRedirected, consumedNonce: null },
      'Terminal callback rollback handoff preservation'
    );
    assertEqual(
      await run(
        commands.psql,
        [
          '--dbname',
          databaseUrl,
          '--tuples-only',
          '--no-align',
          '--command',
          `select count(*) from partner_callback_nonce where partner_id = '${rollbackCompleted.partnerId}' and signer_key_id = '${rollbackCompleted.signerKeyId}' and callback_nonce = '${rollbackCompleted.callbackNonce}'`
        ],
        { capture: true }
      ),
      '0',
      'Terminal callback rollback nonce preservation'
    );

    const malformedPrepared = makePrepared('handoff:callback:malformed');
    const malformedRedirected = makeRedirected(malformedPrepared);
    const malformedCompleted = makeCompleted(
      malformedRedirected,
      'nonce:callback:malformed'
    );
    await primary.repository.commit({
      expected: null,
      artifact: malformedPrepared
    });
    await primary.repository.commit({
      expected: malformedPrepared,
      artifact: malformedRedirected
    });
    await primary.repository.commit({
      expected: malformedRedirected,
      artifact: malformedCompleted
    });
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--command',
      `delete from partner_callback_nonce where handoff_id = '${malformedCompleted.handoffId}'`
    ]);
    let malformedRejected = false;
    try {
      await primary.repository.load(malformedCompleted.handoffId);
    } catch (error) {
      malformedRejected =
        error instanceof Error &&
        error.message.includes('Partner handoff nonce state is malformed.');
    }
    if (!malformedRejected) {
      throw new Error('Malformed partner handoff nonce state was accepted.');
    }

    const expectDatabaseRejection = async (
      handoffId: string,
      command: string,
      description: string
    ): Promise<void> => {
      let rejected = false;
      try {
        await run(commands.psql, [
          '--dbname',
          databaseUrl,
          '--command',
          command
        ]);
      } catch {
        rejected = true;
      }
      if (!rejected) {
        throw new Error(`${description} was accepted by PostgreSQL.`);
      }
      assertEqual(
        await primary.repository.load(handoffId),
        null,
        `${description} persistence`
      );
    };
    const insertColumns = `
      handoff_id, tenant_id, partner_id, offering_id, opaque_session_id,
      partner_origin, state_token_sha256, callback_key_id, issued_at,
      expires_at, status, mode, production_enabled
    `;
    await expectDatabaseRejection(
      'handoff:invalid:shape',
      `insert into partner_handoff (${insertColumns}) values (
        'handoff:invalid:shape', 'tenant:synthetic:1',
        'partner:synthetic:1', 'offering:synthetic:1',
        'session:invalid:shape', 'https://partner.example', '${'1'.repeat(64)}',
        'key:synthetic:callback:1', '2026-07-15T10:00:00.000Z',
        '2026-07-15T10:15:00.000Z', 'redirected', 'local_synthetic', false
      )`,
      'Invalid handoff state shape'
    );
    await expectDatabaseRejection(
      'handoff:invalid:window',
      `insert into partner_handoff (${insertColumns}) values (
        'handoff:invalid:window', 'tenant:synthetic:1',
        'partner:synthetic:1', 'offering:synthetic:1',
        'session:invalid:window', 'https://partner.example', '${'2'.repeat(64)}',
        'key:synthetic:callback:1', '2026-07-15T10:00:00.000Z',
        '2026-07-15T10:16:00.000Z', 'prepared', 'local_synthetic', false
      )`,
      'Overlong handoff window'
    );
    await expectDatabaseRejection(
      'handoff:invalid:production',
      `insert into partner_handoff (${insertColumns}) values (
        'handoff:invalid:production', 'tenant:synthetic:1',
        'partner:synthetic:1', 'offering:synthetic:1',
        'session:invalid:production', 'https://partner.example', '${'3'.repeat(64)}',
        'key:synthetic:callback:1', '2026-07-15T10:00:00.000Z',
        '2026-07-15T10:15:00.000Z', 'prepared', 'local_synthetic', true
      )`,
      'Production-enabled handoff'
    );
  } finally {
    await secondary.close();
    await primary.close();
  }
}

async function verifyIssuerWorkspaceRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const approvedTemplate = {
    templateId: 'template:synthetic-asset',
    templateVersion: '1.2.0',
    contentHash: 'a'.repeat(64),
    approvalReferenceIds: ['approval:gate-b-template'],
    approvedAt: '2026-07-15T00:00:00.000Z',
    use: 'local_synthetic_simulation'
  } as const;
  const template = {
    templateId: approvedTemplate.templateId,
    templateVersion: approvedTemplate.templateVersion,
    contentHash: approvedTemplate.contentHash
  } as const;
  const issuerCommands = [
    { kind: 'approve_template', template: approvedTemplate },
    {
      kind: 'open_workspace',
      workspaceId: 'workspace:synthetic-issuer',
      tenantId: 'tenant:synthetic-issuer',
      template
    },
    {
      kind: 'build_unsigned_bundle',
      bundleId: 'bundle:synthetic-issuer:1',
      tenantId: 'tenant:synthetic-issuer',
      workspaceId: 'workspace:synthetic-issuer',
      parametersHash: 'b'.repeat(64),
      artifactHash: 'c'.repeat(64)
    },
    {
      kind: 'simulate_bundle',
      simulationId: 'simulation:synthetic-issuer:1',
      tenantId: 'tenant:synthetic-issuer',
      workspaceId: 'workspace:synthetic-issuer',
      bundleId: 'bundle:synthetic-issuer:1'
    }
  ] as const;
  const expectedArtifacts = [
    approvedTemplate,
    {
      workspaceId: 'workspace:synthetic-issuer',
      tenantId: 'tenant:synthetic-issuer',
      template,
      state: 'draft'
    },
    {
      bundleId: 'bundle:synthetic-issuer:1',
      tenantId: 'tenant:synthetic-issuer',
      workspaceId: 'workspace:synthetic-issuer',
      template,
      parametersHash: 'b'.repeat(64),
      artifactHash: 'c'.repeat(64),
      targetEnvironment: 'local_synthetic',
      signed: false,
      deploymentEnabled: false
    },
    {
      simulationId: 'simulation:synthetic-issuer:1',
      tenantId: 'tenant:synthetic-issuer',
      workspaceId: 'workspace:synthetic-issuer',
      bundleId: 'bundle:synthetic-issuer:1',
      status: 'passed',
      failureFamilies: [],
      deterministic: true,
      deploymentEnabled: false
    }
  ] as const;
  const readState = async () => {
    const row = await queryScalar(
      commands,
      databaseUrl,
      `
        select json_build_object('revision', revision::text, 'state', state)::text
        from issuer_workspace_state
        where aggregate_id = 'gate-b-issuance'
      `
    );
    if (!row) {
      throw new Error('Issuer workspace aggregate row was not retained.');
    }
    return JSON.parse(row) as {
      revision: string;
      state: Record<string, unknown>;
    };
  };
  const executeSuccess = async (
    connection: ReturnType<typeof connectIssuerWorkspaceRepository>,
    command: unknown,
    expectedArtifact: unknown,
    description: string
  ) => {
    assertEqual(
      await connection.repository.execute(command),
      { ok: true, artifact: expectedArtifact },
      description
    );
  };
  const executeFailure = async (
    connection: ReturnType<typeof connectIssuerWorkspaceRepository>,
    command: unknown,
    family: string,
    description: string
  ) => {
    assertEqual(
      await connection.repository.execute(command),
      { ok: false, error: { family } },
      description
    );
  };

  const initial = connectIssuerWorkspaceRepository(databaseUrl);
  try {
    for (const [index, command] of issuerCommands.entries()) {
      await executeSuccess(
        initial,
        command,
        expectedArtifacts[index],
        `Initial issuer transition ${String(index + 1)}`
      );
    }
  } finally {
    await initial.close();
  }

  const restarted = connectIssuerWorkspaceRepository(databaseUrl);
  try {
    for (const [index, command] of issuerCommands.entries()) {
      await executeSuccess(
        restarted,
        command,
        expectedArtifacts[index],
        `Restarted issuer replay ${String(index + 1)}`
      );
    }
    assertEqual((await readState()).revision, '4', 'Issuer replay revision');

    await executeFailure(
      restarted,
      {
        kind: 'approve_template',
        template: { ...approvedTemplate, contentHash: 'd'.repeat(64) }
      },
      'template_version_conflict',
      'Issuer template conflict'
    );
    await executeFailure(
      restarted,
      {
        kind: 'approve_template',
        template: { ...approvedTemplate, templateVersion: '1.1.9' }
      },
      'template_version_rollback',
      'Issuer template rollback'
    );
    await executeFailure(
      restarted,
      {
        ...issuerCommands[1],
        tenantId: 'tenant:other-issuer'
      },
      'workspace_identity_conflict',
      'Issuer workspace identity conflict'
    );
    await executeFailure(
      restarted,
      {
        ...issuerCommands[2],
        tenantId: 'tenant:other-issuer'
      },
      'tenant_access_denied',
      'Issuer tenant isolation'
    );
    await executeFailure(
      restarted,
      {
        ...issuerCommands[3],
        bundleId: 'bundle:synthetic-issuer:other'
      },
      'simulation_identity_conflict',
      'Issuer simulation identity conflict'
    );
    assertEqual((await readState()).revision, '4', 'Rejected issuer revision');

    const concurrentA = connectIssuerWorkspaceRepository(databaseUrl);
    const concurrentB = connectIssuerWorkspaceRepository(databaseUrl);
    const concurrentTemplates = [
      {
        ...approvedTemplate,
        templateId: 'template:synthetic-concurrent-a',
        templateVersion: '1.3.0',
        contentHash: 'd'.repeat(64)
      },
      {
        ...approvedTemplate,
        templateId: 'template:synthetic-concurrent-b',
        templateVersion: '1.4.0',
        contentHash: 'e'.repeat(64)
      }
    ] as const;
    try {
      await Promise.all([
        executeSuccess(
          concurrentA,
          { kind: 'approve_template', template: concurrentTemplates[0] },
          concurrentTemplates[0],
          'First concurrent issuer transition'
        ),
        executeSuccess(
          concurrentB,
          { kind: 'approve_template', template: concurrentTemplates[1] },
          concurrentTemplates[1],
          'Second concurrent issuer transition'
        )
      ]);
    } finally {
      await concurrentB.close();
      await concurrentA.close();
    }

    const retained = await readState();
    assertEqual(retained.revision, '6', 'Concurrent issuer revision');
    const retainedTemplates = retained.state.templates;
    if (
      typeof retainedTemplates !== 'object' ||
      retainedTemplates === null ||
      !(concurrentTemplates[0].templateId + '@1.3.0' in retainedTemplates) ||
      !(concurrentTemplates[1].templateId + '@1.4.0' in retainedTemplates)
    ) {
      throw new Error('Concurrent issuer templates were not both retained.');
    }

    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
          update issuer_workspace_state set
            state = state || '{"privateKey":"prohibited"}'::jsonb
          where aggregate_id = 'gate-b-issuance'
        `
    ]);
    let malformedMessage: string | null = null;
    try {
      await restarted.repository.execute(issuerCommands[0]);
    } catch (error) {
      malformedMessage = error instanceof Error ? error.message : null;
    }
    assertEqual(
      malformedMessage,
      'Invalid durable issuance state.',
      'Malformed issuer state rejection'
    );
    const serializedRetainedState = JSON.stringify(retained.state).replaceAll(
      "'",
      "''"
    );
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      `
          update issuer_workspace_state set
            state = '${serializedRetainedState}'::jsonb,
            revision = ${retained.revision}
          where aggregate_id = 'gate-b-issuance'
        `
    ]);

    const serializedState = JSON.stringify((await readState()).state);
    for (const required of ['"signed":false', '"deploymentEnabled":false']) {
      if (!serializedState.includes(required)) {
        throw new Error(`Issuer state omitted ${required}.`);
      }
    }
    for (const prohibited of [
      'privateKey',
      'signature',
      'identityEvidence',
      'eligibility',
      '"productionEnabled":true'
    ]) {
      if (serializedState.includes(prohibited)) {
        throw new Error(
          `Issuer state retained prohibited field ${prohibited}.`
        );
      }
    }
  } finally {
    await restarted.close();
  }
}

async function verifyAssetDirectoryRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const sql = postgres(databaseUrl, { max: 1 });
  const repository = new PostgresAssetDirectoryRepository(sql, 'testnet');
  const base = {
    environment: 'testnet' as const,
    chainId: 46630 as const,
    registryId: 'registry:synthetic:1',
    contractAddress: `0x${'3'.repeat(40)}`,
    codeHash: `0x${'4'.repeat(64)}`,
    decimals: 18,
    state: 'verified' as const,
    reason: 'exact_provider_agreement' as const,
    sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'] as const,
    referenceBlock: '100',
    referenceHash: `0x${'2'.repeat(64)}`,
    observedAt: '2026-07-20T08:00:00.000Z',
    expiresAt: '2026-07-20T08:05:00.000Z',
    economicallyEligible: false as const,
    schemaVersion: '1.0.0' as const
  };
  const observations = [
    {
      ...base,
      observationId: `directory-observation:${'a'.repeat(64)}`,
      registryEntryId: 'registry-entry:asset-a',
      assetId: 'asset:a',
      name: 'Asset A',
      symbol: 'ASA'
    },
    {
      ...base,
      observationId: `directory-observation:${'b'.repeat(64)}`,
      registryEntryId: 'registry-entry:asset-b',
      assetId: 'asset:b',
      name: 'Asset B',
      symbol: 'ASB'
    }
  ] as const;
  const analytics = {
    status: 'available' as const,
    analyticsId: 'analytics:asset-a:price:100',
    assetId: 'asset:a',
    kind: 'price' as const,
    methodologyId: 'methodology:spot-price:1',
    amount: '12345',
    decimals: 2,
    quoteAsset: `0x${'5'.repeat(40)}`,
    environment: 'testnet' as const,
    chainId: 46630 as const,
    sourceIds: base.sourceIds,
    referenceBlock: base.referenceBlock,
    referenceHash: base.referenceHash,
    observedAt: base.observedAt,
    expiresAt: base.expiresAt,
    schemaVersion: '1.0.0' as const
  };
  const rowCount = () =>
    queryScalar(
      commands,
      databaseUrl,
      `select concat_ws('|',
        (select count(*) from asset_directory_observation),
        (select count(*) from asset_directory_analytics_observation))`
    );

  try {
    const workerEntry = {
      status: 'candidate' as const,
      registryEntryId: 'registry-entry:worker-asset',
      assetId: 'asset:worker',
      contractAddress: `0x${'6'.repeat(40)}`,
      codeHash: `0x${'7'.repeat(64)}`,
      name: 'Worker Asset',
      symbol: 'WRK',
      decimals: 18,
      proxyAmbiguous: false as const
    };
    const workerSnapshot = (providerId: string) => ({
      status: 'available' as const,
      providerId,
      environment: base.environment,
      chainId: base.chainId,
      registryId: base.registryId,
      registryContract: base.contractAddress,
      referenceBlock: base.referenceBlock,
      referenceHash: base.referenceHash,
      observedAt: base.observedAt,
      expiresAt: base.expiresAt,
      finality: 'final' as const,
      entries: [workerEntry],
      analytics: []
    });
    assertEqual(
      await runDirectoryObservation({
        environment: 'testnet',
        providers: [
          {
            providerId: 'provider:synthetic:a',
            observeDirectory: () =>
              Promise.resolve(workerSnapshot('provider:synthetic:a'))
          },
          {
            providerId: 'provider:synthetic:b',
            observeDirectory: () =>
              Promise.resolve(workerSnapshot('provider:synthetic:b'))
          }
        ],
        expectedRegistry: {
          registryId: base.registryId,
          registryContract: base.contractAddress
        },
        canonicalBlocks: {
          resolveCanonicalHash: () => Promise.resolve(base.referenceHash)
        },
        repository,
        timeoutMs: 100,
        now: () => '2026-07-20T08:01:00.000Z'
      }),
      {
        state: 'processed',
        counts: {
          verified: 1,
          incomplete: 0,
          conflicting: 0,
          stale: 0,
          unavailable: 0,
          unsupported: 0
        },
        persisted: true
      },
      'Asset directory repository-backed worker cycle'
    );
    assertEqual(
      await repository.recordAssetObservations(observations),
      'recorded',
      'Asset directory initial write'
    );
    assertEqual(
      await repository.recordAssetObservations(observations),
      'unchanged',
      'Asset directory exact replay'
    );
    let conflictCode: string | null = null;
    try {
      await repository.recordAssetObservations([
        { ...observations[0], symbol: 'OTHER' }
      ]);
    } catch (error) {
      conflictCode =
        error instanceof AssetDirectoryRepositoryError ? error.code : null;
    }
    assertEqual(
      conflictCode,
      'stored_record_conflict',
      'Asset directory conflicting replay'
    );
    assertEqual(
      await repository.recordAnalyticsObservations([analytics]),
      'recorded',
      'Asset directory analytics write'
    );
    assertEqual(
      await repository.recordAnalyticsObservations([analytics]),
      'unchanged',
      'Asset directory analytics replay'
    );
    let atomicFailureCode: string | null = null;
    try {
      await repository.recordDirectoryCycle(
        [
          {
            ...observations[0],
            observationId: `directory-observation:${'c'.repeat(64)}`,
            registryEntryId: 'registry-entry:asset-c',
            assetId: 'asset:c',
            name: 'Asset C',
            symbol: 'ASC'
          }
        ],
        [{ ...analytics, analyticsId: 'analytics:asset-a:price:conflict' }]
      );
    } catch (error) {
      atomicFailureCode =
        error instanceof AssetDirectoryRepositoryError ? error.code : null;
    }
    assertEqual(
      atomicFailureCode,
      'persistence_unavailable',
      'Asset directory atomic cycle failure'
    );
    assertEqual(
      await rowCount(),
      '3|1',
      'Asset directory atomic cycle rollback'
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into asset_directory_analytics_observation (
        analytics_id, asset_id, environment, chain_id, kind, status,
        source_ids, methodology_id, reference_block, reference_hash,
        observed_at, expires_at, payload, schema_version
      ) values (
        'analytics:asset-b:holder-count:100', 'asset:b', 'testnet', 46630,
        'holder_count', 'unavailable',
        '["provider:synthetic:a","provider:synthetic:b"]'::jsonb,
        'methodology:public-address-count:1', '100', '${base.referenceHash}',
        '${base.observedAt}', '${base.expiresAt}',
        '{"reason":"stale","private":"prohibited"}'::jsonb, '1.0.0'
      )`,
      'Asset directory private analytics payload',
      rowCount
    );
    const invalidAnalyticsPayloads = [
      {
        id: 'unavailable-null',
        kind: 'price',
        status: 'unavailable',
        payload: '{"reason":null}'
      },
      {
        id: 'holder-numeric-count',
        kind: 'holder_count',
        status: 'available',
        payload:
          '{"count":42,"interpretation":"public_addresses_not_beneficial_or_official"}'
      },
      {
        id: 'price-string-decimals',
        kind: 'price',
        status: 'available',
        payload: `{"amount":"100","decimals":"2","quoteAsset":"0x${'5'.repeat(40)}"}`
      },
      {
        id: 'history-null-period',
        kind: 'historical_performance',
        status: 'available',
        payload: `{"startAmount":"100","endAmount":"110","decimals":2,"quoteAsset":"0x${'5'.repeat(40)}","periodStart":null,"periodEnd":"2026-07-20T08:00:00.000Z"}`
      }
    ] as const;
    for (const invalid of invalidAnalyticsPayloads) {
      await expectSqlRejection(
        commands,
        databaseUrl,
        `insert into asset_directory_analytics_observation (
          analytics_id, asset_id, environment, chain_id, kind, status,
          source_ids, methodology_id, reference_block, reference_hash,
          observed_at, expires_at, payload, schema_version
        ) values (
          'analytics:invalid:${invalid.id}', 'asset:invalid:${invalid.id}',
          'testnet', 46630, '${invalid.kind}', '${invalid.status}',
          '["provider:synthetic:a"]'::jsonb, 'methodology:invalid:${invalid.id}',
          '100', '${base.referenceHash}', '${base.observedAt}',
          '${base.expiresAt}', '${invalid.payload}'::jsonb, '1.0.0'
        )`,
        `Asset directory invalid analytics payload ${invalid.id}`,
        rowCount
      );
    }
    const page = await repository.listDirectory(
      { query: 'ASSET', limit: 1 },
      '2026-07-20T08:01:00.000Z'
    );
    assertEqual(
      {
        ids: page.items.map(({ assetId }) => assetId),
        cursor: page.nextAfterAssetId
      },
      { ids: ['asset:a'], cursor: 'asset:a' },
      'Asset directory deterministic page'
    );
    assertEqual(
      (
        await repository.listAnalytics('asset:a', '2026-07-20T08:01:00.000Z')
      ).map(({ analyticsId }) => analyticsId),
      [analytics.analyticsId],
      'Asset directory latest analytics'
    );

    await expectSqlRejection(
      commands,
      databaseUrl,
      `update asset_directory_observation set symbol = 'BAD'`,
      'Asset directory mutation',
      rowCount
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `delete from asset_directory_analytics_observation`,
      'Asset directory analytics deletion',
      rowCount
    );

    let rollbackRejected = false;
    try {
      await run(commands.psql, [
        '--dbname',
        databaseUrl,
        '--set',
        'ON_ERROR_STOP=1',
        '--file',
        join(migrationsDirectory, '015_asset_directory.down.sql')
      ]);
    } catch {
      rollbackRejected = true;
    }
    if (!rollbackRejected) {
      throw new Error('Asset directory rollback removed retained evidence.');
    }
    assertEqual(
      await rowCount(),
      '3|1',
      'Asset directory rollback preservation'
    );
  } finally {
    await sql.end();
  }
}

async function verifyEconomicProjectionMigrationRoundTrip(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=1',
    '--file',
    join(migrationsDirectory, '016_economic_event_projection.down.sql')
  ]);
  await run(commands.psql, [
    '--dbname',
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=1',
    '--command',
    "delete from schema_migration where name = '016_economic_event_projection.sql'"
  ]);
  await runMigration(databaseUrl);
  assertEqual(
    await queryScalar(
      commands,
      databaseUrl,
      `select count(*) from pg_tables
       where schemaname = 'public'
         and tablename in (
           'economic_plan_step_state',
           'economic_transaction_observation',
           'economic_log_projection',
           'economic_projection_checkpoint',
           'economic_projection_checkpoint_history'
         )`
    ),
    '5',
    'Economic projection migration up/down/up'
  );
}

async function verifyEconomicEventRepository(
  commands: Record<CommandName, string>,
  databaseUrl: string
): Promise<void> {
  const connection = connectEconomicEventRepository(databaseUrl);
  const address = (character: string) => `0x${character.repeat(40)}` as const;
  const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
  const plan = {
    planId: bytes32('1'),
    stepId: 'step:swap',
    planSessionHash: 'a'.repeat(64),
    wallet: address('2'),
    chainId: 46630,
    action: 'swap',
    calldataHash: bytes32('3'),
    prerequisiteStepId: 'step:approve:exact',
    status: 'prepared',
    ttlSeconds: 900,
    createdAt: '2026-07-21T19:00:00.000Z',
    updatedAt: '2026-07-21T19:00:00.000Z',
    expiresAt: '2026-07-21T19:15:00.000Z',
    schemaVersion: '1.0.0'
  } as const;
  const transactionBase = {
    environment: 'testnet',
    chainId: 46630,
    transactionHash: bytes32('4'),
    planId: plan.planId,
    stepId: plan.stepId,
    sender: plan.wallet,
    nonce: '7',
    action: 'swap',
    assetId: 'asset:synthetic-stock:1',
    exactInput: '1000',
    status: 'submitted',
    blockNumber: null,
    blockHash: null,
    replacementTransactionHash: null,
    replacementCompatibility: null,
    dropCancellationKind: null,
    cancellationTransactionHash: null,
    confirmations: '0',
    requiredConfirmations: '12',
    source: 'public_rpc',
    observedAt: '2026-07-21T19:01:00.000Z',
    schemaVersion: '1.0.0'
  } as const;
  const transactionObservation = {
    observationId: deriveEconomicTransactionObservationId(transactionBase),
    ...transactionBase
  };
  const pendingBase = {
    environment: 'testnet',
    chainId: 46630,
    contractAddress: address('5'),
    contractCodeHash: bytes32('6'),
    transactionHash: transactionBase.transactionHash,
    blockNumber: '100',
    blockHash: bytes32('7'),
    logIndex: 1,
    eventName: 'Swap',
    assetId: transactionBase.assetId,
    action: 'swap',
    wallet: plan.wallet,
    exactInput: transactionBase.exactInput,
    outputAmount: '2475',
    finality: 'pending',
    confirmations: '1',
    requiredConfirmations: '12',
    source: 'public_rpc',
    observedAt: '2026-07-21T19:02:00.000Z',
    finalizedAt: null,
    schemaVersion: '1.0.0'
  } as const;
  const pending = {
    projectionId: deriveEconomicLogProjectionId(pendingBase),
    ...pendingBase
  };
  const initialCheckpoint = {
    environment: 'testnet',
    chainId: 46630,
    sourceId: 'source:synthetic-rpc',
    nextBlock: '100',
    anchorBlock: '99',
    anchorHash: bytes32('9'),
    updatedAt: '2026-07-21T19:01:59.000Z',
    schemaVersion: '1.0.0'
  } as const;
  const advancedCheckpoint = {
    ...initialCheckpoint,
    nextBlock: '101',
    anchorBlock: '100',
    anchorHash: pending.blockHash,
    updatedAt: '2026-07-21T19:02:01.000Z'
  } as const;

  try {
    assertEqual(
      await connection.repository.savePlanStepState(plan),
      plan,
      'Economic plan state insert'
    );
    assertEqual(
      await connection.repository.savePlanStepState(plan),
      plan,
      'Economic plan state replay'
    );
    assertEqual(
      await connection.repository.findActivePlanStep({
        planId: plan.planId,
        stepId: plan.stepId,
        planSessionHash: 'b'.repeat(64),
        now: '2026-07-21T19:01:00.000Z'
      }),
      null,
      'Economic plan cross-session isolation'
    );
    const consumed = {
      ...plan,
      status: 'consumed' as const,
      updatedAt: '2026-07-21T19:02:00.000Z'
    };
    assertEqual(
      await connection.repository.savePlanStepState(consumed),
      consumed,
      'Economic plan state consumption'
    );
    let replayConflict = false;
    try {
      await connection.repository.savePlanStepState({
        ...plan,
        status: 'cancelled',
        updatedAt: '2026-07-21T19:03:00.000Z'
      });
    } catch {
      replayConflict = true;
    }
    assertEqual(replayConflict, true, 'Economic plan terminal replay conflict');
    assertEqual(
      await connection.repository.deleteExpiredPlanSteps(
        '2026-07-21T19:16:00.000Z'
      ),
      1,
      'Economic plan TTL deletion'
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into economic_plan_step_state (
         plan_id, step_id, plan_session_hash, wallet, chain_id, action,
         calldata_hash, prerequisite_step_id, status, ttl_seconds, created_at,
         updated_at, expires_at, schema_version
       ) values (
         '0x${'A'.repeat(64)}', 'step:swap', '${'a'.repeat(64)}',
         '${plan.wallet}', 46630, 'swap', '${plan.calldataHash}', null,
         'prepared', 900, '2026-07-21T19:00:00.000Z',
         '2026-07-21T19:00:00.000Z', '2026-07-21T19:15:00.000Z', '1.0.0'
       )`,
      'Economic canonical plan identity',
      () =>
        queryScalar(
          commands,
          databaseUrl,
          'select count(*) from economic_plan_step_state'
        )
    );
    await expectSqlRejection(
      commands,
      databaseUrl,
      `insert into economic_plan_step_state (
         plan_id, step_id, plan_session_hash, wallet, chain_id, action,
         calldata_hash, prerequisite_step_id, status, ttl_seconds, created_at,
         updated_at, expires_at, schema_version
       ) values (
         '${bytes32('a')}', 'step:swap', '${'a'.repeat(64)}',
         '${plan.wallet}', 46630, 'swap', '${plan.calldataHash}', null,
         'prepared', 900, '2026-07-21T19:00:00.000Z',
         '2026-07-21T19:00:00.000Z', '2027-07-21T19:00:00.000Z', '1.0.0'
       )`,
      'Economic frozen plan TTL',
      () =>
        queryScalar(
          commands,
          databaseUrl,
          'select count(*) from economic_plan_step_state'
        )
    );

    assertEqual(
      await connection.repository.appendTransactionObservation(
        transactionObservation
      ),
      transactionObservation,
      'Economic submitted transaction insert'
    );
    assertEqual(
      await connection.repository.appendTransactionObservation(
        transactionObservation
      ),
      transactionObservation,
      'Economic submitted transaction replay'
    );
    const finalTransactionBase = {
      ...transactionBase,
      status: 'final' as const,
      blockNumber: '100',
      blockHash: pending.blockHash,
      confirmations: '12',
      observedAt: '2026-07-21T19:03:00.000Z'
    };
    await connection.repository.appendTransactionObservation({
      observationId:
        deriveEconomicTransactionObservationId(finalTransactionBase),
      ...finalTransactionBase
    });
    assertEqual(
      (
        await connection.repository.listTransactionObservations(
          transactionBase.transactionHash
        )
      ).map(({ status }) => status),
      ['submitted', 'final'],
      'Economic transaction append-only lifecycle'
    );

    await connection.repository.initializeCheckpoint(initialCheckpoint);
    const batch = {
      expectedNextBlock: '100' as const,
      checkpoint: advancedCheckpoint,
      projections: [pending],
      schemaVersion: '1.0.0' as const
    };
    assertEqual(
      await connection.repository.commitProjectionBatch(batch),
      advancedCheckpoint,
      'Economic projection atomic batch'
    );
    assertEqual(
      await connection.repository.commitProjectionBatch(batch),
      advancedCheckpoint,
      'Economic projection replay'
    );
    assertEqual(
      (
        await connection.repository.listPendingLogProjections({
          environment: 'testnet',
          chainId: 46630,
          limit: 10
        })
      ).map(({ projectionId }) => projectionId),
      [pending.projectionId],
      'Economic pending projection lookup'
    );
    const finalBase = {
      ...pendingBase,
      finality: 'final' as const,
      confirmations: '12',
      observedAt: '2026-07-21T19:03:01.000Z',
      finalizedAt: '2026-07-21T19:03:01.000Z'
    };
    await connection.repository.appendLogProjections([
      {
        projectionId: deriveEconomicLogProjectionId(finalBase),
        ...finalBase
      }
    ]);
    assertEqual(
      await connection.repository.listPendingLogProjections({
        environment: 'testnet',
        chainId: 46630,
        limit: 10
      }),
      [],
      'Economic finalized projection leaves pending set'
    );

    const orphanBase = {
      ...pendingBase,
      finality: 'orphaned' as const,
      confirmations: '0',
      observedAt: '2026-07-21T19:04:00.000Z',
      finalizedAt: null
    };
    const orphan = {
      projectionId: deriveEconomicLogProjectionId(orphanBase),
      ...orphanBase
    };
    const rewoundCheckpoint = {
      ...initialCheckpoint,
      updatedAt: '2026-07-21T19:04:01.000Z'
    };
    assertEqual(
      await connection.repository.rewindProjection({
        expectedNextBlock: '101',
        checkpoint: rewoundCheckpoint,
        orphanedProjections: [orphan],
        schemaVersion: '1.0.0'
      }),
      rewoundCheckpoint,
      'Economic projection reorg rewind'
    );
    const reappearedBase = {
      ...pendingBase,
      observedAt: '2026-07-21T19:05:00.000Z'
    };
    const reappeared = {
      projectionId: deriveEconomicLogProjectionId(reappearedBase),
      ...reappearedBase
    };
    const reappearedCheckpoint = {
      ...advancedCheckpoint,
      updatedAt: '2026-07-21T19:05:01.000Z'
    };
    await connection.repository.commitProjectionBatch({
      expectedNextBlock: '100',
      checkpoint: reappearedCheckpoint,
      projections: [reappeared],
      schemaVersion: '1.0.0'
    });
    assertEqual(
      (
        await connection.repository.listCheckpointHistory({
          environment: 'testnet',
          chainId: 46630,
          sourceId: initialCheckpoint.sourceId,
          limit: 10
        })
      ).map(({ nextBlock }) => nextBlock),
      ['101', '100', '101', '100'],
      'Economic checkpoint immutable history'
    );
    assertEqual(
      (
        await connection.repository.listLogProjections({
          environment: 'testnet',
          chainId: 46630,
          fromBlock: '100'
        })
      ).map(({ finality }) => finality),
      ['pending', 'final', 'orphaned', 'pending'],
      'Economic projection retained reorg history'
    );
    const retainedConflictBase = {
      ...pendingBase,
      blockNumber: '101',
      blockHash: bytes32('c'),
      observedAt: '2026-07-21T19:06:00.000Z'
    };
    await connection.repository.appendLogProjection({
      projectionId: deriveEconomicLogProjectionId(retainedConflictBase),
      ...retainedConflictBase
    });
    const conflictingBase = {
      ...retainedConflictBase,
      contractCodeHash: bytes32('8')
    };
    let atomicCommitRejected = false;
    try {
      await connection.repository.commitProjectionBatch({
        expectedNextBlock: '101',
        checkpoint: {
          ...reappearedCheckpoint,
          nextBlock: '102',
          anchorBlock: '101',
          anchorHash: retainedConflictBase.blockHash,
          updatedAt: '2026-07-21T19:06:01.000Z'
        },
        projections: [
          {
            projectionId: deriveEconomicLogProjectionId(conflictingBase),
            ...conflictingBase
          }
        ],
        schemaVersion: '1.0.0'
      });
    } catch {
      atomicCommitRejected = true;
    }
    assertEqual(
      atomicCommitRejected,
      true,
      'Economic conflicting log rejection'
    );
    assertEqual(
      await connection.repository.findCheckpoint(
        'testnet',
        46630,
        initialCheckpoint.sourceId
      ),
      reappearedCheckpoint,
      'Economic failed batch checkpoint rollback'
    );

    await expectSqlRejection(
      commands,
      databaseUrl,
      `update economic_log_projection set output_amount = '0'`,
      'Economic projection mutation',
      () =>
        queryScalar(
          commands,
          databaseUrl,
          'select count(*) from economic_log_projection'
        )
    );
  } finally {
    await connection.close();
  }

  let rollbackRejected = false;
  try {
    await run(commands.psql, [
      '--dbname',
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=1',
      '--file',
      join(migrationsDirectory, '016_economic_event_projection.down.sql')
    ]);
  } catch {
    rollbackRejected = true;
  }
  assertEqual(
    rollbackRejected,
    true,
    'Economic projection rollback retention guard'
  );
}

const commands = await resolveCommands();
const directory = await mkdtemp(join(tmpdir(), 'project-dino-pg-'));
const dataDirectory = join(directory, 'data');
const port = await availablePort();
const databaseName = 'project_dino_test';
const databaseUrl = `postgresql://postgres@127.0.0.1:${String(port)}/${databaseName}`;
let started = false;

try {
  await run(commands.initdb, [
    '--pgdata',
    dataDirectory,
    '--username',
    'postgres',
    '--auth',
    'trust',
    '--no-locale',
    '--no-sync'
  ]);
  await run(commands.pg_ctl, [
    '--pgdata',
    dataDirectory,
    '--options',
    `-F -p ${String(port)} -h 127.0.0.1 -k ${directory}`,
    '--wait',
    'start'
  ]);
  started = true;
  await run(commands.createdb, [
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--username',
    'postgres',
    databaseName
  ]);
  await runMigrations(databaseUrl);
  await verifyEconomicProjectionMigrationRoundTrip(commands, databaseUrl);

  const tables = await run(
    commands.psql,
    [
      '--dbname',
      databaseUrl,
      '--tuples-only',
      '--no-align',
      '--command',
      "select tablename from pg_tables where schemaname = 'public' order by tablename"
    ],
    { capture: true }
  );
  const expectedTables = [
    'alert',
    'alert_acknowledgement',
    'asset',
    'asset_code_state',
    'asset_directory_analytics_observation',
    'asset_directory_observation',
    'audit_event',
    'backup_restore_drill',
    'chain_event',
    'economic_log_projection',
    'economic_plan_step_state',
    'economic_projection_checkpoint',
    'economic_projection_checkpoint_history',
    'economic_transaction_observation',
    'issuer_workspace_state',
    'manifest_acceptance',
    'network',
    'network_observation_state',
    'notification_outbox',
    'observation_cursor',
    'operational_incident',
    'operational_slo_observation',
    'partner_callback_nonce',
    'partner_handoff',
    'public_document',
    'public_manifest',
    'public_verification_challenge',
    'public_verification_challenge_evidence',
    'public_verification_correction',
    'public_verification_correction_evidence',
    'public_verification_correction_target',
    'public_verification_evidence',
    'public_verification_finding',
    'public_verification_moderation_signal',
    'public_verification_moderation_signal_target',
    'public_verification_response',
    'public_verification_response_evidence',
    'receipt',
    'schema_migration'
  ];
  const actualTables = tables.split('\n').filter(Boolean);
  if (JSON.stringify(actualTables) !== JSON.stringify(expectedTables)) {
    throw new Error(`Unexpected database tables: ${actualTables.join(', ')}`);
  }

  const ledgerCount = await run(
    commands.psql,
    [
      '--dbname',
      databaseUrl,
      '--tuples-only',
      '--no-align',
      '--command',
      'select count(*) from schema_migration'
    ],
    { capture: true }
  );
  if (ledgerCount !== '17') {
    throw new Error(`Unexpected migration ledger count: ${ledgerCount}`);
  }

  await verifyReceiptRepository(commands, databaseUrl);
  await verifyPublicDocumentRepository(commands, databaseUrl);
  await verifyAssetHistoryRepository(commands, databaseUrl);
  await verifyManifestAcceptanceRepository(commands, databaseUrl);
  await verifyQualificationRepository(commands, databaseUrl);
  await verifyObservationRepository(commands, databaseUrl);
  await verifyEconomicEventRepository(commands, databaseUrl);
  await verifyAssetDirectoryRepository(commands, databaseUrl);
  await verifyPublicStateRepository(commands, databaseUrl);
  await verifyAlertRepository(commands, databaseUrl);
  await verifyNotificationOutbox(commands, databaseUrl);
  await verifyNotificationOutboxRollback(commands, databaseUrl);
  await verifyPublicVerificationFindingRepository(commands, databaseUrl);
  await verifyPublicVerificationResponseRepository(commands, databaseUrl);
  await verifyPublicVerificationCorrectionRepository(commands, databaseUrl);
  await verifyPublicVerificationChallengeRepository(commands, databaseUrl);
  await verifyPublicVerificationModerationSignalRepository(
    commands,
    databaseUrl
  );
  await verifyOperationalEvidence(commands, databaseUrl);
  await verifyOperationalEvidenceRepository(commands, databaseUrl);
  const acknowledged = await verifyOperationsSecurityRepository(databaseUrl);
  await verifyOperationsSecurityDatabaseGuards(
    commands,
    databaseUrl,
    acknowledged
  );
  await verifyPartnerHandoffRepository(commands, databaseUrl);
  await verifyIssuerWorkspaceRepository(commands, databaseUrl);
  await verifyPreOperationsUpgradeDatabases(commands, port);

  process.stdout.write(
    'Database migration and public repository checks passed.\n'
  );
} finally {
  if (started) {
    await run(commands.pg_ctl, [
      '--pgdata',
      dataDirectory,
      '--mode',
      'fast',
      '--wait',
      'stop'
    ]).catch((error: unknown) => {
      process.stderr.write(`${String(error)}\n`);
    });
  }
  await rm(directory, { force: true, recursive: true });
}
