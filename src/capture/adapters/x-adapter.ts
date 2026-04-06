import { chromium } from 'playwright';

import type { CaptureResult } from '../types';

const DEFAULT_NAVIGATION_TIMEOUT_MS = 10_000;
const MAX_NAVIGATION_ATTEMPTS = 3;
const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
const FAILURE_SELECTORS = [
  '[data-testid="error-detail"]',
  '[data-testid="empty_state_header_text"]',
  '[role="alert"]',
];
const READY_SELECTOR = [TWEET_TEXT_SELECTOR, ...FAILURE_SELECTORS].join(', ');

interface NavigationResponseLike {
  status: () => number;
  headers: () => Record<string, string>;
}

interface LocatorLike {
  count: () => Promise<number>;
  allInnerTexts: () => Promise<string[]>;
}

interface PageLike {
  goto: (
    url: string,
    options: { waitUntil: 'domcontentloaded'; timeout: number },
  ) => Promise<NavigationResponseLike | null | void>;
  waitForSelector: (
    selector: string,
    options: { state: 'visible'; timeout: number },
  ) => Promise<unknown>;
  locator: (selector: string) => LocatorLike;
  url: () => string;
  content: () => Promise<string>;
}

interface BrowserContextLike {
  newPage: () => Promise<PageLike>;
  close: () => Promise<void>;
}

export interface BrowserLike {
  newContext: (options: { storageState: string }) => Promise<BrowserContextLike>;
  close: () => Promise<void>;
}

export interface XCaptureOptions {
  launchBrowser?: () => Promise<BrowserLike>;
  navigationTimeoutMs?: number;
  environment?: NodeJS.ProcessEnv;
}

function isTimeoutError(error: unknown): error is Error {
  return error instanceof Error && error.name === 'TimeoutError';
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeTexts(values: string[]): string[] {
  const unique = new Set<string>();

  for (const value of values) {
    const normalized = normalizeText(value);

    if (normalized !== null) {
      unique.add(normalized);
    }
  }

  return [...unique];
}

function resolveStorageStatePath(environment: NodeJS.ProcessEnv): string {
  const storageStatePath = normalizeText(environment.X_STORAGE_STATE_PATH);

  if (storageStatePath === null) {
    throw new Error(
      'X capture requires X_STORAGE_STATE_PATH to point to a Playwright storageState JSON file',
    );
  }

  return storageStatePath;
}

function detectAuthFailure(page: PageLike): string | null {
  const finalUrl = page.url();

  try {
    const pathname = new URL(finalUrl).pathname;

    if (pathname.startsWith('/i/flow/login')) {
      return 'redirected to X login flow';
    }

    if (pathname.startsWith('/account/access')) {
      return 'hit X account challenge page';
    }
  } catch {
    return null;
  }

  return null;
}

async function extractFailureReason(page: PageLike): Promise<string | null> {
  for (const selector of FAILURE_SELECTORS) {
    const locator = page.locator(selector);

    if ((await locator.count()) === 0) {
      continue;
    }

    const texts = normalizeTexts(await locator.allInnerTexts());

    if (texts.length > 0) {
      return texts[0] ?? null;
    }
  }

  return null;
}

async function extractTweetTexts(page: PageLike): Promise<string[]> {
  return normalizeTexts(await page.locator(TWEET_TEXT_SELECTOR).allInnerTexts());
}

function createTimeoutError(url: string, attempts: number, error: unknown): Error {
  return new Error(`X capture timed out navigating to ${url} after ${attempts} attempts`, {
    cause: error,
  });
}

function toCaptureError(url: string, error: unknown): Error {
  if (error instanceof Error) {
    if (error.message.startsWith('X capture failed')) {
      return error;
    }

    return new Error(`X capture failed for ${url}: ${error.message}`, { cause: error });
  }

  return new Error(`X capture failed for ${url}`, { cause: error });
}

async function defaultLaunchBrowser(): Promise<BrowserLike> {
  return chromium.launch({ headless: true });
}

export async function captureXUrl(
  url: string,
  options: XCaptureOptions = {},
): Promise<CaptureResult> {
  const storageStatePath = resolveStorageStatePath(options.environment ?? process.env);
  const navigationTimeoutMs = options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  const launchBrowser = options.launchBrowser ?? defaultLaunchBrowser;

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_NAVIGATION_ATTEMPTS; attempt += 1) {
    let browser: BrowserLike | null = null;
    let context: BrowserContextLike | null = null;

    try {
      browser = await launchBrowser();
      context = await browser.newContext({ storageState: storageStatePath });

      const page = await context.newPage();
      const response = await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: navigationTimeoutMs,
      });
      const authFailure = detectAuthFailure(page);

      if (authFailure !== null) {
        throw new Error(`X capture failed for ${url}: ${authFailure}`);
      }

      await page.waitForSelector(READY_SELECTOR, {
        state: 'visible',
        timeout: navigationTimeoutMs,
      });

      const failureReason = await extractFailureReason(page);

      if (failureReason !== null) {
        throw new Error(`X capture failed for ${url}: ${failureReason}`);
      }

      const tweetTexts = await extractTweetTexts(page);

      if (tweetTexts.length === 0) {
        throw new Error(`X capture failed for ${url}: no visible tweet text found`);
      }

      const readableText = tweetTexts.join('\n\n');
      const rawHtml = await page.content();
      const finalUrl = page.url();

      return {
        adapter: 'x',
        finalUrl,
        httpStatus: response?.status() ?? null,
        contentType: response?.headers()['content-type'] ?? 'text/html',
        title: tweetTexts[0] ?? null,
        author: null,
        publishedAt: null,
        rawHtml,
        normalizedMarkdown: readableText,
        readableText,
        rawPayload: {
          captureMethod: 'playwright',
          navigationAttempts: attempt,
          postUrl: finalUrl,
          sourceUrl: url,
          tweetCount: tweetTexts.length,
          tweetTexts,
        },
        media: [],
      };
    } catch (error) {
      lastError = error;

      if (isTimeoutError(error) && attempt < MAX_NAVIGATION_ATTEMPTS) {
        continue;
      }

      if (isTimeoutError(error)) {
        throw createTimeoutError(url, attempt, error);
      }

      throw toCaptureError(url, error);
    } finally {
      await context?.close();
      await browser?.close();
    }
  }

  throw createTimeoutError(url, MAX_NAVIGATION_ATTEMPTS, lastError);
}
