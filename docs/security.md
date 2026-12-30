# Security setup

What protects Berkut, and where each piece lives.

## Every pull request (`.github/workflows/ci.yml`)

| Check | What it catches |
| --- | --- |
| `build-and-test` | type errors, unit tests (`npm run test`), the production build |
| `rls-tests` | builds the database from `supabase/schema.sql` + every migration on a throwaway Postgres 17 and runs `supabase/tests/01_rls.sql`: who can read and write each table, that users can't promote themselves, that internal functions can't be called over the API |
| `e2e` | the production build in Chromium (desktop and phone), API answered from `tests/e2e/fixtures` (`npm run e2e`) |
| `security-scan` | Semgrep (code: default, TypeScript, React and secrets rule sets) and zizmor (GitHub Actions workflows, settings in `.github/zizmor.yml`) |
| `claude-review.yml` | Claude reviews the PR and comments inline (needs a secret, see below) |

Run the database tests locally against an empty, disposable database:
`DATABASE_URL=postgres://... npm run test:rls`.

## Patching (`.github/dependabot.yml`)

Dependabot opens grouped patch/minor PRs on Monday and Thursday; the
`dependabot-auto-merge` job merges them once every check passes. A release
must be 7 days old before a routine bump takes it. Security advisories skip
both the schedule and the cooldown once "Dependabot security updates" is on.

## Backups (`.github/workflows/backup.yml`)

Nightly at 02:17 UTC: Berkut's `public` tables (without the `shedwig_*`
tables of the other app sharing the project) and the auth accounts, encrypted
with `BACKUP_PASSPHRASE`, kept 30 days as a workflow artifact. Restore steps
are at the top of the workflow file.

## Database rules

- Every table has row-level security; the API's service role is the only
  writer for content, reports and admin actions.
- `016_lock_profile_role.sql`: users can't change their own role.
- `017_lock_down_functions.sql`: internal functions (`reset_weekly_xp`,
  trigger functions) can't be called through `/rest/v1/rpc`.
- Prod deltas archive rows instead of deleting them.

## Web

`public/_headers` (Cloudflare) and `vercel.json` (Vercel) send HSTS,
`nosniff`, a strict referrer policy, and forbid framing. API answers without
an explicit cache rule are `private, no-store`. API errors never include
database messages.

## Repository secrets

| Secret | Used by |
| --- | --- |
| `SUPABASE_DB_URL` | backup (Supabase "Session pooler" string) |
| `BACKUP_PASSPHRASE` | backup encryption |
| `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` | Claude PR review |

`SUPABASE_SERVICE_ROLE_KEY` lives in the hosting provider, never in GitHub.
