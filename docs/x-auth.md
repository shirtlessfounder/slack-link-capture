# X API Auth

The X adapter now uses the X API with a bearer token from the X developer portal. It no longer depends on Playwright browser storage state for normal post capture.

## Required env var

Set this anywhere the worker reads its environment:

```bash
export X_BEARER_TOKEN=your-x-bearer-token
```

This is the token copied from the X developer dashboard under your project or app `Keys and tokens` page.

## How to get the bearer token

1. Open your X developer project.
2. Go to `Keys and tokens`.
3. Copy the `Bearer Token`.
4. Store it in your shell env, cron env, or `.env` file as `X_BEARER_TOKEN`.

## Optional legacy env var

`X_STORAGE_STATE_PATH` is still accepted as an optional env var for compatibility with older local setups, but it is not required for the API-backed X adapter.

## Store it on the AWS host

Recommended pattern:

```bash
export X_BEARER_TOKEN=your-x-bearer-token
```

If you use a shell wrapper or env file for cron, put the same variable there instead of committing it to the repository.

## Failure signals

Common failures that usually point to X API auth or access issues:

- `X capture requires X_BEARER_TOKEN for X API lookup`
- `X capture failed ... X API returned HTTP 401`
- `X capture failed ... X API returned HTTP 403`
- `X capture failed ... Could not find tweet with id ...`

When those appear:

1. confirm the bearer token is present in the environment
2. confirm the token has access to the X API product/tier you expect
3. rotate/regenerate the token if needed
