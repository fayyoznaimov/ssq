# shellcheck shell=bash
# One messenger service of the tree -> production: backup of its folder ($BK/svc-<STAMP>/<dir>.tgz; for
# Telegram also the image as crm2-telegram:pre-<STAMP>), copy of the sources, rebuild (Telegram) and
# recreate, /health check; on failure the old sources (and image) are put back.
# stdin: tar of the service folder.   Vars: SERVICE (telegram|whatsapp), STAMP, COMMIT
case "$SERVICE" in
  telegram) DIR=parisahon-telegram-service; CT=crm2-telegram ;;
  whatsapp) DIR=parisahon-whatsapp-service; CT=crm2-whatsapp ;;
  *) fail "unknown service: $SERVICE" ;;
esac
D="$CRM2/$DIR"; NEW="$CRM2/svc-new-$STAMP"; B="$BK/svc-$STAMP"
[ -d "$D" ] || fail "$D does not exist"
[ ! -e "$B/$DIR.tgz" ] || fail "$B/$DIR.tgz already exists: give another --stamp"
rm -rf "${NEW:?}/$DIR" && mkdir -p "$NEW" "$B"
tar xf - --no-same-owner -C "$NEW"
[ -d "$NEW/$DIR" ] || fail "the $DIR sources did not arrive"
if [ "$SERVICE" = whatsapp ] && ! cmp -s "$NEW/$DIR/package-lock.json" "$D/package-lock.json"; then
  rm -rf "${NEW:?}/$DIR"
  fail "package-lock.json of the WhatsApp service changed: its node_modules must be reinstalled by hand first; nothing was changed"
fi

tar czf "$B/$DIR.tgz" -C "$CRM2" --exclude=node_modules --exclude='ffmpeg*' --exclude=__pycache__ "$DIR"
if [ "$SERVICE" = telegram ]; then docker tag "$TG_IMAGE:latest" "crm2-telegram:pre-$STAMP"; fi
release_line "$STAMP services $B $SERVICE commit=$COMMIT"
say "backup: $B/$DIR.tgz$([ "$SERVICE" = telegram ] && echo ", image crm2-telegram:pre-$STAMP" || true)"

put_back() {
  local T="$CRM2/svc-restore-$STAMP"
  rm -rf "$T" && mkdir -p "$T" && tar xzf "$B/$DIR.tgz" -C "$T"
  rsync -a --delete "${SVC_EXCL[@]}" "$T/$DIR/" "$D/"
  rm -rf "$T"
  if [ "$SERVICE" = telegram ]; then docker tag "crm2-telegram:pre-$STAMP" "$TG_IMAGE:latest"; fi
  compose up -d --no-deps --no-build --force-recreate "$CT" > "$CRM2/up-$SERVICE.log" 2>&1 </dev/null || tail -20 "$CRM2/up-$SERVICE.log" || true
  if wait_svc "$CT"; then say "the old $SERVICE service answers again"; else say "THE OLD $SERVICE SERVICE DOES NOT ANSWER EITHER: docker logs $CT"; fi
  release_line "$STAMP services-rolled-back $B $SERVICE"
}

rsync -a --delete "${SVC_EXCL[@]}" "$NEW/$DIR/" "$D/"
rm -rf "${NEW:?}/$DIR"; rmdir "$NEW" 2>/dev/null || true
if [ "$SERVICE" = telegram ]; then
  say "telegram: building the image"
  if ! (cd "$CRM2" && heavy docker compose -f "$COMPOSE" build crm2-telegram) > "$CRM2/build-tg.log" 2>&1 </dev/null; then
    tail -30 "$CRM2/build-tg.log" || true
    put_back
    fail "the Telegram image did not build: old sources and image put back"
  fi
fi
say "$SERVICE: recreating $CT"
compose up -d --no-deps --no-build --force-recreate "$CT" > "$CRM2/up-$SERVICE.log" 2>&1 </dev/null || tail -20 "$CRM2/up-$SERVICE.log" || true
if ! wait_svc "$CT"; then
  docker logs --tail 30 "$CT" 2>&1 | strip_ansi | clip 300 || true
  say "THE NEW $SERVICE SERVICE DOES NOT ANSWER: putting the old one back"
  put_back
  fail "$SERVICE not deployed (rolled back)"
fi
say "$SERVICE service answers"
