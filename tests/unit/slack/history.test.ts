import { describe, expect, it } from 'vitest';

import { fetchConversationHistory } from '../../../src/slack/history';

describe('fetchConversationHistory', () => {
  it('joins a public channel and retries once when history returns not_in_channel', async () => {
    let historyCallCount = 0;
    const joinedChannels: string[] = [];

    const client = {
      conversations: {
        async history(): Promise<unknown> {
          historyCallCount += 1;

          if (historyCallCount === 1) {
            throw new Error('An API error occurred: not_in_channel');
          }

          return {
            ok: true,
            messages: [
              {
                ts: '1712345678.123456',
                text: 'Story https://example.com/story',
                user: 'U123',
              },
            ],
          };
        },
        async join(input: { channel: string }): Promise<unknown> {
          joinedChannels.push(input.channel);
          return { ok: true };
        },
      },
    };

    const result = await fetchConversationHistory(client as never, {
      channelId: 'C123',
    });

    expect(joinedChannels).toEqual(['C123']);
    expect(historyCallCount).toBe(2);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.ts).toBe('1712345678.123456');
  });
});
