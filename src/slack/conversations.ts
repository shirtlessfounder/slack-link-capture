import type { WebClient } from '@slack/web-api';

import type { SlackConversation, SlackConversationType } from './types';

type RawSlackConversation = {
  id?: string;
  name?: string;
  is_channel?: boolean;
  is_private?: boolean;
  is_mpim?: boolean;
  is_archived?: boolean;
};

type ConversationsListResponse = {
  ok?: boolean;
  error?: string;
  channels?: RawSlackConversation[];
  response_metadata?: {
    next_cursor?: string;
  };
};

function getConversationType(
  conversation: RawSlackConversation,
): SlackConversationType | null {
  if (conversation.is_mpim) {
    return 'mpim';
  }

  if (conversation.is_channel && conversation.is_private) {
    return 'private_channel';
  }

  if (conversation.is_channel) {
    return 'public_channel';
  }

  return null;
}

function mapConversation(conversation: RawSlackConversation): SlackConversation | null {
  const type = getConversationType(conversation);

  if (!conversation.id || !type || conversation.is_archived) {
    return null;
  }

  return {
    id: conversation.id,
    name: conversation.name ?? null,
    type,
  };
}

export async function listAccessibleConversations(client: WebClient): Promise<SlackConversation[]> {
  const conversations: SlackConversation[] = [];
  let cursor: string | undefined;

  do {
    const args: {
      types: string;
      exclude_archived: true;
      limit: number;
      cursor?: string;
    } = {
      types: 'public_channel,private_channel,mpim',
      exclude_archived: true,
      limit: 200,
    };

    if (cursor) {
      args.cursor = cursor;
    }

    const response = (await client.conversations.list(args)) as ConversationsListResponse;

    if (response.ok === false) {
      throw new Error(`slack conversations.list failed: ${response.error ?? 'unknown error'}`);
    }

    for (const conversation of response.channels ?? []) {
      const mapped = mapConversation(conversation);

      if (mapped) {
        conversations.push(mapped);
      }
    }

    cursor = response.response_metadata?.next_cursor || undefined;
  } while (cursor);

  return conversations.sort((left, right) => left.id.localeCompare(right.id));
}
