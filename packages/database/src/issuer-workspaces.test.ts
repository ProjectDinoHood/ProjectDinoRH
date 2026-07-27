import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import {
  createGateBIssuanceState,
  transitionGateBIssuance,
  type GateBIssuanceState
} from '../../contracts/src/issuance.js';
import { PostgresIssuerWorkspaceRepository } from './issuer-workspaces.js';

const approvedTemplate = {
  templateId: 'template:synthetic-asset',
  templateVersion: '1.2.0',
  contentHash: 'a'.repeat(64),
  approvalReferenceIds: ['approval:gate-b-template'],
  approvedAt: '2026-07-15T00:00:00.000Z',
  use: 'local_synthetic_simulation'
} as const;

const approveTemplateCommand = {
  kind: 'approve_template',
  template: approvedTemplate
} as const;

const workspace = {
  workspaceId: 'workspace:synthetic-issuer',
  tenantId: 'tenant:synthetic-issuer',
  template: {
    templateId: approvedTemplate.templateId,
    templateVersion: approvedTemplate.templateVersion,
    contentHash: approvedTemplate.contentHash
  }
} as const;

function transitionState(
  state: GateBIssuanceState,
  command: unknown
): GateBIssuanceState {
  const transition = transitionGateBIssuance(state, command);
  if (!transition.ok) throw new Error('Expected pure transition success.');
  return transition.state;
}

function approvedState(): GateBIssuanceState {
  return transitionState(createGateBIssuanceState(), approveTemplateCommand);
}

function openedWorkspaceState(): GateBIssuanceState {
  return transitionState(approvedState(), {
    kind: 'open_workspace',
    workspaceId: workspace.workspaceId,
    tenantId: workspace.tenantId,
    template: workspace.template
  });
}

function createRecordingSql(
  initialState: unknown,
  initialRevision = '0',
  updateMatches = true
) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  let beginCount = 0;
  let state = initialState;
  let revision = initialRevision;

  const transactionTag = (
    strings: TemplateStringsArray,
    ...interpolatedValues: unknown[]
  ) => {
    const sqlText = strings.join('?').replace(/\s+/g, ' ').trim();
    const normalizedSqlText = sqlText.toLowerCase();
    calls.push(sqlText);
    values.push(interpolatedValues);

    if (
      normalizedSqlText.startsWith('select') &&
      normalizedSqlText.includes('from issuer_workspace_state')
    ) {
      return Promise.resolve([{ revision, state }]);
    }
    if (normalizedSqlText.startsWith('update issuer_workspace_state')) {
      if (!updateMatches || interpolatedValues[1] !== revision) {
        return Promise.resolve([]);
      }
      state = interpolatedValues[0];
      revision = (BigInt(revision) + 1n).toString();
      return Promise.resolve([{ revision }]);
    }

    throw new Error(`Unexpected SQL in test: ${sqlText}`);
  };
  const transaction = Object.assign(transactionTag, {
    json: (value: unknown) => value,
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) => {
      beginCount += 1;
      return callback(transaction);
    }
  }) as unknown as postgres.Sql;

  return {
    calls,
    sql: transaction,
    values,
    snapshot: () => ({ beginCount, revision, state })
  };
}

