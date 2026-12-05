#!/usr/bin/env bash
# Restore drill: proves a production backup can be restored, and that you know how long it takes.
# Needs Cloudflare access (`npx wrangler login`). Run from worker/.   Usage: scripts/restore-drill.sh [source-db] [target-db]
#
# It exports the SOURCE database (default tap-in-db) to a file, loads it into an EMPTY TARGET database (default tap-in-staging, named in
# wrangler.jsonc), then compares the row count of every table in both. It never writes to the source, and refuses to write to a target
# that already holds data or that is the source.
#
# Privacy: the export holds real personal data. Do the first drill BEFORE real users sign up (the rows are then only test data), or restore
# into a scratch database that you delete straight afterwards. The export file is deleted at the end unless KEEP_EXPORT=1.
set -euo pipefail
SRC="${1:-tap-in-db}"; DST="${2:-tap-in-staging}"
[ "$SRC" != "$DST" ] || { echo "Source and target must differ."; exit 2; }
FILE="$(mktemp -t tap-in-restore-XXXXXX).sql"
trap '[ "${KEEP_EXPORT:-0}" = 1 ] || rm -f "$FILE"' EXIT
d1() { npx wrangler d1 "$@"; }
count() { d1 execute "$1" --remote --json --command "SELECT COUNT(*) AS n FROM \"$2\"" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].results[0].n))'; }
tables() { d1 execute "$1" --remote --json --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>JSON.parse(s)[0].results.forEach(r=>console.log(r.name)))'; }

echo "== 1/4 Time Travel retention on $SRC"; d1 time-travel info "$SRC" || echo "(could not read Time Travel info: check the plan's retention)"
START=$(date +%s)
echo "== 2/4 Exporting $SRC"; d1 export "$SRC" --remote --output="$FILE"; echo "   $(wc -c < "$FILE") bytes"
echo "== 3/4 Loading into $DST"
for t in $(tables "$DST"); do
  [ "$(count "$DST" "$t")" = 0 ] || { echo "Refusing: $DST already has rows in $t. Use an empty database."; exit 3; }
done
d1 execute "$DST" --remote --file="$FILE"
echo "== 4/4 Comparing row counts"; BAD=0
for t in $(tables "$SRC"); do
  a=$(count "$SRC" "$t"); b=$(count "$DST" "$t")
  if [ "$a" = "$b" ]; then printf '   ok   %-28s %s\n' "$t" "$a"; else printf '   DIFF %-28s source %s, restored %s\n' "$t" "$a" "$b"; BAD=1; fi
done
SECS=$(( $(date +%s) - START ))
echo
if [ "$BAD" = 0 ]; then echo "RESTORE VERIFIED in ${SECS}s. Now add a line to docs/RESTORE_LOG.md: date $(date +%F), source $SRC, target $DST, ${SECS}s, who ran it."
else echo "RESTORE DID NOT MATCH. Do not log this as a pass."; exit 1; fi
