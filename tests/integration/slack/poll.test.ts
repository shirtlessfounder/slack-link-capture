import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { runIncrementalPoll } from '../../../src/slack/poller';
import type { FetchHistoryInput, SlackApi, SlackConversation, SlackHistoryPage } from '../../../src/slack/types';
import { runMigrations } from '../../../src/db/migrate';
import { createPool } from '../../../src/db/pool';
import { createCursorsRepository } from '../../../src/db/repositories/cursors-repository';
import { createLinksRepository } from '../../../src/db/repositories/links-repository';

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
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1_000));
    }
  }

  throw lastError;
}

async function resetSchema(pool: Pool): Promise<void> {
  await pool.query(`
    drop table if exists sl_capture_attempts, sl_link_media, sl_channel_cursors, sl_links, schema_migrations cascade;
  `);
}

function loadHistoryFixture(name: string): SlackHistoryPage {
  return JSON.parse(
    readFileSync(resolve(__dirname, '../../fixtures/slack/messages', name), 'utf8'),
  ) as SlackHistoryPage;
}

function createSlackFixtureApi(
  conversation: SlackConversation,
  historyPage: SlackHistoryPage,
  historyInputs: FetchHistoryInput[],
): SlackApi {
  return {
    async listConversations(): Promise<SlackConversation[]> {
      return [conversation];
    },
    async fetchConversationHistory(input: FetchHistoryInput): Promise<SlackHistoryPage> {
      historyInputs.push(input);
      return historyPage;
    },
    async getPermalink(channelId: string, messageTs: string): Promise<string> {
      return `https://slack.test/archives/${channelId}/p${messageTs.replace('.', '')}`;
    },
  };
}

describe('runIncrementalPoll', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool(databaseUrl);
    await waitForDatabase(pool);
  });

  beforeEach(async () => {
    await resetSchema(pool);
    await runMigrations(pool);
  });

  afterAll(async () => {
    await resetSchema(pool);
    await pool.end();
  });

  it('uses per-channel cursors and does not create duplicate pending links for repeated canonicals', async () => {
    const historyPage = loadHistoryFixture('thread-with-links.json');
    const historyInputs: FetchHistoryInput[] = [];
    const slack = createSlackFixtureApi(
      { id: 'C123', name: 'general', type: 'public_channel' },
      historyPage,
      historyInputs,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);

    await links.insertPendingLink({
      url: 'https://example.com/story?utm_source=seed',
      canonicalUrl: 'https://example.com/story',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U123',
      slackMessageTs: '1712345678.123456',
      slackPermalink: 'https://slack.test/archives/C123/p1712345678123456',
    });

    await cursors.upsertChannelCursor({
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      channelType: 'public_channel',
    });
    await cursors.markBackfillStarted('C123', new Date('2026-04-04T11:00:00.000Z'));
    await cursors.markBackfillCompleted(
      'C123',
      new Date('2026-04-04T11:05:00.000Z'),
      '1712345680.000000',
    );

    await runIncrementalPoll({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
    });

    const cursorRows = await cursors.listChannelCursors();
    const duplicateLink = await links.findLinkByCanonicalUrl('https://example.com/story');
    const githubLink = await links.findLinkByCanonicalUrl('https://github.com/openai/openai/pull/1');
    const countResult = await pool.query<{ count: string }>('select count(*) from sl_links');

    expect(historyInputs).toEqual([{ channelId: 'C123', oldest: '1712345680.000000' }]);
    expect(cursorRows).toHaveLength(1);
    expect(cursorRows[0]?.lastScannedMessageTs).toBe('1712345682.000000');
    expect(cursorRows[0]?.lastSuccessfulPollAt?.toISOString()).toBe('2026-04-05T12:10:00.000Z');
    expect(duplicateLink?.canonicalUrl).toBe('https://example.com/story');
    expect(githubLink?.status).toBe('pending');
    expect(countResult.rows[0]?.count).toBe('2');
  });

  it('uses the advanced quiet-channel cursor on the next incremental poll', async () => {
    const quietCursorTs = (new Date('2026-04-05T12:00:00.000Z').getTime() / 1_000).toFixed(6);
    const historyPage = loadHistoryFixture('quiet-channel.json');
    const historyInputs: FetchHistoryInput[] = [];
    const slack = createSlackFixtureApi(
      { id: 'C777', name: 'quiet', type: 'public_channel' },
      historyPage,
      historyInputs,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);

    await cursors.upsertChannelCursor({
      slackTeamId: 'T123',
      slackChannelId: 'C777',
      slackChannelName: 'quiet',
      channelType: 'public_channel',
    });
    await cursors.markBackfillStarted('C777', new Date('2026-04-05T12:00:00.000Z'));
    await cursors.markBackfillCompleted(
      'C777',
      new Date('2026-04-05T12:00:00.000Z'),
      quietCursorTs,
    );

    await runIncrementalPoll({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
    });

    const cursorRows = await cursors.listChannelCursors();
    const countResult = await pool.query<{ count: string }>('select count(*) from sl_links');

    expect(historyInputs).toEqual([{ channelId: 'C777', oldest: quietCursorTs }]);
    expect(cursorRows).toHaveLength(1);
    expect(cursorRows[0]?.slackChannelId).toBe('C777');
    expect(countResult.rows[0]?.count).toBe('0');
  });
});
