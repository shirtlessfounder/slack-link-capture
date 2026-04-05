import { fileURLToPath } from 'node:url';

import { logger } from './observability/logger';

export async function runCli(args: string[] = process.argv.slice(2)): Promise<void> {
  const command = args[0];

  if (command === 'backfill') {
    throw new Error('Not implemented');
  }

  if (command === 'poll') {
    throw new Error('Not implemented');
  }

  if (command === 'retry-failures') {
    throw new Error('Not implemented');
  }

  throw new Error(`Unknown command: ${command}`);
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
