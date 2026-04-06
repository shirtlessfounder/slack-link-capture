import { describe, expect, it } from 'vitest';

import { canonicalizeUrl } from '../../../src/capture/canonicalize';

describe('canonicalizeUrl', () => {
  it('strips tracking params and fragments from normal pages', () => {
    const result = canonicalizeUrl(
      'https://Example.com:443/a/?utm_source=slack&fbclid=123&keep=yes#section',
    );

    expect(result).toEqual({
      originalUrl: 'https://Example.com:443/a/?utm_source=slack&fbclid=123&keep=yes#section',
      canonicalUrl: 'https://example.com/a?keep=yes',
      hostname: 'example.com',
      pathname: '/a',
    });
  });

  it('preserves x status paths while removing tracking params', () => {
    const result = canonicalizeUrl(
      'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
    );

    expect(result).toEqual({
      originalUrl: 'https://twitter.com/OpenAI/status/1234567890?utm_medium=social&s=20',
      canonicalUrl: 'https://x.com/OpenAI/status/1234567890?s=20',
      hostname: 'x.com',
      pathname: '/OpenAI/status/1234567890',
    });
  });

  it('normalizes trailing slashes consistently for root and nested paths', () => {
    expect(canonicalizeUrl('https://example.com/').canonicalUrl).toBe('https://example.com/');
    expect(canonicalizeUrl('https://example.com/path/').canonicalUrl).toBe(
      'https://example.com/path',
    );
  });
});
