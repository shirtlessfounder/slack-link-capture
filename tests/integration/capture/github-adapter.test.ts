import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { captureGitHubUrl } from '../../../src/capture/adapters/github-adapter';
import { captureGenericUrl } from '../../../src/capture/adapters/generic-adapter';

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

  it('preserves generic markdown when no structured github body matches', async () => {
    const fallbackHtml = `<!doctype html>
      <html lang="en">
        <head>
          <title>Readable fallback issue</title>
        </head>
        <body>
          <main>
            <div class="gh-header-show">
              <span class="js-issue-title markdown-title">Readable fallback issue</span>
            </div>
            <div class="gh-header-meta">
              <a class="author Link--primary" href="/octocat">octocat</a>
            </div>
            <article class="readable-body">
              <p>Intro paragraph for readability.</p>
              <h2>Checklist</h2>
              <ul>
                <li>Preserve list structure.</li>
                <li>Do not flatten fallback markdown.</li>
              </ul>
            </article>
          </main>
        </body>
      </html>`;

    const fetcher = async () => ({
      finalUrl: 'https://github.com/example/slack-link-capture/issues/99',
      httpStatus: 200,
      contentType: 'text/html; charset=utf-8',
      body: fallbackHtml,
    });

    const genericResult = await captureGenericUrl(
      'https://github.com/example/slack-link-capture/issues/99',
      { fetcher },
    );
    const githubResult = await captureGitHubUrl(
      'https://github.com/example/slack-link-capture/issues/99',
      { fetcher },
    );

    expect(githubResult.title).toBe('Readable fallback issue');
    expect(githubResult.author).toBe('octocat');
    expect(githubResult.readableText).toBe(genericResult.readableText);
    expect(githubResult.normalizedMarkdown).toBe(genericResult.normalizedMarkdown);
    expect(githubResult.normalizedMarkdown).toContain('## Checklist');
    expect(githubResult.normalizedMarkdown).toMatch(/\n[*-]\s+Preserve list structure\./);
  });

  it('extracts structured commit page content from github html', async () => {
    const commitHtml = `<!doctype html>
      <html lang="en">
        <head>
          <title>Refine public adapter routing · example/slack-link-capture@abc123 · GitHub</title>
        </head>
        <body>
          <main>
            <div class="commit full-commit">
              <h1 class="commit-title">Refine public adapter routing</h1>
              <div class="commit-meta">
                <a class="commit-author user-mention" href="/octocat">octocat</a>
              </div>
              <div class="commit-desc">
                <pre>Preserve content-type PDF routing.

Add resolved URL PDF detection.</pre>
              </div>
            </div>
          </main>
        </body>
      </html>`;

    const result = await captureGitHubUrl(
      'https://github.com/example/slack-link-capture/commit/abc123',
      {
        fetcher: async () => ({
          finalUrl: 'https://github.com/example/slack-link-capture/commit/abc123',
          httpStatus: 200,
          contentType: 'text/html; charset=utf-8',
          body: commitHtml,
        }),
      },
    );

    expect(result.adapter).toBe('github');
    expect(result.title).toBe('Refine public adapter routing');
    expect(result.author).toBe('octocat');
    expect(result.readableText).toContain('Preserve content-type PDF routing.');
    expect(result.normalizedMarkdown).toContain('# Refine public adapter routing');
    expect(result.normalizedMarkdown).toContain('Add resolved URL PDF detection.');
  });
});
