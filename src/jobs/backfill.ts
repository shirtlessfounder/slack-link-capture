import { runBackfill } from '../slack/poller';

import { processCaptureQueue, type CaptureQueueDependencies } from './poll';

type BackfillPollerDependencies = Parameters<typeof runBackfill>[0];

export type BackfillJobDependencies = Omit<BackfillPollerDependencies, 'backfillDays' | 'links'> &
  CaptureQueueDependencies & {
    links: BackfillPollerDependencies['links'] & CaptureQueueDependencies['links'];
  };

export async function runBackfillJob(
  deps: BackfillJobDependencies,
  input: { days: number },
): Promise<void> {
  if (!Number.isInteger(input.days) || input.days <= 0) {
    throw new Error('backfill days must be a positive integer');
  }

  const backfillInput: Parameters<typeof runBackfill>[0] = {
    slack: deps.slack,
    links: deps.links,
    cursors: deps.cursors,
    slackTeamId: deps.slackTeamId,
    backfillDays: input.days,
  };

  if (deps.now) {
    backfillInput.now = deps.now;
  }

  if (deps.channelConcurrency !== undefined) {
    backfillInput.channelConcurrency = deps.channelConcurrency;
  }

  await runBackfill(backfillInput);

  await processCaptureQueue(deps, {
    includePending: true,
    includeFailed: false,
    jobName: 'backfill',
  });
}
