import { describe, expect, it } from 'vitest';

import type { ChannelCursorRecord, UpsertChannelCursorInput } from '../../../src/db/repositories/cursors-repository';
import type { InsertPendingLinkInput, LinkRecord } from '../../../src/db/repositories/links-repository';
import { runBackfill, runIncrementalPoll } from '../../../src/slack/poller';
import type {
  FetchHistoryInput,
  SlackApi,
  SlackConversation,
  SlackHistoryPage,
} from '../../../src/slack/types';

function createLinkRecord(id: number, input: InsertPendingLinkInput): LinkRecord {
  const now = new Date('2026-04-05T12:00:00.000Z');

  return {
    id,
    url: input.url,
    canonicalUrl: input.canonicalUrl,
    finalUrl: null,
    domain: input.domain,
    adapter: input.adapter,
    status: 'pending',
    title: null,
    author: null,
    publishedAt: null,
    rawHtml: null,
    normalizedMarkdown: null,
    readableText: null,
    rawPayload: null,
    httpStatus: null,
    contentType: null,
    firstSeenAt: now,
    capturedAt: null,
    slackTeamId: input.slackTeamId,
    slackChannelId: input.slackChannelId,
    slackChannelName: input.slackChannelName ?? null,
    slackUserId: input.slackUserId ?? null,
    slackMessageTs: input.slackMessageTs,
    slackPermalink: input.slackPermalink ?? null,
    errorCode: null,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
  };
}

function createFakeLinksRepository(seed: InsertPendingLinkInput[] = []) {
  const inserted = new Map<string, LinkRecord>();

  for (const [index, input] of seed.entries()) {
    inserted.set(input.canonicalUrl, createLinkRecord(index + 1, input));
  }

  return {
    inserted,
    async insertPendingLink(input: InsertPendingLinkInput): Promise<LinkRecord> {
      const existing = inserted.get(input.canonicalUrl);

      if (existing) {
        return existing;
      }

      const created = createLinkRecord(inserted.size + 1, input);
      inserted.set(input.canonicalUrl, created);

      return created;
    },
  };
}

