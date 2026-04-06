import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FetchResourceError } from '../../../src/capture/http/fetch';
import type { CaptureAdapterName, CaptureResult } from '../../../src/capture/types';
import { runPollJob } from '../../../src/jobs/poll';
import { runRetryFailuresJob } from '../../../src/jobs/retry-failures';
import { runIncrementalPoll } from '../../../src/slack/poller';
import type { FetchHistoryInput, SlackApi, SlackConversation, SlackHistoryPage } from '../../../src/slack/types';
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

  it('records failed capture attempts and leaves failed links retryable', async () => {
    const historyPage = loadHistoryFixture('public-channel.json');
    const historyInputs: FetchHistoryInput[] = [];
    const slack = createSlackFixtureApi(
      { id: 'C123', name: 'general', type: 'public_channel' },
      historyPage,
      historyInputs,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);
    const attempts = createAttemptsRepository(pool);
    const capturedUrls: string[] = [];

    await cursors.upsertChannelCursor({
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      channelType: 'public_channel',
    });
    await cursors.markBackfillStarted('C123', new Date('2026-04-05T11:00:00.000Z'));
    await cursors.markBackfillCompleted(
      'C123',
      new Date('2026-04-05T11:05:00.000Z'),
      '1712345677.000000',
    );

    await runPollJob({
      db: pool,
      slack,
      links,
      cursors,
      attempts,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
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
          throw new FetchResourceError({
            url,
            finalUrl: url,
            httpStatus: 503,
            contentType: 'text/html; charset=utf-8',
          });
        },
      },
    });

    const exampleLink = await links.findLinkByCanonicalUrl('https://example.com/story');
    const xLink = await links.findLinkByCanonicalUrl(
      'https://x.com/OpenAI/status/1234567890?s=20',
    );
    const retryable = await links.listRetryableFailedLinks(10);
    const attemptsResult = await pool.query<{
      error_code: string | null;
      http_status: number | null;
      status: string;
      url: string;
    }>(`
      select error_code, http_status, status, url
      from sl_capture_attempts
      order by id asc
    `);

    expect(historyInputs).toEqual([{ channelId: 'C123', oldest: '1712345677.000000' }]);
    expect(capturedUrls).toEqual([
      'https://example.com/story?utm_source=slack',
      'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
    ]);
    expect(exampleLink?.status).toBe('captured');
    expect(xLink?.status).toBe('failed');
    expect(xLink?.errorCode).toBe('fetch_failed');
    expect(xLink?.errorMessage).toBe(
      'Unexpected HTTP 503 fetching https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
    );
    expect(retryable.map((link) => link.id)).toEqual([xLink?.id]);
    expect(attemptsResult.rows).toEqual([
      {
        error_code: null,
        http_status: 200,
        status: 'captured',
        url: 'https://example.com/story?utm_source=slack',
      },
      {
        error_code: 'fetch_failed',
        http_status: 503,
        status: 'failed',
        url: 'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
      },
    ]);
  });

  it('captures only unseen pending links during poll', async () => {
    const historyPage = loadHistoryFixture('thread-with-links.json');
    const historyInputs: FetchHistoryInput[] = [];
    const slack = createSlackFixtureApi(
      { id: 'C123', name: 'general', type: 'public_channel' },
      historyPage,
      historyInputs,
    );
    const links = createLinksRepository(pool);
    const cursors = createCursorsRepository(pool);
    const attempts = createAttemptsRepository(pool);
    const capturedUrls: string[] = [];

    const duplicate = await links.insertPendingLink({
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
    await links.markLinkCaptured(duplicate.id, {
      adapter: 'generic',
      finalUrl: duplicate.url,
      title: 'Already Captured',
      rawHtml: '<html><body>Already Captured</body></html>',
      normalizedMarkdown: '# Already Captured',
      readableText: 'Already Captured',
      rawPayload: { seeded: true },
      httpStatus: 200,
      contentType: 'text/html; charset=utf-8',
      capturedAt: new Date('2026-04-05T11:59:00.000Z'),
    });

    const failed = await links.insertPendingLink({
      url: 'https://example.com/retry',
      canonicalUrl: 'https://example.com/retry',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U999',
      slackMessageTs: '1712345677.123456',
      slackPermalink: 'https://slack.test/archives/C123/p1712345677123456',
    });
    await links.markLinkFailed(failed.id, {
      errorCode: 'fetch_failed',
      errorMessage: 'try again',
    });

    await cursors.upsertChannelCursor({
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      channelType: 'public_channel',
    });
    await cursors.markBackfillStarted('C123', new Date('2026-04-05T11:00:00.000Z'));
    await cursors.markBackfillCompleted(
      'C123',
      new Date('2026-04-05T11:05:00.000Z'),
      '1712345680.000000',
    );

    await runPollJob({
      db: pool,
      slack,
      links,
      cursors,
      attempts,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
      captureAdapters: {
        generic: async (url) => {
          capturedUrls.push(url);
          return createCaptureResult({
            adapter: 'generic',
            sourceUrl: url,
            title: 'Retried Story',
            readableText: 'Retried Story body',
          });
        },
        github: async (url) => {
          capturedUrls.push(url);
          return createCaptureResult({
            adapter: 'github',
            sourceUrl: url,
            title: 'OpenAI PR',
            readableText: 'OpenAI PR body',
          });
        },
      },
    });

    const duplicateLink = await links.findLinkByCanonicalUrl('https://example.com/story');
    const retryLink = await links.findLinkByCanonicalUrl('https://example.com/retry');
    const githubLink = await links.findLinkByCanonicalUrl('https://github.com/openai/openai/pull/1');

    expect(historyInputs).toEqual([{ channelId: 'C123', oldest: '1712345680.000000' }]);
    expect(capturedUrls).toHaveLength(1);
    expect(capturedUrls).not.toContain('https://example.com/retry');
    expect(capturedUrls).toContain('https://github.com/openai/openai/pull/1?utm_source=slack');
    expect(capturedUrls).not.toContain('https://example.com/story?utm_campaign=followup');
    expect(duplicateLink?.status).toBe('captured');
    expect(duplicateLink?.title).toBe('Already Captured');
    expect(duplicateLink?.capturedAt?.toISOString()).toBe('2026-04-05T11:59:00.000Z');
    expect(retryLink?.status).toBe('failed');
    expect(retryLink?.errorCode).toBe('fetch_failed');
    expect(githubLink?.status).toBe('captured');
  });
});

