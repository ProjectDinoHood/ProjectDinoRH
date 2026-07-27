import { readdir, readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { databaseUrlSchema } from './config.js';

const databaseUrl = databaseUrlSchema.parse(process.env.DATABASE_URL);
const migrationsDirectory = new URL('../migrations/', import.meta.url);
const sql = postgres(databaseUrl, { max: 1 });

try {
  await sql`
    create table if not exists schema_migration (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `;
  await sql`select pg_advisory_lock(746466012)`;

  const files = (await readdir(migrationsDirectory))
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
    .sort();

  for (const name of files) {
    const applied = await sql<{ exists: boolean }[]>`
      select exists(select 1 from schema_migration where name = ${name}) as exists
    `;
    if (applied[0]?.exists) {
      continue;
    }

    const statement = await readFile(
      new URL(name, migrationsDirectory),
      'utf8'
    );
    await sql.begin(async (transaction) => {
      await transaction.unsafe(statement);
      await transaction`insert into schema_migration (name) values (${name})`;
    });
  }
} finally {
  await sql`select pg_advisory_unlock(746466012)`.catch(() => undefined);
  await sql.end();
}
