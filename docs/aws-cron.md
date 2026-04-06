# AWS Cron Runbook

This service is intended to run from cron on a single AWS host. The examples below assume the repo lives at `/opt/slack-link-capture`, `pnpm` is installed at `/usr/local/bin/pnpm`, and logs are written under `/var/log/slack-link-capture`.

## Required environment variables

Set these in the crontab or in the shell wrapper that launches the worker:

- `DATABASE_URL`
- `SLACK_BOT_TOKEN`
- `SLACK_TEAM_ID`
- `X_STORAGE_STATE_PATH`

Optional environment variables:

- `BACKFILL_DAYS`
- `POLL_INTERVAL_MINUTES`
- `SCRAPE_USER_AGENT`
- `AWS_RDS_CA_CERT_PATH`

Example crontab environment block:

```cron
PATH=/usr/local/bin:/usr/bin:/bin
DATABASE_URL=postgres://postgres:postgres@db-host:5432/slack_link_capture
SLACK_BOT_TOKEN=xoxb-...
SLACK_TEAM_ID=T12345678
X_STORAGE_STATE_PATH=/opt/slack-link-capture/secrets/x-storage-state.json
SCRAPE_USER_AGENT=slack-link-capture/1.0
AWS_RDS_CA_CERT_PATH=/opt/slack-link-capture/certs/rds-ca.pem
```

For the X storage state file setup, see [x-auth.md](x-auth.md).

## Dependency install

1. Install Node.js 22 and `pnpm` on the host.
2. Check out the repo to `/opt/slack-link-capture`.
3. Install package dependencies and the Playwright browser used by the X adapter:

```bash
cd /opt/slack-link-capture
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

4. Create the log directory:

```bash
sudo mkdir -p /var/log/slack-link-capture
sudo chown "$USER" /var/log/slack-link-capture
```

5. Run migrations after the environment variables above are available:

```bash
cd /opt/slack-link-capture
/usr/local/bin/pnpm migrate
```

## Logs

- Poll log: `/var/log/slack-link-capture/poll.log`
- Backfill log: `/var/log/slack-link-capture/backfill.log`
- Retry log: `/var/log/slack-link-capture/retry-failures.log`

## Cron entry

Poll every 10 minutes:

```cron
*/10 * * * * cd /opt/slack-link-capture && /usr/local/bin/pnpm cli poll >> /var/log/slack-link-capture/poll.log 2>&1
```

Run one-off operator commands from the checkout when needed:

```bash
cd /opt/slack-link-capture
/usr/local/bin/pnpm cli backfill --days 1 >> /var/log/slack-link-capture/backfill.log 2>&1
/usr/local/bin/pnpm cli retry-failures --limit 5 >> /var/log/slack-link-capture/retry-failures.log 2>&1
```
