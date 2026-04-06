import { PDFParse } from 'pdf-parse';

import { FetchResourceError, type FetchTextOptions } from '../http/fetch';
import type { CaptureResult } from '../types';

export interface FetchBinaryResult {
  finalUrl: string;
  httpStatus: number;
  contentType: string | null;
  body: Uint8Array;
}

export interface PdfCaptureOptions extends FetchTextOptions {
  fetcher?: typeof fetchBinaryResource;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_USER_AGENT = 'slack-link-capture/1.0';

function isTimeoutError(error: unknown): error is Error {
  return error instanceof Error && error.name === 'TimeoutError';
}

function normalizeTimeoutError(url: string, timeoutMs: number, error: unknown): never {
  if (isTimeoutError(error)) {
    throw new Error(`Timed out fetching ${url} after ${timeoutMs}ms`, { cause: error });
  }

  throw error;
}

function normalizeText(value: string): string | null {
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

export async function fetchBinaryResource(
  url: string,
  options: FetchTextOptions = {},
): Promise<FetchBinaryResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;

  try {
    response = await fetch(url, {
      headers: {
        accept: 'application/pdf;q=1,*/*;q=0.1',
        'user-agent': options.userAgent ?? process.env.SCRAPE_USER_AGENT ?? DEFAULT_USER_AGENT,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    normalizeTimeoutError(url, timeoutMs, error);
  }

  let body: Uint8Array;

  try {
    body = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    normalizeTimeoutError(url, timeoutMs, error);
  }

  if (!response.ok) {
    throw new FetchResourceError({
      url,
      finalUrl: response.url,
      httpStatus: response.status,
      contentType: response.headers.get('content-type'),
    });
  }

  return {
    finalUrl: response.url,
    httpStatus: response.status,
    contentType: response.headers.get('content-type'),
    body,
  };
}

export async function capturePdfUrl(
  url: string,
  options: PdfCaptureOptions = {},
): Promise<CaptureResult> {
  const fetcher = options.fetcher ?? fetchBinaryResource;
  const response = await fetcher(url, options);

  let parser: PDFParse | null = null;

  try {
    parser = new PDFParse({ data: response.body });
    const result = await parser.getText();
    const extractedText = normalizeText(result.text);

    return {
      adapter: 'pdf',
      finalUrl: response.finalUrl,
      httpStatus: response.httpStatus,
      contentType: response.contentType,
      title: null,
      author: null,
      publishedAt: null,
      rawHtml: null,
      normalizedMarkdown: extractedText,
      readableText: extractedText,
      rawPayload: {
        byteLength: response.body.byteLength,
        contentType: response.contentType,
        finalUrl: response.finalUrl,
        pageCount: result.total,
        sourceUrl: url,
        text: extractedText,
      },
      media: [],
    };
  } finally {
    await parser?.destroy();
  }
}
