import type { CaptureAdapterName } from './types';

export interface RouteCaptureAdapterOptions {
  contentType?: string | null;
  finalUrl?: string | URL;
  resolvedUrl?: string | URL;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function normalizeUrl(input: string | URL | undefined): URL | null {
  if (input === undefined) {
    return null;
  }

  return input instanceof URL ? input : new URL(input);
}

function normalizePathname(input: string | URL | undefined): string | null {
  const url = normalizeUrl(input);

  if (url === null) {
    return null;
  }

  return url.pathname.toLowerCase();
}

function isPdfContentType(contentType: string | null | undefined): boolean {
  return contentType?.toLowerCase().startsWith('application/pdf') ?? false;
}

function isRecognizedGitHubPage(pathname: string): boolean {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);

  if (segments.length < 2) {
    return false;
  }

  if (segments.length === 2) {
    return true;
  }

  const pageType = segments[2];

  if (pageType === 'blob') {
    return true;
  }

  if (pageType === 'issues' || pageType === 'pull' || pageType === 'commit' || pageType === 'compare') {
    return true;
  }

  if (pageType !== 'releases') {
    return false;
  }

  const releasesSubpage = segments[3];

  if (releasesSubpage === undefined) {
    return true;
  }

  if (releasesSubpage === 'tag') {
    return true;
  }

  return false;
}

export function routeCaptureAdapter(
  input: string | URL,
  options: RouteCaptureAdapterOptions = {},
): CaptureAdapterName {
  const url = input instanceof URL ? input : new URL(input);
  const pathname = url.pathname.toLowerCase();
  const resolvedUrl = normalizeUrl(options.finalUrl) ?? normalizeUrl(options.resolvedUrl);
  const resolvedPathname = normalizePathname(resolvedUrl ?? undefined);
  const routingUrl = resolvedUrl ?? url;
  const hostname = normalizeHostname(routingUrl.hostname);
  const routingPathname = routingUrl.pathname.toLowerCase();

  if (
    pathname.endsWith('.pdf') ||
    resolvedPathname?.endsWith('.pdf') === true ||
    isPdfContentType(options.contentType)
  ) {
    return 'pdf';
  }

  if (hostname === 'x.com' || hostname === 'twitter.com') {
    return 'x';
  }

  if (hostname === 'substack.com' || hostname.endsWith('.substack.com')) {
    return 'substack';
  }

  if (hostname === 'github.com' && isRecognizedGitHubPage(routingPathname)) {
    return 'github';
  }

  return 'generic';
}
