import type { CaptureMedia, CaptureResult } from '../types';

const X_API_BASE_URL = 'https://api.x.com/2';

type FetchFn = typeof fetch;

type XApiError = {
  detail?: string;
  message?: string;
  title?: string;
};

type XApiMedia = {
  media_key: string;
  preview_image_url?: string;
  type?: string;
  url?: string;
};

type XApiPost = {
  id: string;
  text?: string;
  author_id?: string;
  conversation_id?: string;
  created_at?: string;
  attachments?: {
    media_keys?: string[];
  };
  note_tweet?: {
    text?: string;
  };
};

type XApiUser = {
  id: string;
  name?: string;
  username?: string;
};

type XApiResponse<T> = {
  data?: T;
  errors?: XApiError[];
  includes?: {
    media?: XApiMedia[];
    users?: XApiUser[];
  };
  meta?: Record<string, unknown>;
  detail?: string;
  title?: string;
};

export interface XCaptureOptions {
  bearerToken?: string;
  environment?: NodeJS.ProcessEnv;
  fetch?: FetchFn;
}

type XPostReference = {
  canonicalPostUrl: string;
  postId: string;
};

type XApiRequestResult<T> = {
  body: XApiResponse<T>;
  contentType: string | null;
  httpStatus: number;
  rateLimit?: { limit: number; remaining: number; reset: number };
};

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

function resolveBearerToken(
  optionsBearerToken: string | undefined,
  environment: NodeJS.ProcessEnv,
): string {
  const bearerToken = normalizeText(optionsBearerToken ?? environment.X_BEARER_TOKEN);

  if (bearerToken === null) {
    throw new Error('X capture requires X_BEARER_TOKEN for X API lookup');
  }

  return bearerToken;
}

function parseXPostReference(url: string): XPostReference {
  const parsedUrl = new URL(url);
  const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const pathnameSegments = parsedUrl.pathname.split('/').filter((segment) => segment.length > 0);
  const statusIndex = pathnameSegments.findIndex((segment) => segment === 'status');
  const postId = pathnameSegments[statusIndex + 1] ?? '';
  const authorHandle = pathnameSegments[statusIndex - 1] ?? 'i';

  if (
    (hostname !== 'x.com' && hostname !== 'twitter.com')
    || statusIndex < 1
    || !/^\d+$/.test(postId)
  ) {
    throw new Error(`X capture failed for ${url}: unsupported X post URL`);
  }

  return {
    postId,
    canonicalPostUrl: `https://x.com/${authorHandle}/status/${postId}`,
  };
}

function getPostText(post: XApiPost): string | null {
  return normalizeText(post.note_tweet?.text ?? post.text);
}

function getErrorMessage(url: string, body: XApiResponse<unknown>, fallbackStatus: number): string {
  const details = [
    body.detail,
    body.title,
    ...(body.errors ?? []).flatMap((error) => [error.detail, error.message, error.title]),
  ]
    .map((value) => normalizeText(value))
    .filter((value): value is string => value !== null);

  if (details.length > 0) {
    const msg = details[0];
    // Better error for rate limits
    if (fallbackStatus === 429 || (msg && msg.toLowerCase().includes('rate'))) {
      return `X capture failed for ${url}: rate limited`;
    }
    return `X capture failed for ${url}: ${msg}`;
  }

  return `X capture failed for ${url}: X API returned HTTP ${fallbackStatus}`;
}

// Track rate limit state across calls
let lastRateLimitReset = 0;
let rateLimitRemaining = 60;

async function fetchXApi<T>(
  url: string,
  bearerToken: string,
  fetchImpl: FetchFn,
): Promise<XApiRequestResult<T>> {
  // Wait if we're close to rate limit
  if (rateLimitRemaining < 5 && lastRateLimitReset > Date.now()) {
    const waitMs = lastRateLimitReset - Date.now() + 500;
    if (waitMs > 0 && waitMs < 90000) {
      await new Promise(r => setTimeout(r, waitMs));
    }
  }

  const response = await fetchImpl(url, {
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${bearerToken}`,
    },
  });

  // Parse rate limit headers
  const limit = Number(response.headers.get('x-rate-limit-limit') ?? 60);
  rateLimitRemaining = Number(response.headers.get('x-rate-limit-remaining') ?? limit);
  const resetTs = Number(response.headers.get('x-rate-limit-reset') ?? 0) * 1000;
  if (resetTs > 0) lastRateLimitReset = resetTs;

  // If we're rate limited (429), wait and retry once
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get('retry-after') ?? 15) * 1000;
    await new Promise(r => setTimeout(r, retryAfter + 500));
    const retryResponse = await fetchImpl(url, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${bearerToken}`,
      },
    });
    rateLimitRemaining = Number(retryResponse.headers.get('x-rate-limit-remaining') ?? limit);
    const retryReset = Number(retryResponse.headers.get('x-rate-limit-reset') ?? 0) * 1000;
    if (retryReset > 0) lastRateLimitReset = retryReset;
    const contentType = retryResponse.headers.get('content-type');
    const body = await retryResponse.json() as XApiResponse<T>;
    return { body, contentType, httpStatus: retryResponse.status };
  }

  const contentType = response.headers.get('content-type');
  const body = await response.json() as XApiResponse<T>;

  if (!response.ok) {
    throw new Error(getErrorMessage(url, body, response.status));
  }

  if (body.errors && body.errors.length > 0 && body.data === undefined) {
    throw new Error(getErrorMessage(url, body, response.status));
  }

  return {
    body,
    contentType,
    httpStatus: response.status,
    rateLimit: { limit, remaining: rateLimitRemaining, reset: lastRateLimitReset },
  };
}

