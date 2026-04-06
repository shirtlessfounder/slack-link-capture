import { createRequire } from 'node:module';

import { convertHtmlToMarkdown } from '../markdown';
import type { CaptureResult } from '../types';
import { captureGenericUrl, type GenericCaptureOptions } from './generic-adapter';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => {
    window: {
      document: DocumentLike;
    };
  };
};

interface ElementLike {
  innerHTML?: string;
  textContent?: string | null;
  getAttribute: (name: string) => string | null;
}

interface DocumentLike {
  title?: string;
  querySelector: (selector: string) => ElementLike | null;
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

function queryText(document: DocumentLike, selectors: string[]): string | null {
  for (const selector of selectors) {
    const value = normalizeText(document.querySelector(selector)?.textContent);

    if (value !== null) {
      return value;
    }
  }

  return null;
}

function queryAttribute(
  document: DocumentLike,
  selectors: string[],
  attributeName: string,
): string | null {
  for (const selector of selectors) {
    const value = normalizeText(document.querySelector(selector)?.getAttribute(attributeName));

    if (value !== null) {
      return value;
    }
  }

  return null;
}

function queryElement(document: DocumentLike, selectors: string[]): ElementLike | null {
  for (const selector of selectors) {
    const element = document.querySelector(selector);

    if (element !== null) {
      return element;
    }
  }

  return null;
}

function buildMarkdown(
  title: string | null,
  contentHtml: string | null,
  fallbackText: string | null,
): string | null {
  if (contentHtml === null) {
    if (fallbackText === null) {
      return title === null ? null : `# ${title}`;
    }

    return title === null ? fallbackText : `# ${title}\n\n${fallbackText}`;
  }

  const markdown = convertHtmlToMarkdown(contentHtml);

  if (title === null) {
    return markdown.length > 0 ? markdown : null;
  }

  if (markdown.length === 0) {
    return `# ${title}`;
  }

  if (markdown.startsWith(`# ${title}`)) {
    return markdown;
  }

  return `# ${title}\n\n${markdown}`;
}

function extractGitHubContent(html: string, url: string): {
  hasStructuredBody: boolean;
  title: string | null;
  author: string | null;
  contentHtml: string | null;
  readableText: string | null;
} {
  const dom = new JSDOM(html, { url });
  const document = dom.window.document;
  const bodyElement = queryElement(document, [
    '.js-comment-body',
    '.comment-body.markdown-body',
    '.commit-desc',
    'article.markdown-body',
  ]);
  const title =
    queryText(document, ['.js-issue-title', '[data-testid="issue-title"]', '.commit-title']) ??
    queryAttribute(document, ['meta[property="og:title"]'], 'content') ??
    normalizeText(document.title);
  const author = queryText(document, [
    '.gh-header-meta .author',
    '.timeline-comment .author',
    '.commit-author',
  ]);

  return {
    hasStructuredBody: bodyElement !== null,
    title,
    author,
    contentHtml: normalizeText(bodyElement?.innerHTML) === null ? null : bodyElement?.innerHTML ?? null,
    readableText: normalizeText(bodyElement?.textContent),
  };
}

export async function captureGitHubUrl(
  url: string,
  options: GenericCaptureOptions = {},
): Promise<CaptureResult> {
  const result = await captureGenericUrl(url, options);

  if (result.rawHtml === null) {
    return {
      ...result,
      adapter: 'github',
    };
  }

  const structured = extractGitHubContent(result.rawHtml, result.finalUrl);
  const title = structured.title ?? result.title;
  const readableText = structured.hasStructuredBody
    ? structured.readableText ?? result.readableText
    : result.readableText;
  const normalizedMarkdown = structured.hasStructuredBody
    ? buildMarkdown(title, structured.contentHtml, readableText) ?? result.normalizedMarkdown
    : result.normalizedMarkdown;

  return {
    ...result,
    adapter: 'github',
    title,
    author: structured.author ?? result.author,
    normalizedMarkdown,
    readableText,
  };
}
