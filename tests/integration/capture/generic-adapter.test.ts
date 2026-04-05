import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { captureGenericUrl } from '../../../src/capture/adapters/generic-adapter';

const fixturePath = fileURLToPath(
  new URL('../../fixtures/html/article.html', import.meta.url),
);
const articleHtml = readFileSync(fixturePath, 'utf8');

describe('captureGenericUrl', () => {
  const servers: Array<ReturnType<typeof createServer>> = [];

  afterEach(async () => {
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
});
