import { FetchResourceError } from '../capture/http/fetch';
import { routeCaptureAdapter } from '../capture/router';
import type { CaptureAdapterName, CaptureResult } from '../capture/types';
import type { Queryable } from '../db/pool';
import type {
  CreateCaptureAttemptInput,
  FinishCaptureAttemptInput,
} from '../db/repositories/attempts-repository';
import type {
  LinkRecord,
  MarkLinkCapturedInput,
  MarkLinkFailedInput,
} from '../db/repositories/links-repository';
import { runIncrementalPoll } from '../slack/poller';

type PendingLinkRow = {
  canonical_url: string;
  id: number;
  url: string;
};

type NextAttemptNumberRow = {
  next_attempt_number: string;
};

type CaptureTarget = {
  canonicalUrl: string;
  id: number;
  url: string;
};

type PollerDependencies = Parameters<typeof runIncrementalPoll>[0];

type CaptureLinksRepository = {
  listRetryableFailedLinks(limit: number): Promise<LinkRecord[]>;
  markLinkCaptured(linkId: number, input: MarkLinkCapturedInput): Promise<unknown>;
  markLinkFailed(linkId: number, input: MarkLinkFailedInput): Promise<unknown>;
};

type AttemptsRepository = {
  createCaptureAttempt(input: CreateCaptureAttemptInput): Promise<{ id: number }>;
  finishCaptureAttempt(
    attemptId: number,
    input: FinishCaptureAttemptInput,
  ): Promise<unknown>;
};

type CaptureFn = (url: string) => Promise<CaptureResult>;

export type CaptureAdapterMap = Partial<Record<CaptureAdapterName, CaptureFn>>;

export type CaptureQueueDependencies = {
  attempts: AttemptsRepository;
  captureAdapters: CaptureAdapterMap;
  db: Queryable;
  links: CaptureLinksRepository;
  now?: (() => Date) | undefined;
};

export type PollJobDependencies = Omit<PollerDependencies, 'links'> &
  CaptureQueueDependencies & {
    links: PollerDependencies['links'] & CaptureLinksRepository;
  };

type ProcessCaptureQueueOptions = {
  failedLimit?: number;
  includeFailed: boolean;
  includePending: boolean;
  jobName: 'backfill' | 'poll' | 'retry-failures';
};

type NormalizedCaptureError = {
  errorCode: string;
  errorMessage: string;
  httpStatus: number | null;
  responseMetadata: Record<string, unknown>;
};

const ALL_FAILED_LIMIT = 2_147_483_647;

