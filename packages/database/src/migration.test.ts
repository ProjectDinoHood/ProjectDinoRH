import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const normalizeSql = (sql: string) =>
  sql.toLowerCase().replace(/\s+/g, ' ').trim();

const extractSqlBlock = (sql: string, start: string, end: string) => {
  const normalizedSql = normalizeSql(sql);
  const normalizedStart = normalizeSql(start);
  const normalizedEnd = normalizeSql(end);
  const startIndex = normalizedSql.indexOf(normalizedStart);

  if (startIndex === -1) {
    throw new Error(`Missing SQL block starting with: ${start}`);
  }

  const endIndex = normalizedSql.indexOf(
    normalizedEnd,
    startIndex + normalizedStart.length
  );

  if (endIndex === -1) {
    throw new Error(`Missing SQL block ending with: ${end}`);
  }

  return normalizedSql.slice(startIndex, endIndex + normalizedEnd.length);
};

const extractTriggerBlock = (migration: string, name: string) =>
  extractSqlBlock(migration, `trigger ${name}`, ';');

const expectClauses = (block: string, clauses: readonly string[]) => {
  for (const clause of clauses) {
    expect(block).toContain(clause);
  }
};

const extractCreateTableColumnNames = (sql: string, tableName: string) => {
  const tableStart = `create table ${tableName} (\n`;
  const startIndex = sql.indexOf(tableStart);

  if (startIndex === -1) {
    throw new Error(`Missing CREATE TABLE statement for: ${tableName}`);
  }

  const bodyStart = startIndex + tableStart.length;
  const bodyEnd = sql.indexOf('\n);', bodyStart);

  if (bodyEnd === -1) {
    throw new Error(`Missing CREATE TABLE terminator for: ${tableName}`);
  }

  return sql
    .slice(bodyStart, bodyEnd)
    .split('\n')
    .flatMap((line) => {
      const definition = line.match(/^ {2}([a-z_][a-z0-9_]*)\b/i);
      const columnName = definition?.[1];
      if (
        columnName === undefined ||
        ['constraint', 'foreign', 'primary', 'unique', 'check'].includes(
          columnName.toLowerCase()
        )
      ) {
        return [];
      }

      return [columnName];
    });
};

const expectExactCreateTableColumns = (
  sql: string,
  tableName: string,
  expectedColumns: readonly string[]
) => {
  expect(extractCreateTableColumnNames(sql, tableName)).toEqual(
    expectedColumns
  );
};

const moderationSignalColumns = [
  'id',
  'finding_id',
  'reporter_ref',
  'reason_code',
  'policy_version',
  'signaled_at',
  'signal_hash',
  'target_count'
] as const;

const moderationSignalTargetColumns = [
  'moderation_signal_id',
  'finding_id',
  'evidence_id',
  'ordinal'
] as const;

