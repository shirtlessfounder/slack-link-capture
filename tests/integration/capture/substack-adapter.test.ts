import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { captureSubstackUrl } from '../../../src/capture/adapters/substack-adapter';

const fixturePath = fileURLToPath(new URL('../../fixtures/html/substack-post.html', import.meta.url));
const substackHtml = readFileSync(fixturePath, 'utf8');

describe('captureSubstackUrl', () => {
  it('extracts title, author, body, and publish time from public post html', async () => {
    const result = await captureSubstackUrl('https://example.substack.com/p/adapters-at-dawn', {
      fetcher: async () => ({
        finalUrl: 'https://example.substack.com/p/adapters-at-dawn',
        httpStatus: 200,
        contentType: 'text/html; charset=utf-8',
        body: substackHtml,
      }),
    });

    expect(result.adapter).toBe('substack');
    expect(result.title).toBe('Adapters at Dawn');
    expect(result.author).toBe('Ada Lovelace');
    expect(result.publishedAt?.toISOString()).toBe('2026-01-15T12:30:00.000Z');
    expect(result.rawHtml).toContain('<article class="post">');
    expect(result.rawPayload).toMatchObject({
      publication: 'Example Engineering',
    });
    expect(result.readableText).toContain('Public adapters need predictable parsing.');
    expect(result.normalizedMarkdown).toContain('# Adapters at Dawn');
    expect(result.normalizedMarkdown).toContain(
      'Tests should drive the structure before the implementation lands.',
    );
  });
});
