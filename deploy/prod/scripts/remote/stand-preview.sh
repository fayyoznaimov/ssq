# shellcheck shell=bash
# Preview build of the client ($STAGING_WEB, already synced; base /preview/, API /preview-api/) in
# crm2-web-build, then the web copy of the QA stand ($QA/web/preview, pointed at the QA API).
# Same as the old stage-web.sh build + the web copy of lists-stand.sh.   Vars: EXPECT_CLIENT
no_builds
expect_hash "staging web" "client:$STAGING_WEB" "$EXPECT_CLIENT"
say "preview client build (pnpm install + nuxt generate, a few minutes)"
docker rm -f crm2-web-build >/dev/null 2>&1 || true
start=$(date +%s)
heavy docker run --rm --name crm2-web-build --memory "$BUILD_MEM" --memory-swap "$BUILD_MEM" -v "$STAGING_WEB:/app" -w /app \
  -e NODE_OPTIONS=--max-old-space-size=2200 -e NUXT_APP_BASE_URL=/preview/ \
  -e NUXT_PUBLIC_API_URL="$PUBLIC_URL/preview-api/v1" -e NUXT_PUBLIC_SOCKET_URL="$SOCKET_URL" "$NODE_IMAGE" \
  sh -c 'corepack enable >/dev/null 2>&1 || npm i -g pnpm@9 >/dev/null 2>&1; (pnpm --version || npx -y pnpm@9 --version) && npx -y pnpm@9 install --frozen-lockfile && npx -y pnpm@9 exec nuxt generate' \
  > "$STAGING/build-web.log" 2>&1 </dev/null || { tail -30 "$STAGING/build-web.log" || true; fail "preview build (log: $STAGING/build-web.log)"; }
[ -f "$STAGING_WEB/.output/public/index.html" ] && [ "$(stat -c %Y "$STAGING_WEB/.output/public/index.html")" -ge "$start" ] \
  || fail "the preview build left no fresh index.html"
expect_hash "staging web after the build" "client:$STAGING_WEB" "$EXPECT_CLIENT"

rm -rf "$QA/web/preview" && cp -a "$STAGING_WEB/.output/public" "$QA/web/preview"
(grep -rl "crm.parisahome.com" "$QA/web/preview" || true) | xargs -r sed -i \
  -e "s#https://crm.parisahome.com/preview-api/v1#http://127.0.0.1:3100/api/v1#g" \
  -e "s#wss://crm.parisahome.com#ws://127.0.0.1:3100#g"
say "web copy of the QA stand: $(find "$QA/web/preview" -type f | wc -l) files, prod addresses left in $( (grep -rl "crm.parisahome.com" "$QA/web/preview" || true) | wc -l) files"
