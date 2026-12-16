# shellcheck shell=bash
# Server side of deploy/prod/scripts/release.sh: sent in front of every script of this folder (after
# "set -euo pipefail", TREETOOL_B64 and the step's own variables). Paths of production on 138.197.184.63.
export LC_ALL=C
CRM2=/root/crm2
COMPOSE=$CRM2/compose.yml                                  # crm2-app, crm2-telegram, crm2-whatsapp, crm2-ftp, crm2-stt
PROD_API=$CRM2/parisahon-api                               # mounted into crm2-app as /app (src, dist, node_modules, .env)
STAGING=$CRM2/staging                                      # its compose.yml: crm2-staging on the database copy crm_staging
STAGING_API=$STAGING/parisahon-api
STAGING_WEB=$STAGING/web                                   # client sources + node_modules; the /preview/ build
WEBPROD=$STAGING/webprod                                   # copy of web for the prod build (node_modules -> web's)
LIVE_WEB=/root/crm/parisahon-client/app/.output/public     # what crm-nginx serves at /
BK=$CRM2/qa/backup                                         # backups: api-*, client-public-*, db-before-*.dump, svc-*
REL=$CRM2/qa/release                                       # releases.log, stand-pass.log, api-src.manifest
QA=$CRM2/qa-stand                                          # QA stand (helper /usr/local/bin/qa)
OPS_STATUS=$CRM2/ops/state/status.json                     # watchdog state
HEAVY_LOCK=$QA/tsc.lock                                    # one build / type check at a time (2 vCPU, 3.9 GB)
API_IMAGE=crm2-api:ffmpeg
NODE_IMAGE=node:20-bookworm-slim
TG_IMAGE=crm2-crm2-telegram                                # built by compose from parisahon-telegram-service
BUILD_MEM=2600m
PUBLIC_URL=https://crm.parisahome.com
SOCKET_URL=wss://crm.parisahome.com
# never copied over or deleted in the service folders of production
SVC_EXCL=(--exclude node_modules --exclude uploads --exclude __pycache__ --exclude 'ffmpeg*' --exclude logs
          --exclude .idea --exclude .DS_Store --exclude '*.db' --exclude .env)

say()  { printf '  [server %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { printf '  [server %s] FAILED: %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; exit 1; }
treetool() { python3 -c "$(printf '%s' "$TREETOOL_B64" | base64 -d)" "$@"; }
tree_hash() { treetool manifest "$1" | sha256sum | cut -d' ' -f1; }          # tree_hash api:/dir | client:/dir
expect_hash() {                                                              # expect_hash <what> <part:dir> <hash>
  local got; got="$(tree_hash "$2")"
  [ "$got" = "$3" ] || fail "$1: sources ${got:0:12} are not the expected ${3:0:12} (the tree changed while it was copied, or another tree was synced there)"
  say "$1: sources ${got:0:12}, as expected"
}
strip_ansi() { sed -E 's/\x1b\[[0-9;]*m//g'; }
clip() { LC_ALL=C.UTF-8 sed -E "s/^(.{$1}).+\$/\\1…/"; }                  # clip N: lines to N characters
heavy() { flock -w 1800 "$HEAVY_LOCK" "$@"; }
compose() { (cd "$CRM2" && docker compose -f "$COMPOSE" "$@"); }
http_code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$1" || true; }
mem_avail_mb() { awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo; }
release_line() { mkdir -p "$REL"; printf '%s\n' "$*" >> "$REL/releases.log"; }
builds_running() { docker ps --format '{{.Names}}' | grep -xE 'crm2-web-build|crm2-web-build-prod|crm2-web-deps' || true; }
no_builds() {
  local b; b="$(builds_running)"
  [ -z "$b" ] || fail "a client build is running ($b): the server cannot take two builds at once, wait for it"
}
api_ok() {
  docker exec "$1" node -e 'fetch("http://127.0.0.1:3000/api/v1/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))' \
    >/dev/null 2>&1
}
wait_api() { local i; for i in $(seq 1 "${2:-45}"); do api_ok "$1" && return 0; sleep 2; done; return 1; }
# a service answers on /health (200, or 503 when a session has a problem: it still runs)
svc_ok() {
  case "$1" in
    crm2-telegram) docker exec crm2-telegram python -c 'import os, sys, urllib.request, urllib.error
try:
    urllib.request.urlopen("http://localhost:%s/health" % (os.environ.get("PORT") or 3030), timeout=5)
except urllib.error.HTTPError:
    pass
except Exception:
    sys.exit(1)' >/dev/null 2>&1 ;;
    crm2-whatsapp) docker exec crm2-whatsapp node -e 'fetch("http://localhost:"+(process.env.PORT||3040)+"/health").then(()=>process.exit(0)).catch(()=>process.exit(1))' \
      >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}
wait_svc() {
  local i
  for i in $(seq 1 30); do svc_ok "$1" && break; sleep 2; done
  svc_ok "$1" || return 1
  sleep 10                                   # still up a little later (not a crash loop)
  [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ] && svc_ok "$1"
}
# database dump before a migration: $BK/db-before-<label>-<STAMP>.dump (custom format, as pg_restore wants)
db_dump() {
  local f="$BK/db-before-$1-$STAMP.dump" free n
  [ ! -e "$f" ] || fail "$f already exists"
  free=$(df -Pk "$BK" | awk 'NR == 2 {print int($4 / 1024)}')
  [ "$free" -gt 2048 ] || fail "only $free MB free on the disk of $BK"
  docker exec crm-db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$f.part" </dev/null \
    || { rm -f "$f.part"; fail "pg_dump failed"; }
  [ "$(head -c 5 "$f.part")" = PGDMP ] || { rm -f "$f.part"; fail "the dump is not a pg_dump archive"; }
  n=$(docker exec -i crm-db pg_restore -l < "$f.part" 2>/dev/null | grep -c 'TABLE DATA' || true)
  chmod 600 "$f.part" && mv "$f.part" "$f"
  release_line "$STAMP db $f"
  say "database dump: $f ($(du -h "$f" | cut -f1), $n tables with data)"
}
