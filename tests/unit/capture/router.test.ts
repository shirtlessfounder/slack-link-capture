import { describe, expect, it } from 'vitest';

import { routeCaptureAdapter } from '../../../src/capture/router';

describe('routeCaptureAdapter', () => {
  it('routes supported domains and file types to the expected adapters', () => {
    expect(routeCaptureAdapter('https://x.com/user/status/1')).toBe('x');
    expect(routeCaptureAdapter('https://substack.com/post')).toBe('substack');
    expect(routeCaptureAdapter('https://github.com/openai/openai')).toBe('github');
    expect(routeCaptureAdapter('https://github.com/openai/openai/releases/latest/download/asset.pdf')).toBe('github');
    expect(routeCaptureAdapter('https://example.com/story.pdf')).toBe('pdf');
    expect(routeCaptureAdapter('https://example.com/story')).toBe('generic');
  });
});