describe('durable issuer workspace execution', () => {
  it('locks, persists, and advances a new transition once', async () => {
    const recording = createRecordingSql(createGateBIssuanceState());
    const repository = new PostgresIssuerWorkspaceRepository(recording.sql);

    const result = await repository.execute(approveTemplateCommand);

    expect(result).toEqual({ ok: true, artifact: approvedTemplate });
    expect(recording.snapshot()).toMatchObject({
      beginCount: 1,
      revision: '1',
      state: approvedState()
    });
    expect(recording.calls).toHaveLength(2);
    expect(recording.calls[0]).toContain('for update');
    expect(recording.calls[1]).toContain('update issuer_workspace_state');
    expect(recording.values[1]?.[1]).toBe('0');
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) throw new Error('Expected durable success.');
    expect(Object.isFrozen(result.artifact)).toBe(true);
    expect(result).not.toHaveProperty('state');
    expect(result).not.toHaveProperty('revision');
  });

  it('returns an exact replay without updating or advancing revision', async () => {
    const recording = createRecordingSql(approvedState(), '1');
    const repository = new PostgresIssuerWorkspaceRepository(recording.sql);

    const result = await repository.execute(approveTemplateCommand);

    expect(result).toEqual({ ok: true, artifact: approvedTemplate });
    expect(recording.snapshot()).toMatchObject({
      beginCount: 1,
      revision: '1',
      state: approvedState()
    });
    expect(recording.calls).toHaveLength(1);
  });

  it.each([
    {
      name: 'same-version conflict',
      state: approvedState(),
      command: {
        ...approveTemplateCommand,
        template: { ...approvedTemplate, contentHash: 'b'.repeat(64) }
      },
      family: 'template_version_conflict'
    },
    {
      name: 'version rollback',
      state: approvedState(),
      command: {
        ...approveTemplateCommand,
        template: { ...approvedTemplate, templateVersion: '1.1.9' }
      },
      family: 'template_version_rollback'
    },
    {
      name: 'tenant isolation',
      state: openedWorkspaceState(),
      command: {
        kind: 'build_unsigned_bundle',
        bundleId: 'bundle:synthetic-issuer:1',
        tenantId: 'tenant:other-issuer',
        workspaceId: workspace.workspaceId,
        parametersHash: 'b'.repeat(64),
        artifactHash: 'c'.repeat(64)
      },
      family: 'tenant_access_denied'
    },
    {
      name: 'malformed command',
      state: createGateBIssuanceState(),
      command: { kind: 'approve_template', privateKey: 'prohibited' },
      family: 'invalid_input'
    }
  ] as const)(
    'returns bounded $name errors without updating',
    async (testCase) => {
      const recording = createRecordingSql(testCase.state, '7');
      const repository = new PostgresIssuerWorkspaceRepository(recording.sql);

      const result = await repository.execute(testCase.command);

      expect(result).toEqual({
        ok: false,
        error: { family: testCase.family }
      });
      expect(recording.snapshot()).toMatchObject({ revision: '7' });
      expect(recording.calls).toHaveLength(1);
      expect(Object.isFrozen(result)).toBe(true);
      if (result.ok) throw new Error('Expected durable rejection.');
      expect(Object.isFrozen(result.error)).toBe(true);
      expect(result).not.toHaveProperty('state');
      expect(result).not.toHaveProperty('revision');
      expect(result.error).not.toHaveProperty('sql');
      expect(result.error).not.toHaveProperty('connection');
    }
  );

  it('maps malformed stored state to one bounded error', async () => {
    const recording = createRecordingSql({
      ...createGateBIssuanceState(),
      privateKey: 'never-return-this-value'
    });
    const repository = new PostgresIssuerWorkspaceRepository(recording.sql);

    await expect(repository.execute(approveTemplateCommand)).rejects.toThrow(
      /^Invalid durable issuance state\.$/
    );
    await expect(
      repository.execute(approveTemplateCommand)
    ).rejects.not.toThrow(/privateKey|never-return-this-value|Zod/);
    expect(recording.calls.every((call) => !call.startsWith('update'))).toBe(
      true
    );
  });

  it('rejects an update that loses the selected revision', async () => {
    const recording = createRecordingSql(
      createGateBIssuanceState(),
      '0',
      false
    );
    const repository = new PostgresIssuerWorkspaceRepository(recording.sql);

    await expect(repository.execute(approveTemplateCommand)).rejects.toThrow(
      /^Durable issuance state changed during commit\.$/
    );
    expect(recording.snapshot()).toMatchObject({ revision: '0' });
  });
});