describe('runRetryFailuresJob', () => {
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

  it('retries failed rows only and respects the limit', async () => {
    const links = createLinksRepository(pool);
    const attempts = createAttemptsRepository(pool);
    const capturedUrls: string[] = [];

    const firstFailed = await links.insertPendingLink({
      url: 'https://example.com/failed-1',
      canonicalUrl: 'https://example.com/failed-1',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U1',
      slackMessageTs: '1712345670.000001',
      slackPermalink: 'https://slack.test/archives/C123/p1712345670000001',
    });
    await links.markLinkFailed(firstFailed.id, {
      errorCode: 'fetch_failed',
      errorMessage: 'retry me first',
    });

    const secondFailed = await links.insertPendingLink({
      url: 'https://example.com/failed-2',
      canonicalUrl: 'https://example.com/failed-2',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U2',
      slackMessageTs: '1712345670.000002',
      slackPermalink: 'https://slack.test/archives/C123/p1712345670000002',
    });
    await links.markLinkFailed(secondFailed.id, {
      errorCode: 'fetch_failed',
      errorMessage: 'retry me second',
    });

    await links.insertPendingLink({
      url: 'https://example.com/pending',
      canonicalUrl: 'https://example.com/pending',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U3',
      slackMessageTs: '1712345670.000003',
      slackPermalink: 'https://slack.test/archives/C123/p1712345670000003',
    });

    const captured = await links.insertPendingLink({
      url: 'https://example.com/captured',
      canonicalUrl: 'https://example.com/captured',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U4',
      slackMessageTs: '1712345670.000004',
      slackPermalink: 'https://slack.test/archives/C123/p1712345670000004',
    });
    await links.markLinkCaptured(captured.id, {
      adapter: 'generic',
      finalUrl: captured.url,
      title: 'Already done',
      rawHtml: '<html><body>Already done</body></html>',
      normalizedMarkdown: '# Already done',
      readableText: 'Already done',
      rawPayload: { seeded: true },
      httpStatus: 200,
      contentType: 'text/html; charset=utf-8',
      capturedAt: new Date('2026-04-05T11:58:00.000Z'),
    });

    await runRetryFailuresJob(
      {
        db: pool,
        links,
        attempts,
        captureAdapters: {
          generic: async (url) => {
            capturedUrls.push(url);
            return createCaptureResult({
              adapter: 'generic',
              sourceUrl: url,
              title: 'Retried',
              readableText: 'Retried body',
            });
          },
        },
      },
      { limit: 1 },
    );

    const refreshedFirst = await links.findLinkByCanonicalUrl('https://example.com/failed-1');
    const refreshedSecond = await links.findLinkByCanonicalUrl('https://example.com/failed-2');
    const pending = await links.findLinkByCanonicalUrl('https://example.com/pending');
    const untouchedCaptured = await links.findLinkByCanonicalUrl('https://example.com/captured');

    expect(capturedUrls).toEqual(['https://example.com/failed-1']);
    expect(refreshedFirst?.status).toBe('captured');
    expect(refreshedSecond?.status).toBe('failed');
    expect(pending?.status).toBe('pending');
    expect(untouchedCaptured?.status).toBe('captured');
  });
});
