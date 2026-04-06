import pLimit from 'p-limit';

import type { ChannelCursorRecord, UpsertChannelCursorInput } from '../db/repositories/cursors-repository';
import type { InsertPendingLinkInput } from '../db/repositories/links-repository';
import { canonicalizeUrl } from '../capture/canonicalize';
import { extractUrlsFromSlackMessage } from './url-extractor';
import type { SlackApi, SlackConversation, SlackMessage } from './types';

type LinksRepository = {
  insertPendingLink(input: InsertPendingLinkInput): Promise<unknown>;
};

type CursorsRepository = {
  upsertChannelCursor(input: UpsertChannelCursorInput): Promise<ChannelCursorRecord>;
  markBackfillStarted(channelId: string, at: Date): Promise<ChannelCursorRecord>;
  markBackfillCompleted(
    channelId: string,
    at: Date,
    lastScannedMessageTs: string,
  ): Promise<ChannelCursorRecord>;
  markPollSuccess(
    channelId: string,
    lastScannedMessageTs: string,
    at: Date,
  ): Promise<ChannelCursorRecord>;
  markPollFailure(channelId: string, message: string, at: Date): Promise<ChannelCursorRecord>;
};

type PollerDependencies = {
  slack: SlackApi;
  links: LinksRepository;
  cursors: CursorsRepository;
  slackTeamId: string;
  now?: () => Date;
  channelConcurrency?: number;
};

type BackfillInput = PollerDependencies & {
  backfillDays: number;
};

type ProcessConversationInput = {
  slack: SlackApi;
  links: LinksRepository;
  cursors: CursorsRepository;
  slackTeamId: string;
  conversation: SlackConversation;
  cursor: ChannelCursorRecord;
  runAt: Date;
  oldest?: string;
  completeBackfill: boolean;
};

function compareSlackTimestamp(left: string, right: string): number {
  return Number.parseFloat(left) - Number.parseFloat(right);
}

function isNotInChannelError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('not_in_channel');
}

function maxSlackTimestamp(current: string | null, next: string): string {
  if (current === null) {
    return next;
  }

  return compareSlackTimestamp(current, next) >= 0 ? current : next;
}

function toSlackTimestamp(date: Date): string {
  return (date.getTime() / 1_000).toFixed(6);
}

function inferAdapter(hostname: string, pathname: string): string {
  if (hostname === 'x.com') {
    return 'x';
  }

  if (hostname === 'github.com') {
    return 'github';
  }

  if (hostname === 'substack.com' || hostname.endsWith('.substack.com')) {
    return 'substack';
  }

  if (pathname.toLowerCase().endsWith('.pdf')) {
    return 'pdf';
  }

  return 'generic';
}

async function processMessageUrls(input: {
  slack: SlackApi;
  links: LinksRepository;
  slackTeamId: string;
  channelId: string;
  channelName: string | null;
  message: SlackMessage;
}): Promise<void> {
  const urls = extractUrlsFromSlackMessage(input.message);

  if (urls.length === 0) {
    return;
  }

  const permalink = await input.slack.getPermalink(input.channelId, input.message.ts);

  for (const url of urls) {
    const canonicalized = canonicalizeUrl(url);

    await input.links.insertPendingLink({
      url,
      canonicalUrl: canonicalized.canonicalUrl,
      domain: canonicalized.hostname,
      adapter: inferAdapter(canonicalized.hostname, canonicalized.pathname),
      slackTeamId: input.slackTeamId,
      slackChannelId: input.channelId,
      slackChannelName: input.channelName,
      slackUserId: input.message.user ?? null,
      slackMessageTs: input.message.ts,
      slackPermalink: permalink,
    });
  }
}

async function processConversation(input: ProcessConversationInput): Promise<void> {
  const { conversation, cursor, cursors, runAt } = input;

  if (input.completeBackfill) {
    if (cursor.backfillCompletedAt) {
      return;
    }

    await cursors.markBackfillStarted(conversation.id, runAt);
  }

  let historyCursor: string | undefined;
  let latestMessageTs = cursor.lastScannedMessageTs;

  do {
    const historyInput: {
      channelId: string;
      oldest?: string;
      cursor?: string;
    } = {
      channelId: conversation.id,
    };

    if (input.oldest) {
      historyInput.oldest = input.oldest;
    }

    if (historyCursor) {
      historyInput.cursor = historyCursor;
    }

    const page = await input.slack.fetchConversationHistory(historyInput);

    for (const message of page.messages) {
      latestMessageTs = maxSlackTimestamp(latestMessageTs, message.ts);
      await processMessageUrls({
        slack: input.slack,
        links: input.links,
        slackTeamId: input.slackTeamId,
        channelId: conversation.id,
        channelName: conversation.name,
        message,
      });
    }

    historyCursor = page.nextCursor ?? undefined;
  } while (historyCursor);

  const finalTs = latestMessageTs ?? toSlackTimestamp(runAt);

  if (input.completeBackfill) {
    await cursors.markBackfillCompleted(conversation.id, runAt, finalTs);
    return;
  }

  await cursors.markPollSuccess(conversation.id, finalTs, runAt);
}

async function runPoller(
  input: PollerDependencies & {
    oldestByConversation: (cursor: ChannelCursorRecord) => string | undefined;
    completeBackfill: boolean;
  },
): Promise<void> {
  const conversations = await input.slack.listConversations();
  const limit = pLimit(input.channelConcurrency ?? 3);
  const runAt = input.now?.() ?? new Date();

  await Promise.all(
    conversations.map((conversation) =>
      limit(async () => {
        const cursor = await input.cursors.upsertChannelCursor({
          slackTeamId: input.slackTeamId,
          slackChannelId: conversation.id,
          slackChannelName: conversation.name,
          channelType: conversation.type,
        });

        try {
          const oldest = input.oldestByConversation(cursor);
          const processConversationInput: ProcessConversationInput = {
            slack: input.slack,
            links: input.links,
            cursors: input.cursors,
            slackTeamId: input.slackTeamId,
            conversation,
            cursor,
            runAt,
            completeBackfill: input.completeBackfill,
          };

          if (oldest) {
            processConversationInput.oldest = oldest;
          }

          await processConversation(processConversationInput);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await input.cursors.markPollFailure(conversation.id, message, runAt);

          if (isNotInChannelError(error)) {
            return;
          }

          throw error;
        }
      }),
    ),
  );
}

export async function runBackfill(input: BackfillInput): Promise<void> {
  const runAt = input.now?.() ?? new Date();
  const oldest = toSlackTimestamp(new Date(runAt.getTime() - input.backfillDays * 24 * 60 * 60 * 1_000));

  await runPoller({
    ...input,
    now: () => runAt,
    completeBackfill: true,
    oldestByConversation: () => oldest,
  });
}

export async function runIncrementalPoll(input: PollerDependencies): Promise<void> {
  await runPoller({
    ...input,
    completeBackfill: false,
    oldestByConversation: (cursor) => cursor.lastScannedMessageTs ?? undefined,
  });
}
