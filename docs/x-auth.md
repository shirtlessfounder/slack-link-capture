# X Auth Storage State

The X adapter uses Playwright browser auth state from `X_STORAGE_STATE_PATH`. The file is sensitive: it contains cookies and local storage that can impersonate the logged-in X account. Do not commit it.

## Create a fresh storageState file

Option 1 is quickest when you already have access to the account in a local browser session:

```bash
mkdir -p /opt/slack-link-capture/secrets
cd /Users/dylanvu/slack-link-capture
pnpm exec playwright codegen https://x.com/home --save-storage=/opt/slack-link-capture/secrets/x-storage-state.json
```

When the Playwright browser opens:

1. Log in to X.
2. Open a post that the capture service should be able to read.
3. Close the browser window.

Closing the codegen browser writes the authenticated `storageState` JSON file.

Option 2 is better if you want an explicit scripted refresh:

```ts
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext();
const page = await context.newPage();

await page.goto('https://x.com/home');
// Complete login manually in the browser window.
await page.context().storageState({
  path: '/opt/slack-link-capture/secrets/x-storage-state.json',
});

await browser.close();
```

## Store it on the AWS host

Recommended host path:

```bash
sudo mkdir -p /opt/slack-link-capture/secrets
sudo chown "$USER" /opt/slack-link-capture/secrets
chmod 700 /opt/slack-link-capture/secrets
chmod 600 /opt/slack-link-capture/secrets/x-storage-state.json
```

Keep the file outside the repository checkout so it never shows up in git status or backups of the repo directory.

## Configure the service

Set the env var anywhere the worker reads its environment:

```bash
export X_STORAGE_STATE_PATH=/opt/slack-link-capture/secrets/x-storage-state.json
```

If you run the worker from cron, system env, or a shell wrapper, update that location with the same absolute path.

## Refresh procedure

1. Generate a replacement JSON file with one of the commands above.
2. Atomically move it into place:

```bash
mv /opt/slack-link-capture/secrets/x-storage-state.json.new \
  /opt/slack-link-capture/secrets/x-storage-state.json
```

3. Re-run the X contract test locally or the next scheduled capture on the host.

## Failure signals that usually mean auth expired

- The adapter throws `X capture failed ... no visible tweet text found`.
- The final page URL lands on `/i/flow/login` or another challenge/login page.
- The adapter times out navigating three times in a row on X URLs that previously worked.
- X returns a visible page error instead of tweet text.

When those appear, refresh the storageState file before investigating scraping logic.
