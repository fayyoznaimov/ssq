# shellcheck shell=bash
# Client sources of the tree -> $STAGING_WEB (node_modules, .nuxt, .output, .pnpm-store there are kept).
# stdin: tar of parisahon-client/app (as "app/...").   Vars: EXPECT_CLIENT
no_builds
rm -rf "$STAGING/webnew" && mkdir -p "$STAGING/webnew" "$STAGING_WEB"
tar xf - --no-same-owner -C "$STAGING/webnew"
[ -f "$STAGING/webnew/app/nuxt.config.ts" ] || fail "the client sources did not arrive"
rsync -a --delete --exclude node_modules --exclude .nuxt --exclude .output --exclude .pnpm-store --exclude dist \
  "$STAGING/webnew/app/" "$STAGING_WEB/"
rm -rf "$STAGING/webnew"
expect_hash "staging web" "client:$STAGING_WEB" "$EXPECT_CLIENT"
