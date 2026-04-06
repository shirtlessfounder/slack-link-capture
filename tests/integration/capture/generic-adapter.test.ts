import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureGenericUrl } from '../../../src/capture/adapters/generic-adapter';
import { fetchTextResource } from '../../../src/capture/http/fetch';
import * as readabilityModule from '../../../src/capture/readability';

const fixturePath = fileURLToPath(
  new URL('../../fixtures/html/article.html', import.meta.url),
);
const articleHtml = readFileSync(fixturePath, 'utf8');

describe('captureGenericUrl', () => {
  const servers: Array<ReturnType<typeof createServer>> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => {
              if (error) {
                reject(error);
                return;
              }

              resolve();
            });
          }),
      ),
    );
    servers.length = 0;
  });

  it('fetches html, extracts readable content, and normalizes markdown', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/story') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(articleHtml);
        return;
      }

      response.writeHead(404);
      response.end();
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    const result = await captureGenericUrl(`http://127.0.0.1:${address.port}/story`);

    expect(result.title).toBe('Example Story');
    expect(result.rawHtml).toContain('<html');
    expect(result.readableText).toContain('First paragraph');
    expect(result.normalizedMarkdown).toContain('# Example Story');
  });

  it('falls back to document title and body text in markdown when readability returns no article', async () => {
    vi.spyOn(readabilityModule, 'extractReadableContent').mockReturnValue(null);

    const result = await captureGenericUrl('https://example.com/fallback', {
      fetcher: async () => ({
        finalUrl: 'https://example.com/fallback',
        httpStatus: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
          <html lang="en">
            <head>
              <title>Fallback Story</title>
            </head>
            <body>
              <main>
                <p>Fallback paragraph one.</p>
                <p>Fallback paragraph two.</p>
              </main>
            </body>
          </html>`,
      }),
    });

    expect(result.title).toBe('Fallback Story');
    expect(result.readableText).toContain('Fallback paragraph one.');
    expect(result.normalizedMarkdown).toContain('# Fallback Story');
    expect(result.normalizedMarkdown).toContain('Fallback paragraph one.');
  });

  it('rejects non-ok html responses instead of treating them as captured content', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/missing') {
        response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<html><body><h1>Not found</h1></body></html>');
        return;
      }

      response.writeHead(500);
      response.end();
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    await expect(
      captureGenericUrl(`http://127.0.0.1:${address.port}/missing`),
    ).rejects.toMatchObject({
      message: `Unexpected HTTP 404 fetching http://127.0.0.1:${address.port}/missing`,
    });
  });
});

describe('fetchTextResource', () => {
  const servers: Array<ReturnType<typeof createServer>> = [];

  afterEach(async () => {
    delete process.env.SCRAPE_USER_AGENT;
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.closeAllConnections();
            server.close((error) => {
              if (error) {
                reject(error);
                return;
              }

              resolve();
            });
          }),
      ),
    );
    servers.length = 0;
  });

  it('follows redirects and returns response metadata while using env user agent', async () => {
    let seenUserAgent: string | undefined;
    const server = createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/final' });
        response.end();
        return;
      }

      if (request.url === '/final') {
        seenUserAgent = request.headers['user-agent'];
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<html><body>redirected</body></html>');
        return;
      }

      response.writeHead(404);
      response.end();
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    process.env.SCRAPE_USER_AGENT = 'env-agent/1.0';

    const result = await fetchTextResource(`http://127.0.0.1:${address.port}/redirect`);

    expect(result.finalUrl).toBe(`http://127.0.0.1:${address.port}/final`);
    expect(result.httpStatus).toBe(200);
    expect(result.contentType).toBe('text/html; charset=utf-8');
    expect(result.body).toContain('redirected');
    expect(seenUserAgent).toBe('env-agent/1.0');
  });

  it('prefers an explicit user agent over the environment variable', async () => {
    let seenUserAgent: string | undefined;
    const server = createServer((request, response) => {
      seenUserAgent = request.headers['user-agent'];
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('ok');
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    process.env.SCRAPE_USER_AGENT = 'env-agent/1.0';

    const result = await fetchTextResource(`http://127.0.0.1:${address.port}/`, {
      userAgent: 'explicit-agent/2.0',
    });

    expect(result.httpStatus).toBe(200);
    expect(result.contentType).toBe('text/plain; charset=utf-8');
    expect(seenUserAgent).toBe('explicit-agent/2.0');
  });

  it('rejects with a stable timeout error when the response hangs', async () => {
    const server = createServer(() => {
      // Intentionally leave the response open so the client-side timeout fires.
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    const url = `http://127.0.0.1:${address.port}/hang`;

    await expect(fetchTextResource(url, { timeoutMs: 25 })).rejects.toMatchObject({
      message: `Timed out fetching ${url} after 25ms`,
    });
  });

  it('rejects with the same stable timeout error when headers arrive but the body stalls', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      response.write('partial');
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('expected tcp server address');
    }

    const url = `http://127.0.0.1:${address.port}/body-stall`;

    await expect(fetchTextResource(url, { timeoutMs: 25 })).rejects.toMatchObject({
      message: `Timed out fetching ${url} after 25ms`,
    });
  });
});
