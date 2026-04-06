import type { CaptureAdapterName } from './types';

export interface RouteCaptureAdapterOptions {
  contentType?: string | null;
  finalUrl?: string | URL;
  resolvedUrl?: string | URL;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function normalizePathname(input: string | URL | undefined): string | null {
  if (input === undefined) {
    return null;
  }

  const url = input instanceof URL ? input : new URL(input);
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
  const hostname = normalizeHostname(url.hostname);
  const pathname = url.pathname.toLowerCase();
  const resolvedPathname =
    normalizePathname(options.finalUrl) ?? normalizePathname(options.resolvedUrl);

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

  if (hostname === 'github.com' && isRecognizedGitHubPage(pathname)) {
    return 'github';
  }

  return 'generic';
}
