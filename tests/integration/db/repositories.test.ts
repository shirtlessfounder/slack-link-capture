import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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

describe('database repositories', () => {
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

  it('inserts a pending link and returns the existing row for duplicate canonical urls', async () => {
    const linksRepository = createLinksRepository(pool);

    const inserted = await linksRepository.insertPendingLink({
      url: 'https://example.com/story?utm_source=slack',
      canonicalUrl: 'https://example.com/story',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U123',
      slackMessageTs: '1712345678.123456',
      slackPermalink: 'https://slack.com/archives/C123/p1712345678123456',
    });

    const duplicate = await linksRepository.insertPendingLink({
      url: 'https://example.com/story?utm_campaign=repeat',
      canonicalUrl: 'https://example.com/story',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C999',
      slackChannelName: 'random',
      slackUserId: 'U999',
      slackMessageTs: '1712345679.123456',
      slackPermalink: 'https://slack.com/archives/C999/p1712345679123456',
    });

    const persisted = await linksRepository.findLinkByCanonicalUrl('https://example.com/story');
    const countResult = await pool.query<{ count: string }>('select count(*) from sl_links');

    expect(inserted.status).toBe('pending');
    expect(duplicate.id).toBe(inserted.id);
    expect(persisted?.id).toBe(inserted.id);
    expect(countResult.rows[0]?.count).toBe('1');
  });

  it('marks links as captured and lists retryable failed links', async () => {
    const linksRepository = createLinksRepository(pool);

    const inserted = await linksRepository.insertPendingLink({
      url: 'https://example.com/story',
      canonicalUrl: 'https://example.com/story',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U123',
      slackMessageTs: '1712345678.123456',
      slackPermalink: 'https://slack.com/archives/C123/p1712345678123456',
    });

    const failed = await linksRepository.markLinkFailed(inserted.id, {
      errorCode: 'fetch_failed',
      errorMessage: 'temporary failure',
    });
    const retryable = await linksRepository.listRetryableFailedLinks(10);
    const captured = await linksRepository.markLinkCaptured(inserted.id, {
      adapter: 'generic',
      finalUrl: 'https://example.com/story',
      title: 'Example Story',
      author: 'Reporter',
      publishedAt: new Date('2026-04-05T12:00:00.000Z'),
      rawHtml: '<html>Example Story</html>',
      normalizedMarkdown: '# Example Story',
      readableText: 'Example Story',
      rawPayload: { source: 'fixture' },
      httpStatus: 200,
      contentType: 'text/html',
      capturedAt: new Date('2026-04-05T12:34:56.000Z'),
    });

    expect(failed.status).toBe('failed');
    expect(retryable).toHaveLength(1);
    expect(retryable[0]?.id).toBe(inserted.id);
    expect(captured.status).toBe('captured');
    expect(captured.capturedAt).not.toBeNull();
    expect(captured.title).toBe('Example Story');
  });

  it('creates and finishes capture attempts', async () => {
    const linksRepository = createLinksRepository(pool);
    const attemptsRepository = createAttemptsRepository(pool);
    const inserted = await linksRepository.insertPendingLink({
      url: 'https://example.com/story',
      canonicalUrl: 'https://example.com/story',
      domain: 'example.com',
      adapter: 'generic',
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      slackUserId: 'U123',
      slackMessageTs: '1712345678.123456',
      slackPermalink: 'https://slack.com/archives/C123/p1712345678123456',
    });

    const attempt = await attemptsRepository.createCaptureAttempt({
      linkId: inserted.id,
      url: inserted.url,
      canonicalUrl: inserted.canonicalUrl,
      adapter: inserted.adapter,
      attemptNumber: 1,
      status: 'started',
      requestMetadata: { phase: 'capture' },
      startedAt: new Date('2026-04-05T12:00:00.000Z'),
    });

    const finished = await attemptsRepository.finishCaptureAttempt(attempt.id, {
      status: 'failed',
      httpStatus: 503,
      errorCode: 'upstream_unavailable',
      errorMessage: 'try later',
      responseMetadata: { retryAfterSeconds: 30 },
      finishedAt: new Date('2026-04-05T12:00:30.000Z'),
    });

    expect(finished.status).toBe('failed');
    expect(finished.httpStatus).toBe(503);
    expect(finished.finishedAt?.toISOString()).toBe('2026-04-05T12:00:30.000Z');
  });

  it('upserts channel cursors and records backfill and poll state', async () => {
    const cursorsRepository = createCursorsRepository(pool);

    const upserted = await cursorsRepository.upsertChannelCursor({
      slackTeamId: 'T123',
      slackChannelId: 'C123',
      slackChannelName: 'general',
      channelType: 'public_channel',
    });

    await cursorsRepository.markBackfillStarted('C123', new Date('2026-04-05T10:00:00.000Z'));
    await cursorsRepository.markBackfillCompleted(
      'C123',
      new Date('2026-04-05T10:05:00.000Z'),
      '1712345678.123456',
    );
    await cursorsRepository.markPollSuccess(
      'C123',
      '1712345688.123456',
      new Date('2026-04-05T10:10:00.000Z'),
    );
    await cursorsRepository.markPollFailure(
      'C123',
      'slack api unavailable',
      new Date('2026-04-05T10:11:00.000Z'),
    );

    const cursors = await cursorsRepository.listChannelCursors();

    expect(upserted.slackChannelId).toBe('C123');
    expect(cursors).toHaveLength(1);
    expect(cursors[0]?.backfillStartedAt?.toISOString()).toBe('2026-04-05T10:00:00.000Z');
    expect(cursors[0]?.backfillCompletedAt?.toISOString()).toBe('2026-04-05T10:05:00.000Z');
    expect(cursors[0]?.lastScannedMessageTs).toBe('1712345688.123456');
    expect(cursors[0]?.lastSuccessfulPollAt?.toISOString()).toBe('2026-04-05T10:10:00.000Z');
    expect(cursors[0]?.lastErrorMessage).toBe('slack api unavailable');
  });
});
