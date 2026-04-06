import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  SLACK_BOT_TOKEN: z.string().min(1),
  SLACK_TEAM_ID: z.string().min(1),
  X_BEARER_TOKEN: z.string().min(1),
  X_STORAGE_STATE_PATH: z.string().min(1).optional(),
  BACKFILL_DAYS: z.coerce.number().int().positive().default(30),
  POLL_INTERVAL_MINUTES: z.coerce.number().int().positive().default(10),
  AWS_RDS_CA_CERT_PATH: z.string().optional(),
  SCRAPE_USER_AGENT: z.string().default('slack-link-capture/1.0'),
});

export type AppEnv = {
  databaseUrl: string;
  slackBotToken: string;
  slackTeamId: string;
  xBearerToken: string;
  xStorageStatePath: string | undefined;
  backfillDays: number;
  pollIntervalMinutes: number;
  awsRdsCaCertPath: string | undefined;
  scrapeUserAgent: string;
};

export function loadEnv(input: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = EnvSchema.parse(input);

  return {
    databaseUrl: parsed.DATABASE_URL,
    slackBotToken: parsed.SLACK_BOT_TOKEN,
    slackTeamId: parsed.SLACK_TEAM_ID,
    xBearerToken: parsed.X_BEARER_TOKEN,
    xStorageStatePath: parsed.X_STORAGE_STATE_PATH,
    backfillDays: parsed.BACKFILL_DAYS,
    pollIntervalMinutes: parsed.POLL_INTERVAL_MINUTES,
    awsRdsCaCertPath: parsed.AWS_RDS_CA_CERT_PATH,
    scrapeUserAgent: parsed.SCRAPE_USER_AGENT,
  };
}