function normalizeErrorCode(name: string | undefined): string {
  if (name === undefined || name === '' || name === 'Error') {
    return 'capture_failed';
  }

  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

async function listPendingLinks(db: Queryable): Promise<CaptureTarget[]> {
  const result = await db.query<PendingLinkRow>(
    `
      select id, url, canonical_url
      from sl_links
      where status = 'pending'
      order by updated_at asc, id asc
    `,
  );

  return result.rows.map((row) => ({
    id: row.id,
    url: row.url,
    canonicalUrl: row.canonical_url,
  }));
}

async function getNextAttemptNumber(db: Queryable, linkId: number): Promise<number> {
  const result = await db.query<NextAttemptNumberRow>(
    `
      select coalesce(max(attempt_number), 0) + 1 as next_attempt_number
      from sl_capture_attempts
      where link_id = $1
    `,
    [linkId],
  );

  return Number.parseInt(result.rows[0]?.next_attempt_number ?? '1', 10);
}

function getCaptureFn(
  captureAdapters: CaptureAdapterMap,
  url: string,
): { adapterName: CaptureAdapterName; capture: CaptureFn } {
  const adapterName = routeCaptureAdapter(url);
  const capture = captureAdapters[adapterName];

  if (capture === undefined) {
    throw new Error(`No capture adapter configured for ${adapterName}`);
  }

  return {
    adapterName,
    capture,
  };
}

function normalizeCaptureError(error: unknown): NormalizedCaptureError {
  if (error instanceof FetchResourceError) {
    return {
      errorCode: 'fetch_failed',
      errorMessage: error.message,
      httpStatus: error.httpStatus,
      responseMetadata: {
        contentType: error.contentType,
        finalUrl: error.finalUrl,
      },
    };
  }

  if (error instanceof Error) {
    return {
      errorCode: normalizeErrorCode(error.name),
      errorMessage: error.message,
      httpStatus: null,
      responseMetadata: {},
    };
  }

  return {
    errorCode: 'capture_failed',
    errorMessage: String(error),
    httpStatus: null,
    responseMetadata: {},
  };
}

function buildSuccessMetadata(result: CaptureResult): Record<string, unknown> {
  return {
    adapter: result.adapter,
    contentType: result.contentType,
    finalUrl: result.finalUrl,
    mediaCount: result.media.length,
  };
}

async function captureLink(
  deps: CaptureQueueDependencies,
  target: CaptureTarget,
  jobName: ProcessCaptureQueueOptions['jobName'],
): Promise<void> {
  const { adapterName, capture } = getCaptureFn(deps.captureAdapters, target.url);
  const startedAt = deps.now?.() ?? new Date();
  const attemptNumber = await getNextAttemptNumber(deps.db, target.id);
  const attempt = await deps.attempts.createCaptureAttempt({
    linkId: target.id,
    url: target.url,
    canonicalUrl: target.canonicalUrl,
    adapter: adapterName,
    attemptNumber,
    status: 'started',
    requestMetadata: {
      job: jobName,
      routedAdapter: adapterName,
    },
    startedAt,
  });

  try {
    const result = await capture(target.url);
    const finishedAt = deps.now?.() ?? new Date();

    await deps.links.markLinkCaptured(target.id, {
      adapter: result.adapter,
      author: result.author,
      capturedAt: finishedAt,
      contentType: result.contentType,
      finalUrl: result.finalUrl,
      httpStatus: result.httpStatus,
      normalizedMarkdown: result.normalizedMarkdown,
      publishedAt: result.publishedAt,
      rawHtml: result.rawHtml,
      rawPayload: result.rawPayload,
      readableText: result.readableText,
      title: result.title,
    });
    await deps.attempts.finishCaptureAttempt(attempt.id, {
      status: 'captured',
      httpStatus: result.httpStatus,
      responseMetadata: buildSuccessMetadata(result),
      finishedAt,
    });
  } catch (error) {
    const finishedAt = deps.now?.() ?? new Date();
    const normalized = normalizeCaptureError(error);

    await deps.attempts.finishCaptureAttempt(attempt.id, {
      status: 'failed',
      httpStatus: normalized.httpStatus,
      errorCode: normalized.errorCode,
      errorMessage: normalized.errorMessage,
      responseMetadata: normalized.responseMetadata,
      finishedAt,
    });
    await deps.links.markLinkFailed(target.id, {
      errorCode: normalized.errorCode,
      errorMessage: normalized.errorMessage,
    });
  }
}

export async function processCaptureQueue(
  deps: CaptureQueueDependencies,
  options: ProcessCaptureQueueOptions,
): Promise<void> {
  const pendingTargets = options.includePending ? await listPendingLinks(deps.db) : [];
  const failedTargets = options.includeFailed
    ? (
        await deps.links.listRetryableFailedLinks(options.failedLimit ?? ALL_FAILED_LIMIT)
      ).map((link) => ({
        id: link.id,
        url: link.url,
        canonicalUrl: link.canonicalUrl,
      }))
    : [];
  const targets = [...pendingTargets, ...failedTargets];
  const uniqueTargets = new Map<number, CaptureTarget>();

  for (const target of targets) {
    uniqueTargets.set(target.id, target);
  }

  for (const target of uniqueTargets.values()) {
    await captureLink(deps, target, options.jobName);
  }
}

export async function runPollJob(deps: PollJobDependencies): Promise<void> {
  const pollInput: Parameters<typeof runIncrementalPoll>[0] = {
    slack: deps.slack,
    links: deps.links,
    cursors: deps.cursors,
    slackTeamId: deps.slackTeamId,
  };

  if (deps.now) {
    pollInput.now = deps.now;
  }

  if (deps.channelConcurrency !== undefined) {
    pollInput.channelConcurrency = deps.channelConcurrency;
  }

  await runIncrementalPoll(pollInput);

  await processCaptureQueue(deps, {
    includePending: true,
    includeFailed: false,
    jobName: 'poll',
  });
}
