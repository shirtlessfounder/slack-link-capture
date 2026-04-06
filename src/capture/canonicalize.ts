const TRACKING_QUERY_PARAM_PREFIXES = ['utm_'];
const TRACKING_QUERY_PARAMS = new Set(['fbclid', 'gclid']);
const X_HOSTNAMES = new Set(['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com']);

export type CanonicalizedUrl = {
  originalUrl: string;
  canonicalUrl: string;
  hostname: string;
  pathname: string;
};

function isDefaultPort(protocol: string, port: string): boolean {
  return (protocol === 'http:' && port === '80') || (protocol === 'https:' && port === '443');
}

function isTrackingQueryParam(name: string): boolean {
  return TRACKING_QUERY_PARAMS.has(name) || TRACKING_QUERY_PARAM_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function normalizeHostname(hostname: string): string {
  const normalized = hostname.toLowerCase();

  if (X_HOSTNAMES.has(normalized)) {
    return 'x.com';
  }

  return normalized;
}

function normalizePathname(pathname: string): string {
  if (pathname === '/') {
    return pathname;
  }

  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export function canonicalizeUrl(inputUrl: string): CanonicalizedUrl {
  const url = new URL(inputUrl);
  url.hostname = normalizeHostname(url.hostname);

  if (isDefaultPort(url.protocol, url.port)) {
    url.port = '';
  }

  for (const queryParam of [...url.searchParams.keys()]) {
    if (isTrackingQueryParam(queryParam)) {
      url.searchParams.delete(queryParam);
    }
  }

  url.hash = '';
  url.pathname = normalizePathname(url.pathname);
  url.searchParams.sort();

  return {
    originalUrl: inputUrl,
    canonicalUrl: url.toString(),
    hostname: url.hostname,
    pathname: url.pathname,
  };
}
