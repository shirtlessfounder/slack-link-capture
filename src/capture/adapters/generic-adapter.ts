import { convertHtmlToMarkdown } from '../markdown';
import { extractDocumentFallback, extractReadableContent } from '../readability';
import { fetchTextResource, type FetchTextOptions } from '../http/fetch';
import type { CaptureResult } from '../types';

export interface GenericCaptureOptions extends FetchTextOptions {
  fetcher?: typeof fetchTextResource;
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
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

export async function captureGenericUrl(
  url: string,
  options: GenericCaptureOptions = {},
): Promise<CaptureResult> {
  const fetcher = options.fetcher ?? fetchTextResource;
  const response = await fetcher(url, options);
  const rawHtml = response.body;
  const readable = extractReadableContent(rawHtml, response.finalUrl);
  const fallback = extractDocumentFallback(rawHtml, response.finalUrl);
  const title = readable?.title ?? fallback.title;
  const readableText = normalizeText(readable?.textContent ?? fallback.bodyText);

  return {
    adapter: 'generic',
    finalUrl: response.finalUrl,
    httpStatus: response.httpStatus,
    contentType: response.contentType,
    title,
    author: readable?.byline ?? null,
    publishedAt: null,
    rawHtml,
    normalizedMarkdown: buildMarkdown(title, readable?.contentHtml ?? null, readableText),
    readableText,
    rawPayload: null,
    media: [],
  };
}
