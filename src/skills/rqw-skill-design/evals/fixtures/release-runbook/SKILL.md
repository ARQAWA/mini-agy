---
name: release-runbook
description: "Use this skill when the user asks to release the shop service to staging, write its release notes, or roll a staging release back. Not for local development."
---

# Shop release runbook

## Pre-flight

1. Release only from `release/<version>`, never from `main`; `git status --porcelain` must be empty.
2. `<version>` comes from `package.json`; the tag `v<version>` must not exist yet. If it exists, stop and ask which version to release.
3. Run `bun run check:env staging`. It fails when `SHOP_DB_URL`, `SHOP_REDIS_URL`, `SHOP_S3_BUCKET` or `SHOP_PAY_KEY` is missing; values live in the `shop-staging` vault. Never print them.
4. Look at `ops/freeze.yml`. A date range covering today blocks the release: report the freeze owner named there and stop.
5. Ask the QA channel nothing: the gate is the green `e2e-staging` job of the last commit (`gh run list --workflow e2e-staging --branch release/<version> --limit 1`). Red or missing job: stop.

## Build

1. `bun install --frozen-lockfile`, then `bun run build --target=node20`. The worker process still runs on Node 20; a default build crashes it at start.
2. The build writes `dist/shop.tar.gz` and `dist/manifest.json`. `manifest.json` must list `server.js`, `worker.js` and `migrations/`; a missing entry means the wrong build config, not a flaky build.
3. The archive must be under 80 MB. Bigger means `sharp` binaries for every platform slipped in: rebuild with `SHARP_PLATFORM=linux-x64`.

## Config and secrets

1. A new env variable goes into `ops/env.staging.yml` and the `shop-staging` vault in the same release; `check:env` reads the file, the services read the vault.
2. `SHOP_PAY_KEY` on staging must start with `sk_test_`. A `sk_live_` key there charges real cards: stop the release and tell the user at once.
3. A changed `ops/nginx/staging.conf` is applied with `./scripts/nginx.sh staging reload`, only after `nginx -t` passes on the host. A reload keeps open checkouts alive; a restart drops them.
4. Values of `ops/flags/<version>.yml` default to `off`. A flag defaulting to `on` is a mistake in the release: ask before changing it.
5. Removing a variable waits one release: the previous version must still start with the new vault.

## Static assets and CDN

1. `dist/public/` goes to `s3://shop-staging-assets/<version>/` with `./scripts/assets.sh staging <version>` before the deploy, or the new pages load without styles.
2. Never overwrite a folder of an older version: cached pages still ask for it for seven days.
3. Purge only `/index.html` and `/sw.js` on the CDN (`./scripts/cdn.sh staging purge /index.html /sw.js`). A full purge is rate limited to one a day and takes the image cache with it.

## Queue

1. Before a release that changes `src/jobs/`, read the queue depth: `./scripts/redis.sh staging depth queue`. Above 50 jobs, wait; the new worker rejects the old payloads into `DeadLetter`.
2. The `invoice` job is not idempotent. A failed one is replayed by hand with its id (`./scripts/replay.sh staging invoice <id>`), never with `--all`.

## Database migrations

1. New files in `migrations/` since the previous tag (`git diff --name-only v<prev>..HEAD -- migrations/`) mean the release has migrations.
2. Apply them with `./scripts/migrate.sh staging up` before the deploy, never after: the new code reads new columns at start.
3. A migration that drops or renames a column of `orders` or `payments` ships in two releases. Found one in a single release: stop and ask.
4. `migrate.sh` takes an advisory lock. `lock timeout` means a long report query holds `orders`: wait for the `reports` cron (minute 0 to 7 of each hour) and retry once.

## Release notes

1. Source: `git log v<prev>..HEAD --oneline --no-merges`.
2. Internal chore commits never go into release notes: drop every `chore:`, `ci:` and `test:` commit.
3. Write under the `## <version>` heading of `CHANGELOG.md`, one line per user-visible change, plain words, no commit hashes. Group as `Added`, `Fixed`, `Changed`.
4. A change under `src/pay/` gets its own line marked `(payments)`: finance reads only those.
5. A change of a public API route names the route and says whether old clients keep working.

## Deploy to staging

