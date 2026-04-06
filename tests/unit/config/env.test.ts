import { describe, expect, it } from 'vitest';

import { loadEnv } from '../../../src/config/env';

describe('loadEnv', () => {
  it('parses required environment variables', () => {
    const env = loadEnv({
      DATABASE_URL: 'postgres://localhost/test',
      SLACK_BOT_TOKEN: 'xoxb-test',
      SLACK_TEAM_ID: 'T123',
      X_BEARER_TOKEN: 'x-bearer-test',
    });

    expect(env.slackBotToken).toBe('xoxb-test');
    expect(env.xBearerToken).toBe('x-bearer-test');
    expect(env.backfillDays).toBe(30);
    expect(env.pollIntervalMinutes).toBe(10);
  });
});
