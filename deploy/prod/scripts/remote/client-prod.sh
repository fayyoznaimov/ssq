# shellcheck shell=bash
# Prod build of the client and its publication. $STAGING_WEB (already synced) -> $WEBPROD, `nuxt generate`
# with the production addresses in crm2-web-build-prod, then: copy of the live folder to
# $BK/client-public-<STAMP>, rsync _nuxt/ first and the rest after, WITHOUT --delete (open tabs keep
# their old chunks). The live site is touched only after a good build.
# Vars: STAMP, EXPECT_CLIENT, COMMIT, MIN_MEM_MB
no_builds
B="$BK/client-public-$STAMP"
[ ! -e "$B" ] || fail "$B already exists: give another --stamp"
avail=$(mem_avail_mb)
say "memory available: $avail MB"
[ "$avail" -ge "$MIN_MEM_MB" ] || fail "only $avail MB of memory is available, the client build takes up to 2600 MB: try later (CRM_MIN_MEM_MB=$MIN_MEM_MB is the bar)"
expect_hash "staging web" "client:$STAGING_WEB" "$EXPECT_CLIENT"

if cmp -s "$STAGING_WEB/pnpm-lock.yaml" "$STAGING_WEB/node_modules/.pnpm/lock.yaml"; then
  say "dependencies: node_modules matches pnpm-lock.yaml"
else
  say "dependencies: pnpm-lock.yaml changed, pnpm install --frozen-lockfile"
  docker rm -f crm2-web-deps >/dev/null 2>&1 || true
  heavy docker run --rm --name crm2-web-deps --memory "$BUILD_MEM" --memory-swap "$BUILD_MEM" -v "$STAGING_WEB:/app" -w /app \
    "$NODE_IMAGE" sh -c 'npx -y pnpm@9 install --frozen-lockfile' > "$STAGING/install-web.log" 2>&1 </dev/null \
    || { tail -30 "$STAGING/install-web.log" || true; fail "pnpm install (the live site was not touched)"; }
  cmp -s "$STAGING_WEB/pnpm-lock.yaml" "$STAGING_WEB/node_modules/.pnpm/lock.yaml" \
    || fail "node_modules still does not match pnpm-lock.yaml (the live site was not touched)"
fi

mkdir -p "$WEBPROD"
rsync -a --delete --exclude node_modules --exclude .nuxt --exclude .output --exclude .pnpm-store --exclude dist \
  "$STAGING_WEB/" "$WEBPROD/"
if [ ! -L "$WEBPROD/node_modules" ]; then
  [ ! -e "$WEBPROD/node_modules" ] || fail "$WEBPROD/node_modules must be a link to $STAGING_WEB/node_modules"
  ln -s "$STAGING_WEB/node_modules" "$WEBPROD/node_modules"
fi
expect_hash "webprod" "client:$WEBPROD" "$EXPECT_CLIENT"

say "production client build (about 2 min)"
docker rm -f crm2-web-build-prod >/dev/null 2>&1 || true
start=$(date +%s)
heavy docker run --rm --name crm2-web-build-prod --memory "$BUILD_MEM" --memory-swap "$BUILD_MEM" \
  -v "$WEBPROD:/app" -v "$STAGING_WEB/node_modules:$STAGING_WEB/node_modules:ro" -w /app \
  -e NODE_OPTIONS=--max-old-space-size=2200 -e NUXT_PUBLIC_API_URL="$PUBLIC_URL/api/v1" -e NUXT_PUBLIC_SOCKET_URL="$SOCKET_URL" \
  "$NODE_IMAGE" sh -c 'node_modules/.bin/nuxt generate' > "$STAGING/build-webprod.log" 2>&1 </dev/null \
  || { tail -30 "$STAGING/build-webprod.log" || true; fail "production client build (the live site was not touched)"; }
OUT="$WEBPROD/.output/public"
[ -f "$OUT/index.html" ] && [ "$(stat -c %Y "$OUT/index.html")" -ge "$start" ] || fail "the build left no fresh $OUT/index.html"
! grep -qF '/preview/' "$OUT/index.html" || fail "the build has the /preview/ base: not published"
! grep -rqF 'preview-api' "$OUT" || fail "the build points at /preview-api/: not published"
grep -rqF "$PUBLIC_URL/api/v1" "$OUT" || fail "the build does not contain $PUBLIC_URL/api/v1: not published"
[ -d "$OUT/_nuxt" ] || fail "the build has no _nuxt folder: not published"
say "built: $(find "$OUT" -type f | wc -l) files"

cp -a "$LIVE_WEB" "$B"
release_line "$STAMP client $B commit=$COMMIT client=$EXPECT_CLIENT"
say "backup of the live client: $B"
rsync -a "$OUT/_nuxt/" "$LIVE_WEB/_nuxt/"
rsync -a "$OUT/" "$LIVE_WEB/"
say "published (old chunks are kept for open tabs)"
site=$(http_code "$PUBLIC_URL/")
entry=$(grep -oE '/_nuxt/[A-Za-z0-9._-]+\.js' "$LIVE_WEB/index.html" | head -1 || true)
code=$(http_code "$PUBLIC_URL$entry")
say "site $site, entry ${entry:-?} $code"
[ "$site" = 200 ] && [ -n "$entry" ] && [ "$code" = 200 ] \
  || fail "the site does not answer as expected after publishing: roll back with release.sh rollback $STAMP client"
