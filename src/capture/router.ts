import type { CaptureAdapterName } from './types';

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

export function routeCaptureAdapter(input: string | URL): CaptureAdapterName {
  const url = input instanceof URL ? input : new URL(input);
  const hostname = normalizeHostname(url.hostname);
  const pathname = url.pathname.toLowerCase();

  if (hostname === 'x.com' || hostname === 'twitter.com') {
    return 'x';
  }

  if (hostname === 'substack.com' || hostname.endsWith('.substack.com')) {
    return 'substack';
  }

  if (hostname === 'github.com') {
    return 'github';
  }

  if (pathname.endsWith('.pdf')) {
    return 'pdf';
  }

  return 'generic';
}
