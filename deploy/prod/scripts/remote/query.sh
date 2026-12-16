# shellcheck shell=bash
# Read-only questions to the server; prints only the answer.
#   WHAT=prod-manifest     manifest of the production API sources (src + package/tsconfig files)
#   WHAT=stored-manifest   manifest saved by the last API release of release.sh (empty when there is none)
#   WHAT=migrations        names of the migrations applied to the production database
#   WHAT=gate              stand-pass.log lines for EXPECT_API / EXPECT_CLIENT (KIND: all, api, client)
#   WHAT=releases          the last releases.log lines and the newest backups
#   WHAT=server            memory, disk, running builds, CRM containers
case "$WHAT" in
  prod-manifest) treetool manifest "api:$PROD_API" ;;
  stored-manifest) if [ -s "$REL/api-src.manifest" ]; then cat "$REL/api-src.manifest"; fi ;;
  migrations) docker exec crm-db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select name from migrations order by id"' </dev/null ;;
  gate)
    [ -f "$REL/stand-pass.log" ] || exit 0
    case "$KIND" in
      all) grep -F " api=$EXPECT_API client=$EXPECT_CLIENT " "$REL/stand-pass.log" || true ;;
      api) grep -F " api=$EXPECT_API " "$REL/stand-pass.log" || true ;;
      client) grep -F " client=$EXPECT_CLIENT " "$REL/stand-pass.log" || true ;;
    esac ;;
  releases)
    echo "releases ($REL/releases.log):"
    if [ -s "$REL/releases.log" ]; then tail -n 20 "$REL/releases.log" | sed 's/^/  /'; else echo "  (none recorded by release.sh yet)"; fi
    echo "newest backups in $BK:"
    ls -1t "$BK" | head -n 12 | sed 's/^/  /' || true ;;
  server)
    echo "memory available: $(mem_avail_mb) MB; disk free: $(df -Pk "$BK" | awk 'NR == 2 {print int($4 / 1048576)}') GB"
    echo "client builds running: $(builds_running | tr '\n' ' ')"
    docker ps -a --format '{{.Names}}\t{{.Status}}' | grep -E '^(crm2-(app|staging|telegram|whatsapp|ftp|stt|qa)|crm-(db|nginx))\b' | sed 's/^/  /' || true ;;
  *) fail "unknown question: $WHAT" ;;
esac
