import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('Uniswap analytics storage migration', () => {
  it('stores only public finalized pool facts with a resumable cursor', async () => {
    const migration = await readFile(
      'packages/database/migrations/017_uniswap_swap_index.sql',
      'utf8'
    );
    expect(migration).toContain('create table uniswap_swap_cursor');
    expect(migration).toContain('anchor_block = next_block - 1');
    expect(migration).toContain('create table uniswap_swap_event');
    expect(migration).toContain('create table uniswap_pool_snapshot');
    expect(migration).toContain(
      'primary key (chain_id, transaction_hash, log_index)'
    );
    expect(migration).not.toMatch(
      /wallet_address|identity|email|private_key|seed_phrase/i
    );
  });
});
