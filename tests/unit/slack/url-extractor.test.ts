import { describe, expect, it } from 'vitest';

import { extractUrlsFromSlackMessage } from '../../../src/slack/url-extractor';

describe('extractUrlsFromSlackMessage', () => {
  it('extracts plain urls and slack markup urls in message order', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      text: [
        'Plain https://x.com/user/status/123?s=20 and',
        '<https://example.com/story?utm_source=slack|Example Story>',
      ].join(' '),
      user: 'U123',
    });

    expect(urls).toEqual([
      'https://x.com/user/status/123?s=20',
      'https://example.com/story?utm_source=slack',
    ]);
  });

  it('deduplicates repeated urls in a single message', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      text: [
        'Repeat https://example.com/story?utm_source=slack',
        'again https://example.com/story?utm_source=slack',
        'and <https://example.com/story?utm_source=slack|Example Story>',
      ].join(' '),
      user: 'U123',
    });

    expect(urls).toEqual(['https://example.com/story?utm_source=slack']);
  });

  it('extracts urls from structured slack payloads without plain text urls', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      user: 'U123',
      blocks: [
        {
          type: 'rich_text',
          elements: [
            {
              type: 'rich_text_section',
              elements: [
                { type: 'text', text: 'Shared via block payload' },
                {
                  type: 'link',
                  url: 'https://example.com/structured?utm_source=slack',
                },
              ],
            },
          ],
        },
      ],
      attachments: [
        {
          titleLink: 'https://github.com/openai/openai/pull/1?utm_source=slack',
          fallback: 'fallback text without plain url',
        },
      ],
    });

    expect(urls).toEqual([
      'https://example.com/structured?utm_source=slack',
      'https://github.com/openai/openai/pull/1?utm_source=slack',
    ]);
  });

  it('ignores hidden action metadata values while keeping visible structured link fields', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      user: 'U123',
      blocks: [
        {
          type: 'actions',
          elements: [
            {
              type: 'button',
              text: {
                type: 'plain_text',
                text: 'Open item',
              },
              value: 'https://example.com/hidden-action',
              url: 'https://example.com/visible-button?utm_source=slack',
            },
          ],
        },
      ],
      attachments: [
        {
          fallback: 'Attachment summary without plain url',
          titleLink: 'https://github.com/openai/openai/pull/2?utm_source=slack',
        },
      ],
    });

    expect(urls).toEqual([
      'https://example.com/visible-button?utm_source=slack',
      'https://github.com/openai/openai/pull/2?utm_source=slack',
    ]);
  });

  it('ignores mailto links and slack channel mentions', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      text: 'Ping <#C123|general> or <mailto:test@example.com|test@example.com>.',
      user: 'U123',
    });

    expect(urls).toEqual([]);
  });
});
