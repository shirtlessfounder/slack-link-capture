import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { capturePdfUrl } from '../../../src/capture/adapters/pdf-adapter';

const fixturePath = fileURLToPath(new URL('../../fixtures/pdf/sample.pdf', import.meta.url));
const samplePdf = readFileSync(fixturePath);

describe('capturePdfUrl', () => {
  it('extracts text from pdf bytes', async () => {
    const result = await capturePdfUrl('https://example.com/sample.pdf', {
      fetcher: async () => ({
        finalUrl: 'https://example.com/sample.pdf',
        httpStatus: 200,
        contentType: 'application/pdf',
        body: samplePdf,
      }),
    });

    expect(result.adapter).toBe('pdf');
    expect(result.rawHtml).toBeNull();
    expect(result.title).toBeNull();
    expect(result.author).toBeNull();
    expect(result.rawPayload).toMatchObject({
      sourceUrl: 'https://example.com/sample.pdf',
      finalUrl: 'https://example.com/sample.pdf',
      contentType: 'application/pdf',
      byteLength: samplePdf.byteLength,
    });
    expect(result.normalizedMarkdown).toContain('Sample PDF fixture text.');
    expect(result.readableText).toContain('Second line for extraction.');
  });
});
