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

  it('ignores mailto links and slack channel mentions', () => {
    const urls = extractUrlsFromSlackMessage({
      ts: '1712345678.123456',
      text: 'Ping <#C123|general> or <mailto:test@example.com|test@example.com>.',
      user: 'U123',
    });

    expect(urls).toEqual([]);
  });
});
