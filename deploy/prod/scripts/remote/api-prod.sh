# shellcheck shell=bash
# Staging API -> production: backup of src+dist (and a database dump when this release has none yet),
# copy of the staging src, build, migrations, recreate crm2-app, health check. Any failure puts the old
# src+dist back (and the old container back up, if it was already recreated).
# Vars: STAMP, EXPECT_API, COMMIT
no_builds
B="$BK/api-$STAMP"
[ ! -e "$B" ] || fail "$B already exists: give another --stamp"
expect_hash "staging API" "api:$STAGING_API" "$EXPECT_API"
[ -f "$STAGING_API/dist/main.js" ] || fail "staging has no build: run the stage step first"

if ls "$BK"/db-before-*-"$STAMP".dump >/dev/null 2>&1; then
  say "database dump of this release: $(ls "$BK"/db-before-*-"$STAMP".dump | head -1 || true)"
else
  db_dump api
fi

mkdir -p "$B" "$REL"
cp -a "$PROD_API/src" "$PROD_API/dist" "$B/"
treetool manifest "api:$PROD_API" > "$B/before.manifest"
docker logs crm2-app 2>&1 | strip_ansi | grep -oE 'Mapped \{[^}]*\}' | sort -u > "$B/routes.before" || true
release_line "$STAMP api $B commit=$COMMIT api=$EXPECT_API"
say "backup: $B (src, dist)"

restore() {
  rsync -a --delete "$B/src/" "$PROD_API/src/"
  rsync -a --delete "$B/dist/" "$PROD_API/dist/"
}

rsync -a --delete "$STAGING_API/src/" "$PROD_API/src/"
got="$(tree_hash "api:$PROD_API")"
[ "$got" = "$EXPECT_API" ] || { restore; fail "production sources after the copy are ${got:0:12}, not ${EXPECT_API:0:12} (package.json / tsconfig differ?): restored, nothing else changed"; }

say "production: nest build"
if ! heavy docker run --rm -v "$PROD_API:/app" -w /app "$API_IMAGE" npx nest build > "$CRM2/build-api.log" 2>&1 </dev/null; then
  tail -30 "$CRM2/build-api.log" || true
  restore
  fail "production build: src and dist restored, the running API was not restarted"
fi

say "production: migrations"
if ! compose run --rm --no-deps -T crm2-app npx typeorm -d dist/datasource.js migration:run > "$CRM2/migrate.log" 2>&1 </dev/null; then
  tail -30 "$CRM2/migrate.log" || true
  restore
  fail "production migrations (they run in one transaction: none applied): src and dist restored, the running API was not restarted"
fi
grep -E "Migration .* has been|No migrations" "$CRM2/migrate.log" | tail -20 || true

say "production: recreating crm2-app"
compose up -d --no-deps --force-recreate crm2-app > "$CRM2/up-api.log" 2>&1 </dev/null || tail -20 "$CRM2/up-api.log" || true
if ! wait_api crm2-app 60; then
  docker logs --tail 40 crm2-app 2>&1 | strip_ansi | clip 300 || true
  say "THE NEW API DOES NOT ANSWER: putting back $B"
  restore
  compose up -d --no-deps --force-recreate crm2-app > "$CRM2/up-api.log" 2>&1 </dev/null || tail -20 "$CRM2/up-api.log" || true
  if wait_api crm2-app 60; then say "the old API answers again"; else say "THE OLD API DOES NOT ANSWER EITHER: docker logs crm2-app"; fi
  release_line "$STAMP api-rolled-back $B"
  fail "API not deployed (code rolled back). The migrations of this release stay in the database; its dump: $(ls "$BK"/db-before-*-"$STAMP".dump 2>/dev/null | head -1 || true)"
fi
say "production API answers"

treetool manifest "api:$PROD_API" > "$REL/api-src.manifest.new"
mv "$REL/api-src.manifest.new" "$REL/api-src.manifest"
cp "$REL/api-src.manifest" "$B/deployed.manifest"
docker logs crm2-app 2>&1 | strip_ansi | grep -oE 'Mapped \{[^}]*\}' | sort -u > "$B/routes.after" || true
say "routes: $(wc -l < "$B/routes.after") mapped, $(comm -13 "$B/routes.before" "$B/routes.after" | wc -l) new, $(comm -23 "$B/routes.before" "$B/routes.after" | wc -l) gone"
comm -13 "$B/routes.before" "$B/routes.after" | sed 's/^/    new: /' | head -60 || true
comm -23 "$B/routes.before" "$B/routes.after" | sed 's/^/    gone: /' | head -30 || true
say "site $(http_code "$PUBLIC_URL/"), API health $(http_code "$PUBLIC_URL/api/v1/health")"
