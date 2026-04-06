import type { SlackMessage, SlackStructuredValue } from './types';

const URL_PATTERN =
  /<(https?:\/\/[^>|]+)(?:\|[^>]+)?>|https?:\/\/[^\s<>()]+/gi;
const DIRECT_URL_KEYS = new Set(['url', 'from_url', 'fromUrl', 'title_link', 'titleLink', 'original_url', 'originalUrl']);
const TEXT_URL_KEYS = new Set(['text', 'fallback', 'title', 'pretext', 'value']);

function trimTrailingPunctuation(input: string): string {
  let value = input;

  while (/[.,!?;:]$/.test(value)) {
    value = value.slice(0, -1);
  }

  while (value.endsWith(')')) {
    const opens = [...value].filter((character) => character === '(').length;
    const closes = [...value].filter((character) => character === ')').length;

    if (closes <= opens) {
      break;
    }

    value = value.slice(0, -1);
  }

  return value;
}

function extractUrlsFromText(input: string): string[] {
  const matches = input.matchAll(URL_PATTERN);
  const urls: string[] = [];

  for (const match of matches) {
    const candidate = trimTrailingPunctuation(match[1] ?? match[0] ?? '');

    if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
      urls.push(candidate);
    }
  }

  return urls;
}

function addUniqueUrl(candidate: string, seen: Set<string>, urls: string[]): void {
  if (!seen.has(candidate)) {
    seen.add(candidate);
    urls.push(candidate);
  }
}

function collectStructuredUrls(
  value: SlackStructuredValue,
  key: string | null,
  seen: Set<string>,
  urls: string[],
): void {
  if (typeof value === 'string') {
    if (key !== null && DIRECT_URL_KEYS.has(key)) {
      const candidate = trimTrailingPunctuation(value);

      if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
        addUniqueUrl(candidate, seen, urls);
      }
    }

    if (key === null || TEXT_URL_KEYS.has(key)) {
      for (const candidate of extractUrlsFromText(value)) {
        addUniqueUrl(candidate, seen, urls);
      }
    }

    return;
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      collectStructuredUrls(entry, key, seen, urls);
    }

    return;
  }

  for (const [entryKey, entryValue] of Object.entries(value)) {
    collectStructuredUrls(entryValue, entryKey, seen, urls);
  }
}

export function extractUrlsFromSlackMessage(message: SlackMessage): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  for (const candidate of extractUrlsFromText(message.text ?? '')) {
    addUniqueUrl(candidate, seen, urls);
  }

  for (const block of message.blocks ?? []) {
    collectStructuredUrls(block, null, seen, urls);
  }

  for (const attachment of message.attachments ?? []) {
    collectStructuredUrls(attachment, null, seen, urls);
  }

  return urls;
}