function buildUserMap(users: XApiUser[] | undefined): Map<string, XApiUser> {
  return new Map((users ?? []).map((user) => [user.id, user]));
}

function buildMediaMap(media: XApiMedia[] | undefined): Map<string, XApiMedia> {
  return new Map((media ?? []).map((item) => [item.media_key, item]));
}

function mergeUniquePosts(primaryPost: XApiPost, threadPosts: XApiPost[]): XApiPost[] {
  const postsById = new Map<string, XApiPost>();

  postsById.set(primaryPost.id, primaryPost);

  for (const post of threadPosts) {
    postsById.set(post.id, post);
  }

  return [...postsById.values()].sort((left, right) => {
    const leftTime = Date.parse(left.created_at ?? '') || 0;
    const rightTime = Date.parse(right.created_at ?? '') || 0;

    if (leftTime === rightTime) {
      return left.id.localeCompare(right.id);
    }

    return leftTime - rightTime;
  });
}

function buildReadableText(posts: XApiPost[], usersById: Map<string, XApiUser>): string | null {
  const lines = posts
    .map((post) => {
      const text = getPostText(post);

      if (text === null) {
        return null;
      }

      const username = normalizeText(usersById.get(post.author_id ?? '')?.username);

      if (username === null) {
        return text;
      }

      return `@${username}: ${text}`;
    })
    .filter((line): line is string => line !== null);

  if (lines.length === 0) {
    return null;
  }

  return lines.join('\n\n');
}

function buildCaptureMedia(posts: XApiPost[], mediaByKey: Map<string, XApiMedia>): CaptureMedia[] {
  const media: CaptureMedia[] = [];
  const seenUrls = new Set<string>();

  for (const post of posts) {
    for (const mediaKey of post.attachments?.media_keys ?? []) {
      const item = mediaByKey.get(mediaKey);
      const url = normalizeText(item?.url ?? item?.preview_image_url);

      if (url === null || seenUrls.has(url)) {
        continue;
      }

      seenUrls.add(url);
      media.push({
        url,
        contentType: normalizeText(item?.type),
      });
    }
  }

  return media;
}

export async function captureXUrl(
  url: string,
  options: XCaptureOptions = {},
): Promise<CaptureResult> {
  const environment = options.environment ?? process.env;
  const bearerToken = resolveBearerToken(options.bearerToken, environment);
  const fetchImpl = options.fetch ?? fetch;
  const reference = parseXPostReference(url);

  const lookupParams = new URLSearchParams({
    expansions: 'author_id,attachments.media_keys',
    'media.fields': 'preview_image_url,type,url',
    'tweet.fields': 'attachments,author_id,conversation_id,created_at,note_tweet,text',
    'user.fields': 'name,username',
  });
  const lookupResult = await fetchXApi<XApiPost>(
    `${X_API_BASE_URL}/tweets/${reference.postId}?${lookupParams.toString()}`,
    bearerToken,
    fetchImpl,
  );
  const primaryPost = lookupResult.body.data;

  if (primaryPost === undefined) {
    throw new Error(`X capture failed for ${url}: X API returned no post data`);
  }

  const threadSearchParams = new URLSearchParams({
    query: `conversation_id:${primaryPost.conversation_id ?? primaryPost.id}`,
    max_results: '100',
    expansions: 'author_id,attachments.media_keys',
    'media.fields': 'preview_image_url,type,url',
    'tweet.fields': 'attachments,author_id,conversation_id,created_at,note_tweet,text',
    'user.fields': 'name,username',
  });

  let threadSearchBody: XApiResponse<XApiPost[]> | null = null;

  try {
    const threadSearchResult = await fetchXApi<XApiPost[]>(
      `${X_API_BASE_URL}/tweets/search/recent?${threadSearchParams.toString()}`,
      bearerToken,
      fetchImpl,
    );
    threadSearchBody = threadSearchResult.body;
  } catch {
    threadSearchBody = null;
  }

  const posts = mergeUniquePosts(primaryPost, threadSearchBody?.data ?? []);
  const usersById = buildUserMap([
    ...(lookupResult.body.includes?.users ?? []),
    ...(threadSearchBody?.includes?.users ?? []),
  ]);
  const mediaByKey = buildMediaMap([
    ...(lookupResult.body.includes?.media ?? []),
    ...(threadSearchBody?.includes?.media ?? []),
  ]);
  const readableText = buildReadableText(posts, usersById);

  if (readableText === null) {
    throw new Error(`X capture failed for ${url}: X API returned no readable post text`);
  }

  const primaryText = getPostText(primaryPost);

  return {
    adapter: 'x',
    finalUrl: reference.canonicalPostUrl,
    httpStatus: lookupResult.httpStatus,
    contentType: lookupResult.contentType ?? 'application/json',
    title: primaryText,
    author: normalizeText(usersById.get(primaryPost.author_id ?? '')?.username)
      ? `@${usersById.get(primaryPost.author_id ?? '')?.username}`
      : null,
    publishedAt: primaryPost.created_at ? new Date(primaryPost.created_at) : null,
    rawHtml: null,
    normalizedMarkdown: readableText,
    readableText,
    rawPayload: {
      captureMethod: 'x-api',
      lookup: lookupResult.body,
      postCount: posts.length,
      postUrl: reference.canonicalPostUrl,
      sourceUrl: url,
      threadSearch: threadSearchBody,
    },
    media: buildCaptureMedia(posts, mediaByKey),
  };
}
