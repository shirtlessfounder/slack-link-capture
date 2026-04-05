import { createRequire } from 'node:module';

import { captureGenericUrl, type GenericCaptureOptions } from './generic-adapter';
import type { CaptureResult } from '../types';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => {
    window: {
      document: DocumentLike;
    };
  };
};

interface ElementLike {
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

function parsePublishedAt(value: string | null): Date | null {
  if (value === null) {
    return null;
  }

  const publishedAt = new Date(value);
  return Number.isNaN(publishedAt.valueOf()) ? null : publishedAt;
}

function extractSubstackMetadata(html: string, url: string): {
  title: string | null;
  author: string | null;
  publishedAt: Date | null;
} {
  const dom = new JSDOM(html, { url });
  const document = dom.window.document;
  const title =
    queryText(document, ['h1.post-title']) ??
    queryAttribute(document, ['meta[property="og:title"]'], 'content') ??
    normalizeText(document.title);
  const author =
    queryText(document, ['.pencraft-author-name', '[rel="author"]']) ??
    queryAttribute(document, ['meta[name="author"]'], 'content');
  const publishedAt = parsePublishedAt(
    queryAttribute(document, ['time[datetime]'], 'datetime') ??
      queryAttribute(document, ['meta[property="article:published_time"]'], 'content'),
  );

  return {
    title,
    author,
    publishedAt,
  };
}

export async function captureSubstackUrl(
  url: string,
  options: GenericCaptureOptions = {},
): Promise<CaptureResult> {
  const result = await captureGenericUrl(url, options);

  if (result.rawHtml === null) {
    return {
      ...result,
      adapter: 'substack',
    };
  }

  const metadata = extractSubstackMetadata(result.rawHtml, result.finalUrl);

  return {
    ...result,
    adapter: 'substack',
    title: metadata.title ?? result.title,
    author: metadata.author ?? result.author,
    publishedAt: metadata.publishedAt ?? result.publishedAt,
  };
}
