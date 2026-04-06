import { describe, expect, it } from 'vitest';

import { routeCaptureAdapter } from '../../../src/capture/router';

describe('routeCaptureAdapter', () => {
  it('routes supported domains and file types to the expected adapters', () => {
    expect(routeCaptureAdapter('https://x.com/user/status/1')).toBe('x');
    expect(routeCaptureAdapter('https://substack.com/post')).toBe('substack');
    expect(routeCaptureAdapter('https://github.com/openai/openai')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/blob/main/README.md')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/issues/123')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/pull/456')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/commit/abcdef123456')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/compare/main...feature')).toBe('generic');
    expect(routeCaptureAdapter('https://github.com/openai/openai/releases')).toBe('generic');
    expect(routeCaptureAdapter('https://github.com/openai/openai/releases/latest/download/asset.pdf')).toBe('pdf');
    expect(routeCaptureAdapter('https://example.com/story.pdf')).toBe('pdf');
    expect(routeCaptureAdapter('https://example.com/story')).toBe('generic');
  });

  it('routes to pdf when fetch metadata identifies a pdf resource', () => {
    expect(
      routeCaptureAdapter('https://example.com/download', {
        contentType: 'application/pdf',
      }),
    ).toBe('pdf');

    expect(
      routeCaptureAdapter('https://example.com/download', {
        finalUrl: 'https://cdn.example.com/files/report.pdf?token=123',
      }),
    ).toBe('pdf');
  });

  it('uses the resolved host when shortlinks land on specialized adapters', () => {
    expect(
      routeCaptureAdapter('https://short.example/x', {
        finalUrl: 'https://x.com/user/status/1',
      }),
    ).toBe('x');

    expect(
      routeCaptureAdapter('https://short.example/github', {
        finalUrl: 'https://github.com/openai/openai/issues/123',
      }),
    ).toBe('github');

    expect(
      routeCaptureAdapter('https://short.example/substack', {
        resolvedUrl: 'https://example.substack.com/p/adapters-at-dawn',
      }),
    ).toBe('substack');
  });
});
