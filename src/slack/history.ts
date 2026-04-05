import type { WebClient } from '@slack/web-api';

import type { FetchHistoryInput, SlackHistoryPage, SlackMessage } from './types';

type RawSlackMessage = {
  ts?: string;
  text?: string;
  user?: string;
  subtype?: string;
  thread_ts?: string;
  bot_id?: string;
};

type ConversationsHistoryResponse = {
  ok?: boolean;
  error?: string;
  messages?: RawSlackMessage[];
  response_metadata?: {
    next_cursor?: string;
  };
};

function compareSlackTimestamp(left: string, right: string): number {
  return Number.parseFloat(left) - Number.parseFloat(right);
}

function isSkippableMessage(message: RawSlackMessage): boolean {
  if (!message.ts || !message.text) {
    return true;
  }

  if (message.bot_id) {
    return true;
  }

  return message.subtype !== undefined && message.subtype !== null && message.subtype !== '';
}

function mapMessage(message: RawSlackMessage): SlackMessage | null {
  if (isSkippableMessage(message)) {
    return null;
  }

  return {
    ts: message.ts ?? '',
    text: message.text ?? null,
    user: message.user ?? null,
    subtype: message.subtype ?? null,
    threadTs: message.thread_ts ?? null,
  };
}

export async function fetchConversationHistory(
  client: WebClient,
  input: FetchHistoryInput,
): Promise<SlackHistoryPage> {
  const args: {
    channel: string;
    oldest?: string;
    cursor?: string;
    inclusive: false;
    limit: number;
  } = {
    channel: input.channelId,
    inclusive: false,
    limit: 200,
  };

  if (input.oldest) {
    args.oldest = input.oldest;
  }

  if (input.cursor) {
    args.cursor = input.cursor;
  }

  const response = (await client.conversations.history(args)) as ConversationsHistoryResponse;

  if (response.ok === false) {
    throw new Error(`slack conversations.history failed: ${response.error ?? 'unknown error'}`);
  }

  const messages = (response.messages ?? [])
    .map(mapMessage)
    .filter((message): message is SlackMessage => message !== null)
    .sort((left, right) => compareSlackTimestamp(left.ts, right.ts));

  return {
    messages,
    nextCursor: response.response_metadata?.next_cursor || null,
  };
}
