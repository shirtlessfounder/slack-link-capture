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

function extractPublication(document: DocumentLike, title: string | null): string | null {
  const publication =
    queryAttribute(document, ['meta[property="og:site_name"]', 'meta[name="application-name"]'], 'content') ??
    queryText(document, ['.publication-name', '.navbar__site-name']);

  if (publication !== null) {
    return publication;
  }

  const documentTitle = normalizeText(document.title);

  if (documentTitle === null) {
    return null;
  }

  const segments = documentTitle
    .split('|')
    .map((segment) => normalizeText(segment))
    .filter((segment): segment is string => segment !== null);

  if (segments.length < 2) {
    return null;
  }

  if (title !== null && segments[0] === title) {
    return segments[1] ?? null;
  }

  return segments[segments.length - 1] ?? null;
}

function extractSubstackMetadata(html: string, url: string): {
  publication: string | null;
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
  const publication = extractPublication(document, title);
  const publishedAt = parsePublishedAt(
    queryAttribute(document, ['time[datetime]'], 'datetime') ??
      queryAttribute(document, ['meta[property="article:published_time"]'], 'content'),
  );

  return {
    publication,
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
  const rawPayload =
    metadata.publication === null
      ? result.rawPayload
      : {
          ...(result.rawPayload ?? {}),
          publication: metadata.publication,
        };

  return {
    ...result,
    adapter: 'substack',
    title: metadata.title ?? result.title,
    author: metadata.author ?? result.author,
    publishedAt: metadata.publishedAt ?? result.publishedAt,
    rawPayload,
  };
}
