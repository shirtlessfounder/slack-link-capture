import { afterEach, describe, expect, it } from 'vitest';

import { captureXUrl } from '../../../src/capture/adapters/x-adapter';

const originalBearerToken = process.env.X_BEARER_TOKEN;

afterEach(() => {
  if (originalBearerToken === undefined) {
    delete process.env.X_BEARER_TOKEN;
    return;
  }

  process.env.X_BEARER_TOKEN = originalBearerToken;
});

describe('captureXUrl', () => {
  it('uses the x api bearer token and captures post plus thread text', async () => {
    process.env.X_BEARER_TOKEN = 'x-bearer-token';

    const requests: string[] = [];
    const authorizationHeaders: string[] = [];

    const result = await captureXUrl('https://twitter.com/user/status/123?utm_source=slack', {
      fetch: async (input, init) => {
        const url = String(input);
        requests.push(url);
        authorizationHeaders.push(String(new Headers(init?.headers).get('authorization')));

        if (url.includes('/2/tweets/123?')) {
          return new Response(
            JSON.stringify({
              data: {
                id: '123',
                text: 'tweet text',
                author_id: '42',
                conversation_id: '123',
                created_at: '2026-04-06T12:00:00.000Z',
              },
              includes: {
                users: [
                  {
                    id: '42',
                    name: 'Coder',
                    username: 'user',
                  },
                ],
              },
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          );
        }

        if (url.includes('/2/tweets/search/recent?')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: '123',
                  text: 'tweet text',
                  author_id: '42',
                  conversation_id: '123',
                  created_at: '2026-04-06T12:00:00.000Z',
                },
                {
                  id: '124',
                  text: 'thread reply text',
                  author_id: '42',
                  conversation_id: '123',
                  created_at: '2026-04-06T12:01:00.000Z',
                },
              ],
              includes: {
                users: [
                  {
                    id: '42',
                    name: 'Coder',
                    username: 'user',
                  },
                ],
              },
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          );
        }

        throw new Error(`unexpected request: ${url}`);
      },
    });

    expect(requests).toHaveLength(2);
    expect(authorizationHeaders).toEqual(['Bearer x-bearer-token', 'Bearer x-bearer-token']);
    expect(result.adapter).toBe('x');
    expect(result.finalUrl).toBe('https://x.com/user/status/123');
    expect(result.httpStatus).toBe(200);
    expect(result.contentType).toBe('application/json');
    expect(result.rawHtml).toBeNull();
    expect(result.author).toBe('@user');
    expect(result.publishedAt?.toISOString()).toBe('2026-04-06T12:00:00.000Z');
    expect(result.readableText).toContain('tweet text');
    expect(result.readableText).toContain('thread reply text');
    expect(result.rawPayload).toMatchObject({
      captureMethod: 'x-api',
      postUrl: 'https://x.com/user/status/123',
      sourceUrl: 'https://twitter.com/user/status/123?utm_source=slack',
      postCount: 2,
    });
  });

  it('includes x api errors in thrown failures', async () => {
    process.env.X_BEARER_TOKEN = 'x-bearer-token';

    await expect(
      captureXUrl('https://x.com/user/status/404', {
        fetch: async () =>
          new Response(
            JSON.stringify({
              title: 'Not Found Error',
              detail: 'Could not find tweet with id: 404.',
            }),
            {
              status: 404,
              headers: { 'content-type': 'application/json' },
            },
          ),
      }),
    ).rejects.toThrow(/Could not find tweet with id: 404\./);
  });
});
