import { WebClient } from '@slack/web-api';

import { listAccessibleConversations } from './conversations';
import { fetchConversationHistory } from './history';
import type { FetchHistoryInput, SlackApi } from './types';

type GetPermalinkResponse = {
  ok?: boolean;
  error?: string;
  permalink?: string;
};

export async function getMessagePermalink(
  client: WebClient,
  input: { channelId: string; messageTs: string },
): Promise<string | null> {
  const response = (await client.chat.getPermalink({
    channel: input.channelId,
    message_ts: input.messageTs,
  })) as GetPermalinkResponse;

  if (response.ok === false) {
    throw new Error(`slack chat.getPermalink failed: ${response.error ?? 'unknown error'}`);
  }

  return response.permalink ?? null;
}

export function createSlackClient(token: string): SlackApi {
  const client = new WebClient(token);

  return {
    listConversations(): Promise<import('./types').SlackConversation[]> {
      return listAccessibleConversations(client);
    },
    fetchConversationHistory(input: FetchHistoryInput) {
      return fetchConversationHistory(client, input);
    },
    getPermalink(channelId: string, messageTs: string) {
      return getMessagePermalink(client, { channelId, messageTs });
    },
  };
}