describe('public observation database', () => {
  it('requires an immutable, alert-unique, privacy-safe outbox migration', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/008_notification_outbox.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table notification_outbox');
    expect(migration).toContain(
      'alert_id text not null unique references alert(id) on delete restrict'
    );
    expect(migration).toContain(
      'before update or delete on notification_outbox'
    );
    expect(migration).not.toMatch(
      /email|recipient|webhook|url|private_key|raw_provider_payload/i
    );
  });

  it('contains required public-data tables and no identity-case columns', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/001_public_observation.sql'
      ),
      'utf8'
    );

    for (const table of [
      'asset',
      'public_manifest',
      'public_document',
      'chain_event',
      'alert',
      'receipt',
      'audit_event'
    ]) {
      expect(migration).toContain(`create table ${table}`);
    }

    for (const prohibited of [
      'full_name',
      'email_address',
      'date_of_birth',
      'tax_id',
      'passport_number',
      'biometric',
      'accreditation',
      'sanctions_result',
      'rejection_reason',
      'free_form_notes'
    ]) {
      expect(migration).not.toContain(prohibited);
    }
  });

  it('adds generic durable manifest acceptance without private data', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/002_manifest_acceptance.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table manifest_acceptance');
    expect(migration).toContain(
      "manifest_kind in ('asset', 'policy', 'capability')"
    );
    expect(migration).toContain('primary key (manifest_kind, subject_id)');
    expect(migration).not.toContain('private_key');
    expect(migration).not.toContain('seed_phrase');
  });

  it('adds a public observation cursor with a canonical anchor', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/003_observation_cursor.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table observation_cursor');
    expect(migration).toContain('anchor_block = next_block - 1');
    expect(migration).toContain("anchor_hash ~ '^0x[a-fA-F0-9]{64}$'");
    expect(migration).not.toContain('raw_provider_payload');
  });

  it('adds strict public receipt projection fields', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/004_public_receipt_projection.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('add column asset_deltas jsonb');
    expect(migration).toContain('add column payment_deltas jsonb');
    expect(migration).toContain("source = 'observed_onchain'");
    expect(migration).not.toContain('raw_provider_payload');
  });

  it('adds normalized observation qualification state', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/005_observation_qualification.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table network_observation_state');
    expect(migration).toContain('create table asset_code_state');
    expect(migration).toContain("'matched', 'mismatched', 'unavailable'");
    expect(migration).not.toContain('raw_provider_payload');
  });

  it('adds privacy-safe durable partner handoff state', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/006_partner_handoff.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table partner_handoff');
    expect(migration).toContain('create table partner_callback_nonce');
    expect(migration).toContain(
      'primary key (partner_id, signer_key_id, callback_nonce)'
    );
    expect(migration).toContain('unique (handoff_id)');
    expect(migration).toContain("mode = 'local_synthetic'");
    expect(migration).toContain('production_enabled = false');
    expect(migration).toContain("interval '15 minutes'");
    expect(migration).toContain(
      `status = 'redirected'
      and redirected_at is not null
      and redirected_at >= issued_at
      and redirected_at < expires_at`
    );
    expect(migration).toContain(
      `status in ('completed', 'declined', 'cancelled')
      and redirected_at is not null
      and redirected_at >= issued_at
      and redirected_at < expires_at
      and unavailable_at is null
      and expired_at is null
      and callback_nonce is not null
      and callback_issued_at is not null
      and callback_issued_at >= issued_at
      and callback_expires_at is not null
      and callback_expires_at > callback_issued_at
      and callback_expires_at <= expires_at
      and callback_expires_at <= callback_issued_at + interval '15 minutes'
      and payload_sha256 is not null
      and signer_key_id is not null
      and signer_key_id = callback_key_id
      and (
        (status = 'completed' and opaque_partner_reference is not null)
        or (status in ('declined', 'cancelled') and opaque_partner_reference is null)
      )`
    );
    expect(migration).toContain(
      `status = 'unavailable'
      and (redirected_at is null or (
        redirected_at >= issued_at and redirected_at < expires_at
      ))
      and unavailable_at is not null
      and unavailable_at >= issued_at
      and unavailable_at < expires_at`
    );
    expect(migration).toContain(
      `status = 'expired'
      and (redirected_at is null or (
        redirected_at >= issued_at and redirected_at < expires_at
      ))
      and unavailable_at is null
      and expired_at is not null
      and expired_at >= expires_at`
    );

    for (const status of [
      'prepared',
      'redirected',
      'completed',
      'declined',
      'cancelled',
      'unavailable',
      'expired'
    ]) {
      expect(migration).toContain(`'${status}'`);
    }

    for (const prohibited of [
      'raw_state_token',
      'callback_payload',
      'callback_envelope',
      'signature',
      'private_key',
      'full_name',
      'email_address',
      'date_of_birth',
      'tax_id',
      'passport_number',
      'biometric',
      'accreditation',
      'sanctions_result',
      'source_of_funds',
      'rejection_reason',
      'identity_evidence',
      'eligibility_evidence',
      'eligibility_decision',
      'decision',
      'decision_reason',
      'agreement',
      'private_agreement',
      'note',
      'notes',
      'free_form_note',
      'free_form_notes'
    ]) {
      expect(migration).not.toMatch(new RegExp(`\\b${prohibited}\\b`));
    }
  });

  it('adds immutable operations-security state without private data', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/007_operations_security.sql'
      ),
      'utf8'
    );

    expect(migration).toContain('create table alert_acknowledgement');
    expect(migration).toContain('create constraint trigger');
    expect(migration).toContain('alert_ack_transition_link');
    expect(migration).toContain('schema_version');

    for (const prohibited of [
      'full_name',
      'email_address',
      'private_evidence',
      'free_form_note'
    ]) {
      expect(migration).not.toContain(prohibited);
    }
  });

  it('guards the initial alert lifecycle state', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/007_operations_security.sql'
      ),
      'utf8'
    );
    const lifecycleFunction = extractSqlBlock(
      migration,
      'create function guard_alert_lifecycle() returns trigger language plpgsql as $$',
      '$$;'
    );
    const insertBranch = extractSqlBlock(
      lifecycleFunction,
      "if tg_op = 'insert' then",
      "raise exception 'Invalid initial alert lifecycle state.'; end if;"
    );
    const lifecycleTrigger = extractTriggerBlock(
      migration,
      'alert_lifecycle_guard'
    );

    expectClauses(insertBranch, [
      "new.status = 'open'",
      'new.version = 0',
      'new.acknowledged_at is null',
      'new.resolved_at is null'
    ]);
    expectClauses(lifecycleTrigger, [
      'before insert or update or delete on alert',
      'for each row execute function guard_alert_lifecycle()'
    ]);
  });

  it('links versioned audit inserts to acknowledgement evidence', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/007_operations_security.sql'
      ),
      'utf8'
    );
    const auditLinkFunction = extractSqlBlock(
      migration,
      'create function verify_audit_acknowledgement_link() returns trigger language plpgsql as $$',
      '$$;'
    );
    const auditLinkTrigger = extractTriggerBlock(
      migration,
      'audit_acknowledgement_link'
    );

    expectClauses(auditLinkFunction, [
      'select count(*) into matching_rows',
      'if matching_rows <> 1 then',
      'acknowledgement.audit_event_id = new.id',
      'current_alert.id = new.subject_id',
      "current_alert.status = 'acknowledged'",
      'acknowledgement.resulting_version = current_alert.version',
      'current_alert.acknowledged_at = acknowledgement.acknowledged_at',
      'new.schema_version = 1',
      "new.action = 'alert.acknowledged'",
      "new.subject_type = 'alert'",
      "new.outcome = 'accepted'",
      'acknowledgement.actor_ref = new.actor_ref',
      'acknowledgement.request_id = new.request_id',
      'new.correlation_id = acknowledgement.request_id::text',
      'acknowledgement.acknowledged_at = new.occurred_at',
      'acknowledgement.before_sha256 = new.before_sha256',
      'acknowledgement.after_sha256 = new.after_sha256'
    ]);
    expectClauses(auditLinkTrigger, [
      'after insert on audit_event',
      'deferrable initially deferred',
      'for each row execute function verify_audit_acknowledgement_link()'
    ]);
  });

  it('detects a missing audit reverse-link predicate', async () => {
    const migration = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/007_operations_security.sql'
      ),
      'utf8'
    );
    const auditLinkFunction = extractSqlBlock(
      migration,
      'create function verify_audit_acknowledgement_link() returns trigger language plpgsql as $$',
      '$$;'
    );
    const actorPredicate = 'acknowledgement.actor_ref = new.actor_ref';
    const missingActorPredicate = auditLinkFunction.replace(
      `and ${actorPredicate}`,
      ''
    );

    expect(missingActorPredicate).not.toContain(actorPredicate);
    expect(() =>
      expectClauses(missingActorPredicate, [actorPredicate])
    ).toThrow();
  });

  it('adds a singleton revisioned issuer workspace aggregate', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const migrationNames = (await readdir(migrationsDirectory))
      .filter(
        (name) => /^\d+_.+\.sql$/.test(name) && !name.endsWith('.down.sql')
      )
      .sort();
    expect(migrationNames).toEqual(
      expect.arrayContaining([
        '007_operations_security.sql',
        '008_issuer_workspace.sql'
      ])
    );

    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '008_issuer_workspace.sql'),
        'utf8'
      ),
      readFile(
        resolve(migrationsDirectory, '008_issuer_workspace.down.sql'),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);
    const emptyState =
      '{"templates":{},"templateHighWater":{},"workspaces":{},"bundles":{},"simulations":{}}';
    const normalizedEmptyState = emptyState.toLowerCase();

    expect(migration.match(/create table/g)).toHaveLength(1);
    expectClauses(migration, [
      'create table issuer_workspace_state',
      "aggregate_id text primary key check (aggregate_id = 'gate-b-issuance')",
      'revision bigint not null check (revision >= 0)',
      "state jsonb not null check (jsonb_typeof(state) = 'object')",
      'insert into issuer_workspace_state (aggregate_id, revision, state)',
      `values ( 'gate-b-issuance', 0, '${normalizedEmptyState}'::jsonb )`
    ]);
    expect(migrationSource).toContain(`'${emptyState}'::jsonb`);
    expect(downMigrationSource).toContain(`'${emptyState}'::jsonb`);

    const refusalMessage =
      'Refusing to remove non-empty issuer workspace state.';
    const refusalIndex = downMigration.indexOf(
      `raise exception '${refusalMessage.toLowerCase()}'`
    );
    const dropIndex = downMigration.indexOf(
      'drop table issuer_workspace_state'
    );
    expectClauses(downMigration, [
      'select 1 from issuer_workspace_state',
      'revision <> 0',
      `state <> '${normalizedEmptyState}'::jsonb`,
      'drop table issuer_workspace_state'
    ]);
    expect(refusalIndex).toBeGreaterThanOrEqual(0);
    expect(dropIndex).toBeGreaterThan(refusalIndex);
    expect(downMigrationSource).toContain(
      `raise exception '${refusalMessage}'`
    );
    expect(downMigration).not.toContain('cascade');
  });

  it('adds only immutable coarse operational evidence tables with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const migrationNames = (await readdir(migrationsDirectory))
      .filter(
        (name) => /^\d+_.+\.sql$/.test(name) && !name.endsWith('.down.sql')
      )
      .sort();
    expect(migrationNames).toContain('009_operational_evidence.sql');

    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '009_operational_evidence.sql'),
        'utf8'
      ),
      readFile(
        resolve(migrationsDirectory, '009_operational_evidence.down.sql'),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);
    const tables = [
      'operational_slo_observation',
      'operational_incident',
      'backup_restore_drill'
    ];

    expect(migration.match(/create table/g)).toHaveLength(3);
    for (const table of tables) {
      expectClauses(migration, [
        `create table ${table}`,
        'id text primary key',
        "evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$')",
        `before update or delete on ${table}`
      ]);
    }
    expectClauses(migration, [
      "service in ('api', 'database', 'worker')",
      "outcome in ('met', 'missed', 'unavailable')",
      "latency_bucket in ('under_1s', 'under_5s', 'over_5s')",
      "severity in ('low', 'high', 'critical')",
      "state in ('open', 'resolved')",
      "backup_outcome in ('passed', 'failed', 'unavailable')",
      "restore_outcome in ('passed', 'failed', 'unavailable')",
      "raise exception 'operational evidence records are immutable.'"
    ]);
    expect(migration).not.toMatch(
      /email|account|credential|private|payload|narrative|note|url/i
    );

    const refusalIndex = downMigration.indexOf(
      "raise exception 'refusing to remove operational evidence.'"
    );
    expect(refusalIndex).toBeGreaterThanOrEqual(0);
    for (const table of tables) {
      const dropIndex = downMigration.indexOf(`drop table ${table}`);
      expect(downMigration).toContain(`select 1 from ${table}`);
      expect(dropIndex).toBeGreaterThan(refusalIndex);
    }
    expect(downMigration).not.toContain('cascade');
  });

  it('adds only immutable relational public finding evidence with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '010_public_verification_foundation.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '010_public_verification_foundation.down.sql'
        ),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expect(migration.match(/create table/g)).toHaveLength(2);
    expectClauses(migration, [
      'create table public_verification_finding',
      "id text primary key check (id ~ '^finding:[a-f0-9]{64}$')",
      "state text not null check (state = 'open')",
      'evidence_count integer not null check (evidence_count between 1 and 20)',
      'create table public_verification_evidence',
      "evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$')",
      'ordinal integer not null check (ordinal between 0 and 19)',
      'primary key (finding_id, evidence_id)',
      'unique (finding_id, ordinal)',
      'references public_verification_finding(id) on delete restrict',
      'before update or delete on public_verification_finding',
      'before update or delete on public_verification_evidence',
      "raise exception 'public verification records are immutable.'"
    ]);
    expect(migration).toContain(
      "category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')"
    );
    expect(migration).toContain(
      "type in ('source_conflict', 'manifest_mismatch', 'onchain_discrepancy', 'document_inconsistency')"
    );
    expect(migration).toContain(
      "summary_code in ('conflicting_public_source', 'manifest_digest_mismatch')"
    );
    expect(migration.match(/evidence_hash text not null/g)).toHaveLength(2);
    expect(migration).not.toMatch(
      /email|account|credential|private|payload|narrative|note|url|response|challenge|correction|moderation|timeline/i
    );

    const refusal = downMigration.indexOf(
      "raise exception 'refusing to remove public verification records.'"
    );
    const begin = downMigration.indexOf('begin;');
    const findingLock = downMigration.indexOf(
      'lock table public_verification_finding in access exclusive mode;'
    );
    const evidenceLock = downMigration.indexOf(
      'lock table public_verification_evidence in access exclusive mode;'
    );
    const emptinessCheck = downMigration.indexOf('do $$');
    const drops = [
      'drop trigger public_verification_evidence_immutable on public_verification_evidence',
      'drop trigger public_verification_finding_immutable on public_verification_finding',
      'drop function reject_public_verification_mutation()',
      'drop table public_verification_evidence',
      'drop table public_verification_finding'
    ];
    const commit = downMigration.lastIndexOf('commit;');

    expect(begin).toBe(0);
    expect(findingLock).toBeGreaterThan(begin);
    expect(evidenceLock).toBeGreaterThan(findingLock);
    expect(emptinessCheck).toBeGreaterThan(evidenceLock);
    expect(refusal).toBeGreaterThanOrEqual(0);
    expect(refusal).toBeGreaterThan(emptinessCheck);
    let previous = refusal;
    for (const drop of drops) {
      const current = downMigration.indexOf(drop);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
    expect(commit).toBeGreaterThan(previous);
    expect(downMigration.endsWith('commit;')).toBe(true);
    expect(downMigration).not.toContain('cascade');
  });

  it('terminates public verification PL/pgSQL bodies before the dollar quote', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '010_public_verification_foundation.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '010_public_verification_foundation.down.sql'
        ),
        'utf8'
      )
    ]);

    expect(normalizeSql(migrationSource)).toContain('end; $$;');
    expect(normalizeSql(downMigrationSource)).toContain('end; $$;');
  });

  it('adds only immutable relational public finding responses with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '011_public_verification_response.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '011_public_verification_response.down.sql'
        ),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expect(migration.match(/create table/g)).toHaveLength(2);
    expectClauses(migration, [
      'create table public_verification_response',
      "id text primary key check (id ~ '^response:[a-f0-9]{64}$')",
      'finding_id text not null references public_verification_finding(id) on delete restrict',
      "kind in ('acknowledgement', 'evidence_submission')",
      'evidence_count integer not null check (evidence_count between 1 and 20)',
      'create table public_verification_response_evidence',
      "evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$')",
      'ordinal integer not null check (ordinal between 0 and 19)',
      'primary key (response_id, evidence_id)',
      'unique (response_id, ordinal)',
      'references public_verification_response(id) on delete restrict',
      'before update or delete on public_verification_response',
      'before update or delete on public_verification_response_evidence',
      "raise exception 'public verification response records are immutable.'"
    ]);
    expect(migration).toContain(
      "category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')"
    );
    expect(migration.match(/evidence_hash text not null/g)).toHaveLength(2);
    expect(migration).not.toMatch(
      /email|account|credential|private|payload|narrative|note|url|challenge|correction|moderation|timeline/i
    );

    const begin = downMigration.indexOf('begin;');
    const responseLock = downMigration.indexOf(
      'lock table public_verification_response in access exclusive mode;'
    );
    const evidenceLock = downMigration.indexOf(
      'lock table public_verification_response_evidence in access exclusive mode;'
    );
    const emptinessCheck = downMigration.indexOf('do $$');
    const refusal = downMigration.indexOf(
      "raise exception 'refusing to remove public verification response records.'"
    );
    const drops = [
      'drop trigger public_verification_response_evidence_immutable on public_verification_response_evidence',
      'drop trigger public_verification_response_immutable on public_verification_response',
      'drop function reject_public_verification_response_mutation()',
      'drop table public_verification_response_evidence',
      'drop table public_verification_response'
    ];
    const commit = downMigration.lastIndexOf('commit;');

    expect(begin).toBe(0);
    expect(responseLock).toBeGreaterThan(begin);
    expect(evidenceLock).toBeGreaterThan(responseLock);
    expect(emptinessCheck).toBeGreaterThan(evidenceLock);
    expect(refusal).toBeGreaterThan(emptinessCheck);
    let previous = refusal;
    for (const drop of drops) {
      const current = downMigration.indexOf(drop, previous + 1);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
    expect(commit).toBeGreaterThan(previous);
    expect(downMigration.endsWith('commit;')).toBe(true);
    expect(downMigration).not.toContain('cascade');
    expect(downMigration).not.toContain('public_verification_finding');
  });

  it('terminates public verification response PL/pgSQL bodies before the dollar quote', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '011_public_verification_response.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '011_public_verification_response.down.sql'
        ),
        'utf8'
      )
    ]);

    expect(normalizeSql(migrationSource)).toContain('end; $$;');
    expect(normalizeSql(downMigrationSource)).toContain('end; $$;');
  });

  it('adds only immutable relational public finding corrections with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '012_public_verification_correction.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '012_public_verification_correction.down.sql'
        ),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expect(migration.match(/create table/g)).toHaveLength(3);
    expectClauses(migration, [
      'create table public_verification_correction',
      "id text primary key check (id ~ '^correction:[a-f0-9]{64}$')",
      'finding_id text not null references public_verification_finding(id) on delete restrict',
      'target_count integer not null check (target_count between 1 and 20)',
      'replacement_evidence_count integer not null check (replacement_evidence_count between 1 and 20)',
      'unique (id, finding_id)',
      'create table public_verification_correction_target',
      'primary key (correction_id, evidence_id)',
      'unique (correction_id, ordinal)',
      'foreign key (correction_id, finding_id)',
      'references public_verification_correction(id, finding_id) on delete restrict',
      'foreign key (finding_id, evidence_id)',
      'references public_verification_evidence(finding_id, evidence_id) on delete restrict',
      'create table public_verification_correction_evidence',
      'primary key (correction_id, evidence_id)',
      'unique (correction_id, ordinal)',
      'before update or delete on public_verification_correction',
      'before update or delete on public_verification_correction_target',
      'before update or delete on public_verification_correction_evidence',
      "raise exception 'public verification correction records are immutable.'"
    ]);
    expect(migration).toContain(
      "category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')"
    );
    expect(migration).not.toMatch(
      /email|account|credential|private|payload|narrative|note|url|challenge|moderation|timeline/i
    );

    const sequence = [
      'begin;',
      'lock table public_verification_correction in access exclusive mode;',
      'lock table public_verification_correction_target in access exclusive mode;',
      'lock table public_verification_correction_evidence in access exclusive mode;',
      'do $$',
      "raise exception 'refusing to remove public verification correction records.'",
      'drop trigger public_verification_correction_evidence_immutable on public_verification_correction_evidence',
      'drop trigger public_verification_correction_target_immutable on public_verification_correction_target',
      'drop trigger public_verification_correction_immutable on public_verification_correction',
      'drop function reject_public_verification_correction_mutation()',
      'drop table public_verification_correction_evidence',
      'drop table public_verification_correction_target',
      'drop table public_verification_correction',
      'commit;'
    ];
    let previous = -1;
    for (const clause of sequence) {
      const current = downMigration.indexOf(clause, previous + 1);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
    expect(downMigration.startsWith('begin;')).toBe(true);
    expect(downMigration.endsWith('commit;')).toBe(true);
    expect(downMigration).not.toContain('cascade');
    expect(downMigration).not.toContain(
      'drop table public_verification_finding'
    );
    expect(downMigration).not.toContain(
      'drop table public_verification_evidence'
    );
  });

  it('terminates public verification correction PL/pgSQL bodies before the dollar quote', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '012_public_verification_correction.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '012_public_verification_correction.down.sql'
        ),
        'utf8'
      )
    ]);
    expect(normalizeSql(migrationSource)).toContain('end; $$;');
    expect(normalizeSql(downMigrationSource)).toContain('end; $$;');
  });

  it('adds only immutable relational public finding challenges with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '013_public_verification_challenge.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '013_public_verification_challenge.down.sql'
        ),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expect(migration.match(/create table/g)).toHaveLength(2);
    expectClauses(migration, [
      'create table public_verification_challenge',
      "id text primary key check (id ~ '^challenge:[a-f0-9]{64}$')",
      'finding_id text not null references public_verification_finding(id) on delete restrict',
      "reason_code in ('conflicting_public_evidence', 'material_public_evidence_omitted')",
      'evidence_count integer not null check (evidence_count between 1 and 20)',
      'unique (id, finding_id)',
      'create table public_verification_challenge_evidence',
      'challenge_id text not null references public_verification_challenge(id) on delete restrict',
      'primary key (challenge_id, evidence_id)',
      'unique (challenge_id, ordinal)',
      'before update or delete on public_verification_challenge',
      'before update or delete on public_verification_challenge_evidence',
      "raise exception 'public verification challenge records are immutable.'"
    ]);
    expect(migration).toContain(
      "category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')"
    );
    expect(migration).not.toMatch(
      /email|account|credential|private|payload|free_text|note|url|outcome|bond|reward|resolver|moderation|timeline/i
    );

    const sequence = [
      'begin;',
      'lock table public_verification_challenge in access exclusive mode;',
      'lock table public_verification_challenge_evidence in access exclusive mode;',
      'do $$',
      "raise exception 'refusing to remove public verification challenge records.'",
      'drop trigger public_verification_challenge_evidence_immutable on public_verification_challenge_evidence',
      'drop trigger public_verification_challenge_immutable on public_verification_challenge',
      'drop function reject_public_verification_challenge_mutation()',
      'drop table public_verification_challenge_evidence',
      'drop table public_verification_challenge',
      'commit;'
    ];
    let previous = -1;
    for (const clause of sequence) {
      const current = downMigration.indexOf(clause, previous + 1);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
    expect(downMigration.startsWith('begin;')).toBe(true);
    expect(downMigration.endsWith('commit;')).toBe(true);
    expect(downMigration).not.toContain('cascade');
    expect(downMigration).not.toContain(
      'drop table public_verification_finding'
    );
    expect(downMigration).not.toContain(
      'drop table public_verification_evidence'
    );
  });

  it('terminates public verification challenge PL/pgSQL bodies before the dollar quote', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(migrationsDirectory, '013_public_verification_challenge.sql'),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '013_public_verification_challenge.down.sql'
        ),
        'utf8'
      )
    ]);

    expect(migrationSource).toMatch(/end;\s*\$\$;/i);
    expect(downMigrationSource).toMatch(/end;\s*\$\$;/i);
    expect(migrationSource).not.toMatch(/\nend\s*\n\$\$;/i);
    expect(downMigrationSource).not.toMatch(/\nend\s*\n\$\$;/i);
  });

  it('rejects extra public moderation signal columns', async () => {
    const migrationSource = await readFile(
      resolve(
        process.cwd(),
        'packages/database/migrations/014_public_verification_moderation_signal.sql'
      ),
      'utf8'
    );
    const mutatedMigration = migrationSource.replace(
      '  finding_id text not null references public_verification_finding(id) on delete restrict,',
      '  finding_id text not null references public_verification_finding(id) on delete restrict,\n  source_url text not null,'
    );

    expect(mutatedMigration).not.toBe(migrationSource);
    expect(() =>
      expectExactCreateTableColumns(
        mutatedMigration,
        'public_verification_moderation_signal',
        moderationSignalColumns
      )
    ).toThrow();
  });

  it('adds only immutable relational public moderation signals with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(
          migrationsDirectory,
          '014_public_verification_moderation_signal.sql'
        ),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '014_public_verification_moderation_signal.down.sql'
        ),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expectExactCreateTableColumns(
      migrationSource,
      'public_verification_moderation_signal',
      moderationSignalColumns
    );
    expectExactCreateTableColumns(
      migrationSource,
      'public_verification_moderation_signal_target',
      moderationSignalTargetColumns
    );
    expect(migration.match(/create table/g)).toHaveLength(2);
    expectClauses(migration, [
      'create table public_verification_moderation_signal',
      "id text primary key check (id ~ '^moderation-signal:[a-f0-9]{64}$')",
      'finding_id text not null references public_verification_finding(id) on delete restrict',
      "reporter_ref text not null check ( length(reporter_ref) between 1 and 160 and reporter_ref ~ '^[a-za-z0-9][a-za-z0-9._:-]*$' )",
      "reason_code in ('spam_or_duplicate', 'harassment_or_doxxing_risk', 'private_data_exposure_risk', 'manipulation_indicator')",
      "policy_version text not null check ( policy_version ~ '^[0-9]+\\.[0-9]+\\.[0-9]+$' )",
      'signaled_at timestamptz not null',
      'signal_hash text not null check',
      'target_count integer not null check (target_count between 1 and 20)',
      'unique (id, finding_id)',
      'create table public_verification_moderation_signal_target',
      "evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$')",
      'ordinal integer not null check (ordinal between 0 and 19)',
      'foreign key (moderation_signal_id, finding_id)',
      'references public_verification_moderation_signal(id, finding_id) on delete restrict',
      'foreign key (finding_id, evidence_id)',
      'references public_verification_evidence(finding_id, evidence_id) on delete restrict',
      'primary key (moderation_signal_id, evidence_id)',
      'unique (moderation_signal_id, ordinal)',
      'before update or delete on public_verification_moderation_signal',
      'before update or delete on public_verification_moderation_signal_target',
      "raise exception 'public verification moderation signal records are immutable.'"
    ]);
    expect(migration).not.toMatch(
      /jsonb|payload|free_text|email|credential|raw_request|driver|outcome|annotation|enforcement|bond|reward|treasury|timeline|\b(?:source_url|url|private_identity|identity_evidence|error_message|raw_error|state|transition)\b/i
    );

    const sequence = [
      'begin;',
      'lock table public_verification_moderation_signal in access exclusive mode;',
      'lock table public_verification_moderation_signal_target in access exclusive mode;',
      'do $$',
      "raise exception 'refusing to remove public verification moderation signal records.'",
      'drop trigger public_verification_moderation_signal_target_immutable on public_verification_moderation_signal_target',
      'drop trigger public_verification_moderation_signal_immutable on public_verification_moderation_signal',
      'drop function reject_public_verification_moderation_signal_mutation()',
      'drop table public_verification_moderation_signal_target',
      'drop table public_verification_moderation_signal',
      'commit;'
    ];
    let previous = -1;
    for (const clause of sequence) {
      const current = downMigration.indexOf(clause, previous + 1);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
    expect(downMigration.startsWith('begin;')).toBe(true);
    expect(downMigration.endsWith('commit;')).toBe(true);
    expect(downMigration).not.toContain('cascade');
    expect(downMigration).not.toContain(
      'drop table public_verification_finding'
    );
    expect(downMigration).not.toContain(
      'drop table public_verification_evidence'
    );
  });

  it('terminates public verification moderation-signal PL/pgSQL bodies before the dollar quote', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(
        resolve(
          migrationsDirectory,
          '014_public_verification_moderation_signal.sql'
        ),
        'utf8'
      ),
      readFile(
        resolve(
          migrationsDirectory,
          '014_public_verification_moderation_signal.down.sql'
        ),
        'utf8'
      )
    ]);

    expect(migrationSource).toMatch(/end;\s*\$\$;/i);
    expect(downMigrationSource).toMatch(/end;\s*\$\$;/i);
    expect(migrationSource).not.toMatch(/\nend\s*\n\$\$;/i);
    expect(downMigrationSource).not.toMatch(/\nend\s*\n\$\$;/i);
  });

  it('adds only immutable environment-bound directory evidence with guarded rollback', async () => {
    const migrationsDirectory = resolve(
      process.cwd(),
      'packages/database/migrations'
    );
    const [migrationSource, downMigrationSource] = await Promise.all([
      readFile(resolve(migrationsDirectory, '015_asset_directory.sql'), 'utf8'),
      readFile(
        resolve(migrationsDirectory, '015_asset_directory.down.sql'),
        'utf8'
      )
    ]);
    const migration = normalizeSql(migrationSource);
    const downMigration = normalizeSql(downMigrationSource);

    expect(migration.match(/create table/g)).toHaveLength(2);
    expectClauses(migration, [
      'create table asset_directory_observation',
      'create table asset_directory_analytics_observation',
      "environment in ('testnet', 'mainnet')",
      "(environment = 'testnet' and chain_id = 46630)",
      "(environment = 'mainnet' and chain_id = 4663)",
      'economically_eligible boolean not null default false check (economically_eligible = false)',
      "state in ('verified', 'incomplete', 'conflicting', 'stale', 'unavailable', 'unsupported')",
      "jsonb_typeof(source_ids -> 0) = 'string'",
      '(source_ids ->> 0) < (source_ids ->> 1)',
      "payload - array['reason'] = '{}'::jsonb",
      "payload - array['amount', 'decimals', 'quoteasset'] = '{}'::jsonb",
      "jsonb_typeof(payload -> 'reason') = 'string'",
      "jsonb_typeof(payload -> 'count') = 'string'",
      "jsonb_typeof(payload -> 'amount') = 'string'",
      "jsonb_typeof(payload -> 'decimals') = 'number'",
      "jsonb_typeof(payload -> 'periodstart') = 'string'",
      'before update or delete on asset_directory_observation',
      'before update or delete on asset_directory_analytics_observation',
      "raise exception 'asset directory observations are immutable.'"
    ]);
    expect(migration).not.toMatch(
      /email|wallet_owner|beneficial_owner|credential|private|raw_provider|error_message|ranking|recommendation/i
    );
    expectClauses(downMigration, [
      'lock table asset_directory_observation in access exclusive mode',
      'lock table asset_directory_analytics_observation in access exclusive mode',
      "raise exception 'refusing to remove retained asset directory observations.'",
      'drop table asset_directory_analytics_observation',
      'drop table asset_directory_observation'
    ]);
    expect(downMigration).not.toContain('cascade');
  });
});
