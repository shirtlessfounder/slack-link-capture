import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { CaptureAdapterName, CaptureResult } from '../../../src/capture/types';
import { runBackfill } from '../../../src/slack/poller';
import { runBackfillJob } from '../../../src/jobs/backfill';
import type { SlackApi, SlackConversation, SlackHistoryPage } from '../../../src/slack/types';
import { runMigrations } from '../../../src/db/migrate';
import { createPool } from '../../../src/db/pool';
import { createAttemptsRepository } from '../../../src/db/repositories/attempts-repository';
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

function createCaptureResult(input: {
  adapter: CaptureAdapterName;
  sourceUrl: string;
  title: string;
  readableText: string;
}): CaptureResult {
  return {
    adapter: input.adapter,
    finalUrl: input.sourceUrl,
    httpStatus: 200,
    contentType: 'text/html; charset=utf-8',
    title: input.title,
    author: null,
    publishedAt: null,
    rawHtml: `<html><body>${input.title}</body></html>`,
    normalizedMarkdown: `# ${input.title}\n\n${input.readableText}`,
    readableText: input.readableText,
    rawPayload: { sourceUrl: input.sourceUrl },
    media: [],
  };
}

function createSlackFixtureApi(
  conversation: SlackConversation,
  historyPage: SlackHistoryPage,
): SlackApi {
  return {
    async listConversations(): Promise<SlackConversation[]> {
      return [conversation];
    },
    async fetchConversationHistory(): Promise<SlackHistoryPage> {
      return historyPage;
    },
    async getPermalink(channelId: string, messageTs: string): Promise<string> {
      return `https://slack.test/archives/${channelId}/p${messageTs.replace('.', '')}`;
    },
  };
}

