import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureGenericUrl } from '../../../src/capture/adapters/generic-adapter';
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
    vi.spyOn(readabilityModule, 'extractDocumentFallback').mockReturnValue({
      title: 'Fallback Story',
      bodyText: 'Fallback paragraph one. Fallback paragraph two.',
    });

    const result = await captureGenericUrl('https://example.com/fallback', {
      fetcher: async () => ({
        finalUrl: 'https://example.com/fallback',
        httpStatus: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Fallback Story</title></head><body>ignored</body></html>',
      }),
    });

    expect(result.title).toBe('Fallback Story');
    expect(result.readableText).toContain('Fallback paragraph one.');
    expect(result.normalizedMarkdown).toContain('# Fallback Story');
    expect(result.normalizedMarkdown).toContain('Fallback paragraph one.');
  });
});