function createFakeCursorsRepository(
  seed: Record<string, Partial<ChannelCursorRecord>> = {},
) {
  const store = new Map<string, ChannelCursorRecord>();
  const now = new Date('2026-04-05T12:00:00.000Z');

  for (const [channelId, partial] of Object.entries(seed)) {
    store.set(channelId, {
      id: store.size + 1,
      slackTeamId: partial.slackTeamId ?? 'T123',
      slackChannelId: channelId,
      slackChannelName: partial.slackChannelName ?? 'general',
      channelType: partial.channelType ?? 'public_channel',
      backfillStartedAt: partial.backfillStartedAt ?? null,
      backfillCompletedAt: partial.backfillCompletedAt ?? null,
      lastScannedMessageTs: partial.lastScannedMessageTs ?? null,
      lastSuccessfulPollAt: partial.lastSuccessfulPollAt ?? null,
      lastErrorAt: partial.lastErrorAt ?? null,
      lastErrorMessage: partial.lastErrorMessage ?? null,
      createdAt: partial.createdAt ?? now,
      updatedAt: partial.updatedAt ?? now,
    });
  }

  function upsert(input: UpsertChannelCursorInput): ChannelCursorRecord {
    const existing = store.get(input.slackChannelId);

    if (existing) {
      const updated: ChannelCursorRecord = {
        ...existing,
        slackTeamId: input.slackTeamId,
        slackChannelName: input.slackChannelName ?? existing.slackChannelName,
        channelType: input.channelType,
        updatedAt: now,
      };
      store.set(input.slackChannelId, updated);
      return updated;
    }

    const created: ChannelCursorRecord = {
      id: store.size + 1,
      slackTeamId: input.slackTeamId,
      slackChannelId: input.slackChannelId,
      slackChannelName: input.slackChannelName ?? null,
      channelType: input.channelType,
      backfillStartedAt: null,
      backfillCompletedAt: null,
      lastScannedMessageTs: null,
      lastSuccessfulPollAt: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    store.set(input.slackChannelId, created);
    return created;
  }

  return {
    store,
    async upsertChannelCursor(input: UpsertChannelCursorInput): Promise<ChannelCursorRecord> {
      return upsert(input);
    },
    async markBackfillStarted(channelId: string, at: Date): Promise<ChannelCursorRecord> {
      const existing = store.get(channelId);

      if (!existing) {
        throw new Error(`missing cursor ${channelId}`);
      }

      const updated = { ...existing, backfillStartedAt: at, updatedAt: at };
      store.set(channelId, updated);
      return updated;
    },
    async markBackfillCompleted(
      channelId: string,
      at: Date,
      lastScannedMessageTs: string,
    ): Promise<ChannelCursorRecord> {
      const existing = store.get(channelId);

      if (!existing) {
        throw new Error(`missing cursor ${channelId}`);
      }

      const updated = {
        ...existing,
        backfillCompletedAt: at,
        lastScannedMessageTs,
        updatedAt: at,
      };
      store.set(channelId, updated);
      return updated;
    },
    async markPollSuccess(
      channelId: string,
      lastScannedMessageTs: string,
      at: Date,
    ): Promise<ChannelCursorRecord> {
      const existing = store.get(channelId);

      if (!existing) {
        throw new Error(`missing cursor ${channelId}`);
      }

      const updated = {
        ...existing,
        lastScannedMessageTs,
        lastSuccessfulPollAt: at,
        updatedAt: at,
      };
      store.set(channelId, updated);
      return updated;
    },
    async markPollFailure(
      channelId: string,
      message: string,
      at: Date,
    ): Promise<ChannelCursorRecord> {
      const existing = store.get(channelId);

      if (!existing) {
        throw new Error(`missing cursor ${channelId}`);
      }

      const updated = {
        ...existing,
        lastErrorMessage: message,
        lastErrorAt: at,
        updatedAt: at,
      };
      store.set(channelId, updated);
      return updated;
    },
  };
}

function createFakeSlackApi(
  conversations: SlackConversation[],
  historyByChannel: Record<string, SlackHistoryPage[]>,
) {
  const historyInputs: FetchHistoryInput[] = [];

  const slack: SlackApi = {
    async listConversations(): Promise<SlackConversation[]> {
      return conversations;
    },
    async fetchConversationHistory(input: FetchHistoryInput): Promise<SlackHistoryPage> {
      historyInputs.push(input);

      const pages = historyByChannel[input.channelId] ?? [];
      const page = pages.shift();

      if (!page) {
        return { messages: [], nextCursor: null };
      }

      return page;
    },
    async getPermalink(channelId: string, messageTs: string): Promise<string> {
      return `https://slack.test/archives/${channelId}/p${messageTs.replace('.', '')}`;
    },
  };

  return { historyInputs, slack };
}

describe('slack poller', () => {
  it('backfill creates cursor rows and inserts canonical pending links', async () => {
    const links = createFakeLinksRepository();
    const cursors = createFakeCursorsRepository();
    const { slack } = createFakeSlackApi(
      [{ id: 'C123', name: 'general', type: 'public_channel' }],
      {
        C123: [
          {
            messages: [
              {
                ts: '1712345678.123456',
                text: 'Story https://example.com/story?utm_source=slack',
                user: 'U123',
              },
              {
                ts: '1712345679.123456',
                user: 'U456',
                blocks: [
                  {
                    type: 'rich_text',
                    elements: [
                      {
                        type: 'rich_text_section',
                        elements: [
                          { type: 'text', text: 'Tweet shared in blocks' },
                          {
                            type: 'link',
                            url: 'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
            nextCursor: null,
          },
        ],
      },
    );

    await runBackfill({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      backfillDays: 30,
      now: () => new Date('2026-04-05T12:00:00.000Z'),
    });

    expect([...links.inserted.keys()]).toEqual([
      'https://example.com/story',
      'https://x.com/OpenAI/status/1234567890?s=20',
    ]);
    expect(cursors.store.get('C123')?.backfillStartedAt?.toISOString()).toBe(
      '2026-04-05T12:00:00.000Z',
    );
    expect(cursors.store.get('C123')?.backfillCompletedAt?.toISOString()).toBe(
      '2026-04-05T12:00:00.000Z',
    );
    expect(cursors.store.get('C123')?.lastScannedMessageTs).toBe('1712345679.123456');
  });

  it('incremental polling uses the channel cursor and does not create duplicate pending links', async () => {
    const links = createFakeLinksRepository([
      {
        url: 'https://example.com/story',
        canonicalUrl: 'https://example.com/story',
        domain: 'example.com',
        adapter: 'generic',
        slackTeamId: 'T123',
        slackChannelId: 'C123',
        slackChannelName: 'general',
        slackUserId: 'U123',
        slackMessageTs: '1712345678.123456',
        slackPermalink: 'https://slack.test/archives/C123/p1712345678123456',
      },
    ]);
    const cursors = createFakeCursorsRepository({
      C123: {
        slackTeamId: 'T123',
        slackChannelName: 'general',
        channelType: 'public_channel',
        backfillCompletedAt: new Date('2026-04-04T12:00:00.000Z'),
        lastScannedMessageTs: '1712345680.000000',
      },
    });
    const { historyInputs, slack } = createFakeSlackApi(
      [{ id: 'C123', name: 'general', type: 'public_channel' }],
      {
        C123: [
          {
            messages: [
              {
                ts: '1712345681.000000',
                text: 'Duplicate https://example.com/story?utm_campaign=followup',
                user: 'U456',
              },
              {
                ts: '1712345682.000000',
                text: 'New PR <https://github.com/openai/openai/pull/1?utm_source=slack|OpenAI PR>',
                user: 'U789',
              },
            ],
            nextCursor: null,
          },
        ],
      },
    );

    await runIncrementalPoll({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
    });

    expect(historyInputs).toEqual([{ channelId: 'C123', oldest: '1712345680.000000' }]);
    expect([...links.inserted.keys()]).toEqual([
      'https://example.com/story',
      'https://github.com/openai/openai/pull/1',
    ]);
    expect(cursors.store.get('C123')?.lastScannedMessageTs).toBe('1712345682.000000');
    expect(cursors.store.get('C123')?.lastSuccessfulPollAt?.toISOString()).toBe(
      '2026-04-05T12:10:00.000Z',
    );
  });

  it('advances a quiet backfill to the run time so incremental polling does not reuse the backfill oldest cursor', async () => {
    const runAt = new Date('2026-04-05T12:00:00.000Z');
    const quietCursorTs = (runAt.getTime() / 1_000).toFixed(6);
    const links = createFakeLinksRepository();
    const cursors = createFakeCursorsRepository();
    const { historyInputs, slack } = createFakeSlackApi(
      [{ id: 'C123', name: 'general', type: 'public_channel' }],
      {
        C123: [
          { messages: [], nextCursor: null },
          { messages: [], nextCursor: null },
        ],
      },
    );

    await runBackfill({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      backfillDays: 30,
      now: () => runAt,
    });

    await runIncrementalPoll({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
    });

    expect(cursors.store.get('C123')?.lastScannedMessageTs).toBe(quietCursorTs);
    expect(historyInputs[1]).toEqual({ channelId: 'C123', oldest: quietCursorTs });
  });

  it('records not_in_channel on one channel and continues polling the rest', async () => {
    const links = createFakeLinksRepository();
    const cursors = createFakeCursorsRepository({
      C111: {
        slackTeamId: 'T123',
        slackChannelName: 'blocked-channel',
        channelType: 'public_channel',
      },
      C222: {
        slackTeamId: 'T123',
        slackChannelName: 'general',
        channelType: 'public_channel',
      },
    });
    const slack: SlackApi = {
      async listConversations(): Promise<SlackConversation[]> {
        return [
          { id: 'C111', name: 'blocked-channel', type: 'public_channel' },
          { id: 'C222', name: 'general', type: 'public_channel' },
        ];
      },
      async fetchConversationHistory(input: FetchHistoryInput): Promise<SlackHistoryPage> {
        if (input.channelId === 'C111') {
          throw new Error('An API error occurred: not_in_channel');
        }

        return {
          messages: [
            {
              ts: '1712345682.000000',
              text: 'New PR <https://github.com/openai/openai/pull/1?utm_source=slack|OpenAI PR>',
              user: 'U789',
            },
          ],
          nextCursor: null,
        };
      },
      async getPermalink(channelId: string, messageTs: string): Promise<string> {
        return `https://slack.test/archives/${channelId}/p${messageTs.replace('.', '')}`;
      },
    };

    await runIncrementalPoll({
      slack,
      links,
      cursors,
      slackTeamId: 'T123',
      now: () => new Date('2026-04-05T12:10:00.000Z'),
    });

    expect(cursors.store.get('C111')?.lastErrorMessage).toBe('An API error occurred: not_in_channel');
    expect(cursors.store.get('C222')?.lastScannedMessageTs).toBe('1712345682.000000');
    expect([...links.inserted.keys()]).toEqual(['https://github.com/openai/openai/pull/1']);
  });
});
