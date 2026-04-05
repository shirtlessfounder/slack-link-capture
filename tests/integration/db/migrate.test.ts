import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { runMigrations } from '../../../src/db/migrate';
import { createPool } from '../../../src/db/pool';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@localhost:54329/slack_link_capture';

async function waitForDatabase(pool: Pool): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await pool.query('select 1');
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }

  throw lastError;
}

async function resetSchema(pool: Pool): Promise<void> {
  await pool.query(`
    drop table if exists sl_capture_attempts, sl_link_media, sl_channel_cursors, sl_links, schema_migrations cascade;
  `);
}

describe('runMigrations', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool(databaseUrl);
    await waitForDatabase(pool);
  });

  beforeEach(async () => {
    await resetSchema(pool);
  });

  afterAll(async () => {
    await resetSchema(pool);
    await pool.end();
  });

  it('creates the initial slack link capture tables', async () => {
    await runMigrations(pool);

    const result = await pool.query<{ table_name: string }>(`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
        and table_name like 'sl_%'
      order by table_name
    `);

    const tableNames = result.rows.map((row) => row.table_name);

    expect(tableNames).toEqual(
      expect.arrayContaining([
        'sl_links',
        'sl_link_media',
        'sl_channel_cursors',
        'sl_capture_attempts',
      ]),
    );
  });
});
