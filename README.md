# slack-link-capture

`slack-link-capture` is a standalone TypeScript worker that polls a Slack workspace, extracts links from accessible conversations, canonicalizes and hard-dedupes them, captures each link once, and stores the archive in Postgres.

## Local setup

Install dependencies, then load the required environment into your shell before running CLI commands:

```bash
pnpm install
cp .env.example .env.local
$EDITOR .env.local
set -a
source .env.local
set +a
```

Required env vars:

- `DATABASE_URL`
- `SLACK_BOT_TOKEN`
- `SLACK_TEAM_ID`
- `X_BEARER_TOKEN`

Optional env vars:

- `X_STORAGE_STATE_PATH`
- `BACKFILL_DAYS`
- `POLL_INTERVAL_MINUTES`
- `SCRAPE_USER_AGENT`
- `AWS_RDS_CA_CERT_PATH`

For X API auth setup, see [docs/x-auth.md](docs/x-auth.md).

Slack bot scope note:

- public channel polling now expects `channels:join` so the bot can auto-join public channels before reading history
- private channels still require the app to be explicitly invited

## Local Postgres

Start the bundled Postgres container:

```bash
docker compose up -d postgres
```

If Docker is unavailable locally, point `DATABASE_URL` at an existing Postgres on `localhost:54329`:

```bash
export DATABASE_URL=postgres://postgres:postgres@localhost:54329/slack_link_capture
```

## Migrations

Apply the schema before running jobs:

```bash
pnpm migrate
```

## Running jobs

Backfill the last day of accessible Slack history:

```bash
pnpm cli backfill --days 1
```

Run one incremental poll:

```bash
pnpm cli poll
```

Retry a limited batch of failed captures:

```bash
pnpm cli retry-failures --limit 5
```

## Ops docs

- X auth setup: [docs/x-auth.md](docs/x-auth.md)
- AWS cron runbook: [docs/aws-cron.md](docs/aws-cron.md)
- Operator smoke script: [`scripts/smoke.sh`](scripts/smoke.sh)
