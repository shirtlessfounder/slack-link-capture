import type { SlackMessage } from './types';

const URL_PATTERN =
  /<(https?:\/\/[^>|]+)(?:\|[^>]+)?>|https?:\/\/[^\s<>()]+/gi;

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

export function extractUrlsFromSlackMessage(message: SlackMessage): string[] {
  const text = message.text ?? '';
  const matches = text.matchAll(URL_PATTERN);
  const urls: string[] = [];
  const seen = new Set<string>();

  for (const match of matches) {
    const candidate = trimTrailingPunctuation(match[1] ?? match[0] ?? '');

    if (!candidate.startsWith('http://') && !candidate.startsWith('https://')) {
      continue;
    }

    if (!seen.has(candidate)) {
      seen.add(candidate);
      urls.push(candidate);
    }
  }

  return urls;
}
