import postgres from 'postgres';
import {
  gateBIssuanceStateSchema,
  transitionGateBIssuance,
  type GateBIssuanceArtifact,
  type GateBIssuanceErrorFamily
} from '@project-dino/contracts';
import { databaseUrlSchema } from './config.js';

export type DurableGateBIssuanceResult =
  | Readonly<{ ok: true; artifact: GateBIssuanceArtifact }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: GateBIssuanceErrorFamily }>;
    }>;

export interface IssuerWorkspaceRepositoryPort {
  execute(command: unknown): Promise<DurableGateBIssuanceResult>;
}

function invalidDurableState(): Error {
  return new Error('Invalid durable issuance state.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export class PostgresIssuerWorkspaceRepository implements IssuerWorkspaceRepositoryPort {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async execute(command: unknown): Promise<DurableGateBIssuanceResult> {
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction`
        select revision::text as revision, state
        from issuer_workspace_state
        where aggregate_id = 'gate-b-issuance'
        for update
      `;
      if (rows.length !== 1) throw invalidDurableState();

      const row = rows[0];
      if (
        !isRecord(row) ||
        typeof row.revision !== 'string' ||
        !/^(0|[1-9]\d*)$/.test(row.revision)
      ) {
        throw invalidDurableState();
      }
      const parsedState = gateBIssuanceStateSchema.safeParse(row.state);
      if (!parsedState.success) throw invalidDurableState();

      const transition = transitionGateBIssuance(parsedState.data, command);
      if (!transition.ok) {
        return Object.freeze({
          ok: false,
          error: Object.freeze({ family: transition.error.family })
        });
      }

      const result = Object.freeze({
        ok: true,
        artifact: transition.artifact
      }) satisfies DurableGateBIssuanceResult;
      if (transition.state === parsedState.data) return result;

      const updatedRows = await transaction`
        update issuer_workspace_state set
          state = ${transaction.json(transition.state)},
          revision = revision + 1
        where aggregate_id = 'gate-b-issuance'
          and revision = ${row.revision}
        returning revision::text as revision
      `;
      if (updatedRows.length !== 1) {
        throw new Error('Durable issuance state changed during commit.');
      }

      return result;
    });
  }
}

export interface IssuerWorkspaceRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresIssuerWorkspaceRepository;
}

export function connectIssuerWorkspaceRepository(
  databaseUrl: string
): IssuerWorkspaceRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresIssuerWorkspaceRepository(sql),
    close: async () => sql.end()
  };
}
