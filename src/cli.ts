import { fileURLToPath } from 'node:url';

import { captureGenericUrl } from './capture/adapters/generic-adapter';
import { captureGitHubUrl } from './capture/adapters/github-adapter';
import { capturePdfUrl } from './capture/adapters/pdf-adapter';
import { captureSubstackUrl } from './capture/adapters/substack-adapter';
import { captureXUrl } from './capture/adapters/x-adapter';
import { loadEnv } from './config/env';
import { createPool } from './db/pool';
import { createAttemptsRepository } from './db/repositories/attempts-repository';
import { createCursorsRepository } from './db/repositories/cursors-repository';
import { createLinksRepository } from './db/repositories/links-repository';
import { runBackfillJob } from './jobs/backfill';
import { type CaptureAdapterMap } from './jobs/poll';
import { runPollJob } from './jobs/poll';
import { runRetryFailuresJob } from './jobs/retry-failures';
import { logger } from './observability/logger';
import { createSlackClient } from './slack/client';

function parsePositiveInteger(rawValue: string | undefined, flagName: string): number {
  if (rawValue === undefined) {
    throw new Error(`${flagName} requires a value`);
  }

  const value = Number.parseInt(rawValue, 10);

  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${flagName} must be a positive integer`);
  }

  return value;
}

function parseBackfillArgs(args: string[], defaultDays: number): { days: number } {
  if (args.length === 0) {
    return { days: defaultDays };
  }

  if (args.length === 2 && args[0] === '--days') {
    return {
      days: parsePositiveInteger(args[1], '--days'),
    };
  }

  throw new Error('Usage: pnpm cli backfill --days <positive-integer>');
}

function parsePollArgs(args: string[]): void {
  if (args.length > 0) {
    throw new Error('Usage: pnpm cli poll');
  }
}

function parseRetryFailuresArgs(args: string[]): { limit: number } {
  if (args.length === 0) {
    return { limit: 100 };
  }

  if (args.length === 2 && args[0] === '--limit') {
    return {
      limit: parsePositiveInteger(args[1], '--limit'),
    };
  }

  throw new Error('Usage: pnpm cli retry-failures --limit <positive-integer>');
}

function createCaptureAdapters(): CaptureAdapterMap {
  const env = loadEnv();

  return {
    generic: (url) => captureGenericUrl(url, { userAgent: env.scrapeUserAgent }),
    github: (url) => captureGitHubUrl(url, { userAgent: env.scrapeUserAgent }),
    pdf: (url) => capturePdfUrl(url, { userAgent: env.scrapeUserAgent }),
    substack: (url) => captureSubstackUrl(url, { userAgent: env.scrapeUserAgent }),
    x: (url) =>
      captureXUrl(url, {
        environment: {
          ...process.env,
          X_STORAGE_STATE_PATH: env.xStorageStatePath,
        },
      }),
  };
}

export async function runCli(args: string[] = process.argv.slice(2)): Promise<void> {
  const command = args[0];
  const env = loadEnv();
  const pool = createPool(env.databaseUrl, {
    awsRdsCaCertPath: env.awsRdsCaCertPath,
  });
  const links = createLinksRepository(pool);
  const attempts = createAttemptsRepository(pool);
  const captureAdapters = createCaptureAdapters();

  try {
    if (command === 'backfill') {
      const slack = createSlackClient(env.slackBotToken);
      const cursors = createCursorsRepository(pool);
      const input = parseBackfillArgs(args.slice(1), env.backfillDays);

      await runBackfillJob(
        {
          db: pool,
          slack,
          links,
          cursors,
          attempts,
          slackTeamId: env.slackTeamId,
          captureAdapters,
        },
        input,
      );
      return;
    }

    if (command === 'poll') {
      parsePollArgs(args.slice(1));
      const slack = createSlackClient(env.slackBotToken);
      const cursors = createCursorsRepository(pool);

      await runPollJob({
        db: pool,
        slack,
        links,
        cursors,
        attempts,
        slackTeamId: env.slackTeamId,
        captureAdapters,
      });
      return;
    }

    if (command === 'retry-failures') {
      const input = parseRetryFailuresArgs(args.slice(1));

      await runRetryFailuresJob(
        {
          db: pool,
          links,
          attempts,
          captureAdapters,
        },
        input,
      );
      return;
    }

    throw new Error(`Unknown command: ${command}`);
  } finally {
    await pool.end();
  }
}

const isMainModule =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  runCli().catch((error: unknown) => {
    logger.error('cli command failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  });
}
