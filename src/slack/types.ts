export type SlackConversationType = 'public_channel' | 'private_channel' | 'mpim';

export type SlackConversation = {
  id: string;
  name: string | null;
  type: SlackConversationType;
};

export type SlackMessage = {
  ts: string;
  text?: string | null;
  user?: string | null;
  subtype?: string | null;
  threadTs?: string | null;
};

export type FetchHistoryInput = {
  channelId: string;
  oldest?: string;
  cursor?: string;
};

export type SlackHistoryPage = {
  messages: SlackMessage[];
  nextCursor: string | null;
};

export interface SlackApi {
  listConversations(): Promise<SlackConversation[]>;
  fetchConversationHistory(input: FetchHistoryInput): Promise<SlackHistoryPage>;
  getPermalink(channelId: string, messageTs: string): Promise<string | null>;
}
