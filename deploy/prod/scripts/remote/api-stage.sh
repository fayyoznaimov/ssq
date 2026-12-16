# shellcheck shell=bash
# API of the tree -> staging: sources into $STAGING_API, nest build (production node_modules, read-only),
# migrations on the database copy crm_staging, restart crm2-staging. Production is not touched.
# stdin: tar of parisahon-api.   Vars: EXPECT_API
no_builds
rm -rf "$STAGING/new" && mkdir -p "$STAGING/new"
tar xf - --no-same-owner -C "$STAGING/new"
[ -f "$STAGING/new/parisahon-api/src/main.ts" ] || fail "the API sources did not arrive"
rsync -a --delete --exclude node_modules --exclude dist --exclude public --exclude logs --exclude keys --exclude .env \
  "$STAGING/new/parisahon-api/" "$STAGING_API/"
rm -rf "$STAGING/new"
expect_hash "staging API" "api:$STAGING_API" "$EXPECT_API"

say "staging: nest build"
heavy docker run --rm -v "$STAGING_API:/app" -v "$PROD_API/node_modules:/app/node_modules:ro" -w /app "$API_IMAGE" \
  npx nest build > "$STAGING/build.log" 2>&1 </dev/null \
  || { tail -40 "$STAGING/build.log" || true; fail "staging build (log: $STAGING/build.log)"; }

say "staging: migrations on crm_staging"
docker compose -f "$STAGING/compose.yml" run --rm --no-deps -T crm2-staging npx typeorm -d dist/datasource.js migration:run \
  > "$STAGING/migrate.log" 2>&1 </dev/null \
  || { tail -30 "$STAGING/migrate.log" || true; fail "staging migrations (log: $STAGING/migrate.log)"; }
grep -E "Migration .* has been|No migrations" "$STAGING/migrate.log" | tail -20 || true

docker compose -f "$STAGING/compose.yml" up -d --force-recreate > "$STAGING/up.log" 2>&1 </dev/null \
  || { tail -20 "$STAGING/up.log" || true; fail "staging restart"; }
wait_api crm2-staging 60 || { docker logs --tail 40 crm2-staging 2>&1 | strip_ansi; fail "the staging API does not answer"; }
say "staging API is up"
