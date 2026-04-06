import { createRequire } from 'node:module';

import { Readability } from '@mozilla/readability';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => {
    window: {
      document: unknown;
    };
  };
};

export interface ReadableContent {
  title: string | null;
  byline: string | null;
  contentHtml: string | null;
  textContent: string | null;
}

export interface ReadabilityFallback {
  title: string | null;
  bodyText: string | null;
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

export function extractReadableContent(html: string, url: string): ReadableContent | null {
  const dom = new JSDOM(html, { url });
  const article = new Readability(
    dom.window.document as ConstructorParameters<typeof Readability>[0],
  ).parse();

  if (article === null) {
    return null;
  }

  return {
    title: normalizeText(article.title),
    byline: normalizeText(article.byline),
    contentHtml:
      typeof article.content === 'string' && article.content.trim().length > 0
        ? article.content
        : null,
    textContent: normalizeText(article.textContent),
  };
}

export function extractDocumentFallback(html: string, url: string): ReadabilityFallback {
  const dom = new JSDOM(html, { url });
  const document = dom.window.document as {
    title?: string;
    body?: {
      textContent?: string | null;
    } | null;
  };
  const title = normalizeText(document.title);
  const bodyText = normalizeText(document.body?.textContent ?? null);

  return {
    title,
    bodyText,
  };
}
