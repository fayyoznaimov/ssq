# shellcheck shell=bash
# The tree -> the QA stand ($QA/repo; node_modules, builds, uploads and the stand's own files there are
# kept), then its API is rebuilt and restarted by $QA/qa-rebuild.sh (database and mail server state stay).
# Same as the old qa-sync.sh + qa-rebuild.sh.   stdin: tar of the whole tree.   Vars: EXPECT_API, EXPECT_CLIENT
no_builds
mkdir -p "$QA/repo"
rm -rf "$QA/incoming" && mkdir -p "$QA/incoming"
tar xf - --no-same-owner -C "$QA/incoming"
[ -f "$QA/incoming/parisahon-api/src/main.ts" ] || fail "the tree did not arrive"
rsync -a --delete --exclude node_modules --exclude dist --exclude "public/uploads" --exclude "local/dev/tools" \
  --exclude "local/dev/screens" --exclude "local/dev/env.sh" --exclude "local/dev/.last-green" --exclude keys \
  "$QA/incoming/" "$QA/repo/"
rm -rf "$QA/incoming"
find "$QA/repo" -name "*.sh" -exec chmod +x {} +
chmod +x "$QA/repo/local/fake-claude/claude" "$QA/repo"/local/checks/*.py 2>/dev/null || true
if [ -f "$QA/env.sh" ]; then cp "$QA/env.sh" "$QA/repo/local/dev/env.sh"; fi
say "synced: $(find "$QA/repo" -type f -not -path "*/node_modules/*" | wc -l) files"
expect_hash "QA stand API" "api:$QA/repo/parisahon-api" "$EXPECT_API"
expect_hash "QA stand client" "client:$QA/repo/parisahon-client/app" "$EXPECT_CLIENT"

say "QA stand: rebuilding its API (qa-rebuild.sh)"
heavy "$QA/qa-rebuild.sh" > "$QA/rebuild.log" 2>&1 </dev/null || { tail -30 "$QA/rebuild.log" || true; fail "qa-rebuild.sh (log: $QA/rebuild.log)"; }
tail -4 "$QA/rebuild.log" | cut -c1-200
if grep -qiE 'QueryFailedError|migration.*fail|error:' "$QA/rebuild.log"; then
  say "WARNING: the rebuild log mentions an error (the schema set will tell): $QA/rebuild.log"
fi
