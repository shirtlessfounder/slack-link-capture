# slack-link-capture

Standalone TypeScript worker for ingesting, deduping, and storing links shared in Slack.

## Current Scope

Chunk 1 builds the project scaffold, environment parsing, Postgres migrations, and the raw SQL repository layer. Slack polling and capture adapters are intentionally not implemented yet.

## Local Development

```bash
pnpm install
docker compose up -d postgres
DATABASE_URL=postgres://postgres:postgres@localhost:54329/slack_link_capture pnpm migrate
pnpm test
pnpm typecheck
```