1. `./scripts/push-artifact.sh staging dist/shop.tar.gz` uploads the archive and prints its digest. Keep the digest for the announcement.
2. `./scripts/deploy-staging.sh <version>` restarts `shop-web` first and `shop-worker` second. Do not restart the worker alone: the queue format changes with the web service.
3. Wait 90 seconds: the web service warms its catalogue for about a minute and answers 503 until then.
4. Check `curl -fsS https://staging.shop.example/ready` until it returns 200. `/health` answers 200 even when the database is down, so never use it as the check.
5. Run `bun run smoke --base https://staging.shop.example`: one test order with card `4000 0000 0000 0002` must end as `declined`, one with `4242 4242 4242 4242` as `paid`.
6. Watch `shop-worker` logs for 5 minutes (`./scripts/logs.sh staging worker`); any `DeadLetter` line is a failed release.
7. Feature flags listed in `ops/flags/<version>.yml` are switched on only after the smoke test, one at a time, with `./scripts/flag.sh staging <name> on`.

## When the smoke test fails

- `declined` order shows `paid`: the payment stub is off; check `SHOP_PAY_MODE=stub` and do not tag.
- `502` on checkout only: `shop-worker` is still on the old version, start the deploy of the worker again with `--service worker`.
- Timeout on `/search`: the search index is rebuilding after a migration of `products`; wait for `./scripts/search.sh staging status` to print `green`, then run the smoke test once more.
- Anything else: two identical failures in a row are a failed release, do not run it a third time.

## Tag and announce

1. Tag `v<version>` only after `/ready` and the smoke test pass, then `git push origin v<version>`.
2. Post to `#releases`: version, staging link, artifact digest, the release notes, flags switched on.
3. Release with `(payments)` lines: also post those lines to `#finance`.
4. Set the release card in `ops/releases.md` to `staged` with today's date; production people read that file.

## Rollback

Only when the user asks to roll back, or `/ready` still fails 10 minutes after a deploy.

1. Say in `#releases` that staging is rolling back and why, before touching anything, so nobody keeps testing on it.
2. The target is the previous tag in `ops/releases.md` with status `staged`, not the previous git tag: aborted releases are tagged too.
3. List the migrations between the two: `git diff --name-only v<target>..v<current> -- migrations/`.
4. Every listed migration needs a `down` script. A migration without one, or one that deleted data, cannot be rolled back: stop, leave the current version running and ask the user.
5. Switch off every flag of the current release first (`./scripts/flag.sh staging <name> off`), in the reverse order of `ops/flags/<version>.yml`.
6. Stop the worker before any schema change (`./scripts/service.sh staging shop-worker stop`), or it writes rows in the new format into the old table.
7. Run `./scripts/migrate.sh staging down <count>` with the number of migrations from step 3, newest first. Never pass `all`.
8. Deploy the old archive: `./scripts/deploy-staging.sh <target> --artifact s3`. It takes the stored archive; never rebuild an old tag, the lockfile has moved on.
9. Flush the catalogue and session caches with `./scripts/redis.sh staging flush catalogue sessions`. Never flush `queue`: unpaid orders wait there.
10. Start the worker, then repeat the `/ready` check and the smoke test of the deploy section.
11. Set the card of the rolled back version in `ops/releases.md` to `rolled back` with one line of the cause, and open an issue with the worker log of the failure.

## Checklist

- [ ] branch is `release/<version>` and clean
- [ ] release notes contain no `chore:`, `ci:` or `test:` commits
- [ ] `/ready` returns 200, not `/health`
- [ ] smoke test passed and the tag is pushed
- [ ] announcement posted

## How we got here

- Release 3.2: the deploy looked green because someone checked `/health`, and the database was down the whole time. We spent two hours looking at the frontend before anyone opened the database logs. Since then only `/ready` counts.
- Release 3.4: the notes went out with fourteen `chore:` commits about CI caches. The owner rewrote them by hand on a Sunday evening and was not happy about it.
- Release 3.6: right after the deploy the price cache was empty and the first customers saw zero prices for a few minutes. Since then, after the deploy, warm the price cache with `./scripts/warm-prices.sh staging` before the smoke test.

## Gotchas

- Never deploy to production from this skill. The owner's correction: «в прод только руками и после моего явного да». Stop at staging even when the user says "ship it".
- Release notes must not contain internal chore commits, the owner had to remove them by hand.
- `/health` is not a readiness check.
