# shellcheck shell=bash
# Puts back what a release replaced, from the backups with its stamp: client-public-<STAMP>, api-<STAMP>
# (src + dist), svc-<STAMP>/*.tgz. The state before the rollback is kept as *-pre-rollback-<NOW>.
# The database is NOT rolled back (see deploy/prod/README.md, «Откат базы»).
# Vars: STAMP, COMPONENTS (empty = every backup of that stamp), NOW
if [ -z "${COMPONENTS// /}" ]; then
  [ -d "$BK/client-public-$STAMP" ] && COMPONENTS="$COMPONENTS client"
  [ -d "$BK/api-$STAMP" ] && COMPONENTS="$COMPONENTS api"
  [ -d "$BK/svc-$STAMP" ] && COMPONENTS="$COMPONENTS services"
fi
[ -n "${COMPONENTS// /}" ] || fail "no backups with the stamp $STAMP in $BK"
say "rolling back $STAMP:$COMPONENTS"
has() { case " $COMPONENTS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

if has client; then
  B="$BK/client-public-$STAMP"; S="$BK/client-public-pre-rollback-$NOW"
  [ -f "$B/index.html" ] || fail "$B has no index.html"
  [ ! -e "$S" ] || fail "$S already exists"
  cp -a "$LIVE_WEB" "$S"
  release_line "$NOW rollback-client $S of=$STAMP"
  rsync -a "$B/" "$LIVE_WEB/"
  say "client: $B is live again (the state before: $S); site $(http_code "$PUBLIC_URL/")"
fi

if has api; then
  B="$BK/api-$STAMP"; S="$BK/api-pre-rollback-$NOW"
  [ -d "$B/src" ] && [ -f "$B/dist/main.js" ] || fail "$B has no src and dist"
  [ ! -e "$S" ] || fail "$S already exists"
  mkdir -p "$S" && cp -a "$PROD_API/src" "$PROD_API/dist" "$S/"
  release_line "$NOW rollback-api $S of=$STAMP"
  rsync -a --delete "$B/src/" "$PROD_API/src/"
  rsync -a --delete "$B/dist/" "$PROD_API/dist/"
  compose up -d --no-deps --force-recreate crm2-app > "$CRM2/up-api.log" 2>&1 </dev/null || tail -20 "$CRM2/up-api.log" || true
  wait_api crm2-app 60 || { docker logs --tail 40 crm2-app 2>&1 | strip_ansi | clip 300 || true; fail "the API does not answer after the rollback (the state before it: $S)"; }
  mkdir -p "$REL" && treetool manifest "api:$PROD_API" > "$REL/api-src.manifest"
  say "API: $B is live again (the state before: $S); API health $(http_code "$PUBLIC_URL/api/v1/health")"
  dump=$(ls "$BK"/db-before-*-"$STAMP".dump 2>/dev/null | head -1 || true)
  say "database NOT rolled back: the migrations of $STAMP stay (dump before them: ${dump:-none})"
fi

if has services; then
  B="$BK/svc-$STAMP"
  [ -d "$B" ] || fail "no $B"
  for f in "$B"/*.tgz; do
    [ -f "$f" ] || continue
    DIR=$(basename "$f" .tgz)
    case "$DIR" in
      parisahon-telegram-service) CT=crm2-telegram ;;
      parisahon-whatsapp-service) CT=crm2-whatsapp ;;
      *) say "skipped $f (not a messenger service)"; continue ;;
    esac
    S="$BK/svc-pre-rollback-$NOW"; mkdir -p "$S"
    tar czf "$S/$DIR.tgz" -C "$CRM2" --exclude=node_modules --exclude='ffmpeg*' --exclude=__pycache__ "$DIR"
    T="$CRM2/svc-restore-$NOW"
    rm -rf "$T" && mkdir -p "$T" && tar xzf "$f" -C "$T"
    rsync -a --delete "${SVC_EXCL[@]}" "$T/$DIR/" "$CRM2/$DIR/"
    rm -rf "$T"
    if [ "$CT" = crm2-telegram ]; then
      if docker image inspect "crm2-telegram:pre-$STAMP" >/dev/null 2>&1; then
        docker tag "$TG_IMAGE:latest" "crm2-telegram:pre-rollback-$NOW"
        docker tag "crm2-telegram:pre-$STAMP" "$TG_IMAGE:latest"
      else
        (cd "$CRM2" && heavy docker compose -f "$COMPOSE" build crm2-telegram) > "$CRM2/build-tg.log" 2>&1 </dev/null \
          || { tail -30 "$CRM2/build-tg.log" || true; fail "the Telegram image did not build from the old sources"; }
      fi
    fi
    release_line "$NOW rollback-services $S/$DIR.tgz of=$STAMP"
    compose up -d --no-deps --no-build --force-recreate "$CT" > "$CRM2/up-svc.log" 2>&1 </dev/null || tail -20 "$CRM2/up-svc.log" || true
    wait_svc "$CT" || fail "$CT does not answer after the rollback (the state before it: $S/$DIR.tgz)"
    say "$CT: the sources of $STAMP are live again"
  done
fi
say "rollback of $STAMP done"
