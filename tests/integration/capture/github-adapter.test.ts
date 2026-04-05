import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { captureGitHubUrl } from '../../../src/capture/adapters/github-adapter';

const fixturePath = fileURLToPath(new URL('../../fixtures/html/github-pr.html', import.meta.url));
const githubPrHtml = readFileSync(fixturePath, 'utf8');

describe('captureGitHubUrl', () => {
  it('extracts structured pull request content from github html', async () => {
    const result = await captureGitHubUrl(
      'https://github.com/example/slack-link-capture/pull/42',
      {
        fetcher: async () => ({
          finalUrl: 'https://github.com/example/slack-link-capture/pull/42',
          httpStatus: 200,
          contentType: 'text/html; charset=utf-8',
          body: githubPrHtml,
        }),
      },
    );

    expect(result.adapter).toBe('github');
    expect(result.title).toBe('Improve capture adapters');
    expect(result.author).toBe('octocat');
    expect(result.rawHtml).toContain('timeline-comment');
    expect(result.readableText).toContain('This PR adds public capture adapters');
    expect(result.normalizedMarkdown).toContain('# Improve capture adapters');
    expect(result.normalizedMarkdown).toContain('Preserve raw HTML for auditability.');
    expect(result.normalizedMarkdown).toContain(
      'Prefer structured extraction before readability fallback.',
    );
  });
});
