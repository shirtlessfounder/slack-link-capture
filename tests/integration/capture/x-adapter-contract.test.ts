import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { captureXUrl } from '../../../src/capture/adapters/x-adapter';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => {
    window: {
      document: DocumentLike;
    };
  };
};

interface ElementLike {
  textContent: string | null;
}

interface DocumentLike {
  querySelector: (selector: string) => ElementLike | null;
  querySelectorAll: (selector: string) => Iterable<ElementLike>;
}

class FakeTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

class FakeLocator {
  constructor(
    private readonly document: DocumentLike,
    private readonly selector: string,
  ) {}

  async count(): Promise<number> {
    return [...this.document.querySelectorAll(this.selector)].length;
  }

  async allInnerTexts(): Promise<string[]> {
    return [...this.document.querySelectorAll(this.selector)]
      .map((element) => element.textContent ?? '')
      .map((value) => value.replace(/\s+/g, ' ').trim())
      .filter((value) => value.length > 0);
  }

  async firstInnerText(): Promise<string | null> {
    const first = this.document.querySelector(this.selector);

    if (first === null) {
      return null;
    }

    const value = (first.textContent ?? '').replace(/\s+/g, ' ').trim();
    return value.length > 0 ? value : null;
  }
}

class FakePage {
  private gotoAttemptCount = 0;

  constructor(
    private readonly html: string,
    private readonly finalUrlValue: string,
    private readonly gotoOutcomes: Array<'timeout' | 'success'>,
  ) {}

  async goto(): Promise<void> {
    const outcome = this.gotoOutcomes[this.gotoAttemptCount] ?? 'success';
    this.gotoAttemptCount += 1;

    if (outcome === 'timeout') {
      throw new FakeTimeoutError('Navigation timed out');
    }
  }

  async waitForSelector(selector: string): Promise<void> {
    const document = this.createDocument();

    if (document.querySelector(selector) === null) {
      throw new Error(`Selector not found: ${selector}`);
    }
  }

  locator(selector: string): FakeLocator {
    return new FakeLocator(this.createDocument(), selector);
  }

  url(): string {
    return this.finalUrlValue;
  }

  async content(): Promise<string> {
    return this.html;
  }

  getGotoAttemptCount(): number {
    return this.gotoAttemptCount;
  }

  private createDocument(): DocumentLike {
    const dom = new JSDOM(this.html, { url: this.finalUrlValue });
    return dom.window.document;
  }
}

class FakeBrowserContext {
  constructor(
    readonly storageState: string,
    private readonly page: FakePage,
  ) {}

  async newPage(): Promise<FakePage> {
    return this.page;
  }

  async close(): Promise<void> {}
}

class FakeBrowser {
  readonly contexts: FakeBrowserContext[] = [];

  constructor(private readonly page: FakePage) {}

  async newContext(options: { storageState: string }): Promise<FakeBrowserContext> {
    const context = new FakeBrowserContext(options.storageState, this.page);
    this.contexts.push(context);
    return context;
  }

  async close(): Promise<void> {}
}

const fixturePath = fileURLToPath(new URL('../../fixtures/html/x-status.html', import.meta.url));
const xStatusHtml = readFileSync(fixturePath, 'utf8');
const originalStorageStatePath = process.env.X_STORAGE_STATE_PATH;

afterEach(() => {
  if (originalStorageStatePath === undefined) {
    delete process.env.X_STORAGE_STATE_PATH;
    return;
  }

  process.env.X_STORAGE_STATE_PATH = originalStorageStatePath;
});

describe('captureXUrl', () => {
  it('uses env storageState, retries navigation timeouts, and captures thread text', async () => {
    process.env.X_STORAGE_STATE_PATH = '/tmp/x-storage-state.json';

    const page = new FakePage(
      xStatusHtml,
      'https://x.com/user/status/123',
      ['timeout', 'timeout', 'success'],
    );
    const browser = new FakeBrowser(page);

    const result = await captureXUrl('https://twitter.com/user/status/123', {
      launchBrowser: async () => browser,
      navigationTimeoutMs: 250,
    });

    expect(browser.contexts).toHaveLength(3);
    expect(browser.contexts.map((context) => context.storageState)).toEqual([
      '/tmp/x-storage-state.json',
      '/tmp/x-storage-state.json',
      '/tmp/x-storage-state.json',
    ]);
    expect(page.getGotoAttemptCount()).toBe(3);
    expect(result.adapter).toBe('x');
    expect(result.finalUrl).toBe('https://x.com/user/status/123');
    expect(result.rawHtml).toContain('data-testid="tweetText"');
    expect(result.readableText).toContain('tweet text');
    expect(result.readableText).toContain('thread reply text');
    expect(result.rawPayload).toMatchObject({
      postUrl: 'https://x.com/user/status/123',
      sourceUrl: 'https://twitter.com/user/status/123',
      tweetCount: 2,
    });
  });

  it('includes the x failure reason in thrown errors', async () => {
    process.env.X_STORAGE_STATE_PATH = '/tmp/x-storage-state.json';

    const browser = new FakeBrowser(
      new FakePage(
        `<!doctype html>
        <html lang="en">
          <body>
            <main data-testid="primaryColumn">
              <div data-testid="error-detail">Post not available.</div>
            </main>
          </body>
        </html>`,
        'https://x.com/user/status/404',
        ['success'],
      ),
    );

    await expect(
      captureXUrl('https://x.com/user/status/404', {
        launchBrowser: async () => browser,
        navigationTimeoutMs: 250,
      }),
    ).rejects.toThrow(/Post not available\./);
  });
});
