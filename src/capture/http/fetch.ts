export interface FetchTextResult {
  finalUrl: string;
  httpStatus: number;
  contentType: string | null;
  body: string;
}

export interface FetchTextOptions {
  timeoutMs?: number;
  userAgent?: string;
}

export class FetchResourceError extends Error {
  readonly contentType: string | null;
  readonly finalUrl: string;
  readonly httpStatus: number;
  readonly responseBody: string | null;
  readonly url: string;

  constructor(input: {
    url: string;
    finalUrl: string;
    httpStatus: number;
    contentType: string | null;
    responseBody?: string | null;
  }) {
    super(`Unexpected HTTP ${input.httpStatus} fetching ${input.url}`);
    this.name = 'FetchResourceError';
    this.contentType = input.contentType;
    this.finalUrl = input.finalUrl;
    this.httpStatus = input.httpStatus;
    this.responseBody = input.responseBody ?? null;
    this.url = input.url;
  }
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

export async function fetchTextResource(
  url: string,
  options: FetchTextOptions = {},
): Promise<FetchTextResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;

  try {
    response = await fetch(url, {
      headers: {
        accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8,*/*;q=0.1',
        'user-agent': options.userAgent ?? process.env.SCRAPE_USER_AGENT ?? DEFAULT_USER_AGENT,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    normalizeTimeoutError(url, timeoutMs, error);
  }

  let body: string;

  try {
    body = await response.text();
  } catch (error) {
    normalizeTimeoutError(url, timeoutMs, error);
  }

  if (!response.ok) {
    throw new FetchResourceError({
      url,
      finalUrl: response.url,
      httpStatus: response.status,
      contentType: response.headers.get('content-type'),
      responseBody: body,
    });
  }

  return {
    finalUrl: response.url,
    httpStatus: response.status,
    contentType: response.headers.get('content-type'),
    body,
  };
}
