import { processCaptureQueue, type CaptureQueueDependencies } from './poll';

export type RetryFailuresJobDependencies = CaptureQueueDependencies;

export async function runRetryFailuresJob(
  deps: RetryFailuresJobDependencies,
  input: { limit: number },
): Promise<void> {
  if (!Number.isInteger(input.limit) || input.limit <= 0) {
    throw new Error('retry-failures limit must be a positive integer');
  }

  await processCaptureQueue(deps, {
    includePending: false,
    includeFailed: true,
    failedLimit: input.limit,
    jobName: 'retry-failures',
  });
}
