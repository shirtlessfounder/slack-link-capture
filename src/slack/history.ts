import type { WebClient } from '@slack/web-api';

import type {
  FetchHistoryInput,
  SlackHistoryPage,
  SlackMessage,
  SlackStructuredObject,
  SlackStructuredValue,
} from './types';

type RawSlackMessage = {
  ts?: string;
  text?: string;
  user?: string;
  subtype?: string;
  thread_ts?: string;
  bot_id?: string;
  blocks?: unknown;
  attachments?: unknown;
};

type ConversationsHistoryResponse = {
  ok?: boolean;
  error?: string;
  messages?: RawSlackMessage[];
  response_metadata?: {
    next_cursor?: string;
  };
};

type ConversationsJoinResponse = {
  ok?: boolean;
  error?: string;
};

function compareSlackTimestamp(left: string, right: string): number {
  return Number.parseFloat(left) - Number.parseFloat(right);
}

function isNotInChannelError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('not_in_channel');
}

function normalizeStructuredValue(value: unknown): SlackStructuredValue | undefined {
  if (value === null) {
    return null;
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .map((entry) => normalizeStructuredValue(entry))
      .filter((entry): entry is SlackStructuredValue => entry !== undefined);
  }

  if (typeof value !== 'object') {
    return undefined;
  }

  const normalizedEntries = Object.entries(value).flatMap(([key, entry]) => {
    const normalizedEntry = normalizeStructuredValue(entry);

    return normalizedEntry === undefined ? [] : [[key, normalizedEntry] as const];
  });

  return Object.fromEntries(normalizedEntries);
}

function normalizeStructuredObjects(value: unknown): SlackStructuredObject[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const normalized = value.flatMap((entry) => {
    const normalizedEntry = normalizeStructuredValue(entry);

    if (
      normalizedEntry === undefined ||
      normalizedEntry === null ||
      Array.isArray(normalizedEntry) ||
      typeof normalizedEntry !== 'object'
    ) {
      return [];
    }

    return [normalizedEntry];
  });

  return normalized.length > 0 ? normalized : null;
}

function hasStructuredContent(message: RawSlackMessage): boolean {
  return Array.isArray(message.blocks) && message.blocks.length > 0
    || Array.isArray(message.attachments) && message.attachments.length > 0;
}

function isSkippableMessage(message: RawSlackMessage): boolean {
  if (!message.ts) {
    return true;
  }

  if (message.bot_id) {
    return true;
  }

  if (!message.text && !hasStructuredContent(message)) {
    return true;
  }

  return message.subtype !== undefined && message.subtype !== null && message.subtype !== '';
}

function mapMessage(message: RawSlackMessage): SlackMessage | null {
  if (isSkippableMessage(message)) {
    return null;
  }

  const mapped: SlackMessage = {
    ts: message.ts ?? '',
    text: message.text ?? null,
    user: message.user ?? null,
    subtype: message.subtype ?? null,
    threadTs: message.thread_ts ?? null,
  };

  const blocks = normalizeStructuredObjects(message.blocks);
  const attachments = normalizeStructuredObjects(message.attachments);

  if (blocks) {
    mapped.blocks = blocks;
  }

  if (attachments) {
    mapped.attachments = attachments;
  }

  return mapped;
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

  let response: ConversationsHistoryResponse;

  try {
    response = (await client.conversations.history(args)) as ConversationsHistoryResponse;
  } catch (error) {
    if (!isNotInChannelError(error)) {
      throw error;
    }

    const joinResponse = (await client.conversations.join({
      channel: input.channelId,
    })) as ConversationsJoinResponse;

    if (joinResponse.ok === false) {
      throw new Error(
        `slack conversations.join failed: ${joinResponse.error ?? 'unknown error'}`,
      );
    }

    response = (await client.conversations.history(args)) as ConversationsHistoryResponse;
  }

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
