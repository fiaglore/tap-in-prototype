# Restore drill log

Every real restore test goes here, one line each (see `docs/RUNBOOK.md` section 4D). A restore that was never tried is not a backup.
Run it with `cd worker && scripts/restore-drill.sh` (it compares the row count of every table and prints how long it took).

| Date | Source | Target | Took | Result | Run by | Notes |
|---|---|---|---|---|---|---|
| _not yet run_ | | | | | | Needs Cloudflare access: first create the staging database (see `worker/wrangler.jsonc`). Do the first drill before real users sign up. |

Next drill due: one quarter after the last line above.