describe('runBackfill', () => {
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

  it('creates channel cursors and inserts pending links from fixture messages', async () => {
    const historyPage = loadHistoryFixture('public-channel.json');
    const slack = createSlackFixtureApi(
      { id: 'C123', name: 'general', type: 'public_channel' },
      historyPage,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);

    await runBackfill({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      backfillDays: 30,
      now: () => new Date('2026-04-05T12:00:00.000Z'),
    });

    const cursorRows = await cursors.listChannelCursors();
    const exampleLink = await links.findLinkByCanonicalUrl('https://example.com/story');
    const xLink = await links.findLinkByCanonicalUrl(
      'https://x.com/OpenAI/status/1234567890?s=20',
    );
    const countResult = await pool.query<{ count: string }>('select count(*) from sl_links');

    expect(cursorRows).toHaveLength(1);
    expect(cursorRows[0]?.slackChannelId).toBe('C123');
    expect(cursorRows[0]?.backfillCompletedAt?.toISOString()).toBe('2026-04-05T12:00:00.000Z');
    expect(cursorRows[0]?.lastScannedMessageTs).toBe('1712345679.123456');
    expect(exampleLink?.status).toBe('pending');
    expect(exampleLink?.slackPermalink).toBe('https://slack.test/archives/C123/p1712345678123456');
    expect(xLink?.status).toBe('pending');
    expect(countResult.rows[0]?.count).toBe('2');
  });

  it('advances quiet channels to the backfill run time when no qualifying messages are found', async () => {
    const runAt = new Date('2026-04-05T12:00:00.000Z');
    const quietCursorTs = (runAt.getTime() / 1_000).toFixed(6);
    const historyPage = loadHistoryFixture('quiet-channel.json');
    const slack = createSlackFixtureApi(
      { id: 'C777', name: 'quiet', type: 'public_channel' },
      historyPage,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);

    await runBackfill({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      backfillDays: 30,
      now: () => runAt,
    });

    const cursorRows = await cursors.listChannelCursors();
    const countResult = await pool.query<{ count: string }>('select count(*) from sl_links');

    expect(cursorRows).toHaveLength(1);
    expect(cursorRows[0]?.slackChannelId).toBe('C777');
    expect(cursorRows[0]?.lastScannedMessageTs).toBe(quietCursorTs);
    expect(cursorRows[0]?.backfillCompletedAt?.toISOString()).toBe('2026-04-05T12:00:00.000Z');
    expect(countResult.rows[0]?.count).toBe('0');
  });

  it('captures pending links after backfill ingestion', async () => {
    const historyPage = loadHistoryFixture('public-channel.json');
    const slack = createSlackFixtureApi(
      { id: 'C123', name: 'general', type: 'public_channel' },
      historyPage,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);
    const attempts = createAttemptsRepository(pool);
    const capturedUrls: string[] = [];

    await runBackfillJob(
      {
        db: pool,
        slack,
        links,
        cursors,
        attempts,
        slackTeamId: 'T123',
        now: () => new Date('2026-04-05T12:00:00.000Z'),
        captureAdapters: {
          generic: async (url) => {
            capturedUrls.push(url);
            return createCaptureResult({
              adapter: 'generic',
              sourceUrl: url,
              title: 'Example Story',
              readableText: 'Example Story body',
            });
          },
          x: async (url) => {
            capturedUrls.push(url);
            return createCaptureResult({
              adapter: 'x',
              sourceUrl: url,
              title: 'Tweet shared in blocks',
              readableText: 'Tweet shared in blocks',
            });
          },
        },
      },
      { days: 30 },
    );

    const exampleLink = await links.findLinkByCanonicalUrl('https://example.com/story');
    const xLink = await links.findLinkByCanonicalUrl(
      'https://x.com/OpenAI/status/1234567890?s=20',
    );
    const attemptsResult = await pool.query<{
      adapter: string;
      attempt_number: number;
      finished_at: Date | null;
      status: string;
      url: string;
    }>(`
      select adapter, attempt_number, finished_at, status, url
      from sl_capture_attempts
      order by id asc
    `);

    expect(capturedUrls).toEqual([
      'https://example.com/story?utm_source=slack',
      'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
    ]);
    expect(exampleLink?.status).toBe('captured');
    expect(exampleLink?.title).toBe('Example Story');
    expect(xLink?.status).toBe('captured');
    expect(xLink?.adapter).toBe('x');
    expect(attemptsResult.rows).toHaveLength(2);
    expect(attemptsResult.rows.map((row) => row.status)).toEqual(['captured', 'captured']);
    expect(attemptsResult.rows.map((row) => row.attempt_number)).toEqual([1, 1]);
    expect(attemptsResult.rows.every((row) => row.finished_at !== null)).toBe(true);
  });

  it('retries failed links during backfill runs', async () => {
    const historyPage = loadHistoryFixture('quiet-channel.json');
    const slack = createSlackFixtureApi(
      { id: 'C777', name: 'quiet', type: 'public_channel' },
      historyPage,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);
    const attempts = createAttemptsRepository(pool);
    const capturedUrls: string[] = [];

    const failedLink = await links.insertPendingLink({
      url: 'https://example.com/retry-backfill',
      canonicalUrl: 'https://example.com/retry-backfill',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U123',
      slackMessageTs: '1712345678.123456',
      slackPermalink: 'https://slack.test/archives/C123/p1712345678123456',
    });
    await links.markLinkFailed(failedLink.id, {
      errorCode: 'fetch_failed',
      errorMessage: 'retry me during backfill',
    });

    await runBackfillJob(
      {
        db: pool,
        slack,
        links,
        cursors,
        attempts,
        slackTeamId: 'T123',
        now: () => new Date('2026-04-05T12:00:00.000Z'),
        captureAdapters: {
          generic: async (url) => {
            capturedUrls.push(url);
            return createCaptureResult({
              adapter: 'generic',
              sourceUrl: url,
              title: 'Retried During Backfill',
              readableText: 'Retried During Backfill body',
            });
          },
        },
      },
      { days: 30 },
    );

    const retriedLink = await links.findLinkByCanonicalUrl('https://example.com/retry-backfill');

    expect(capturedUrls).toEqual(['https://example.com/retry-backfill']);
    expect(retriedLink?.status).toBe('captured');
    expect(retriedLink?.title).toBe('Retried During Backfill');
  });
});
