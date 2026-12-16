#!/usr/bin/env bash
# Release of the CRM to production (root@138.197.184.63) from this working tree. Steps:
#   release.sh check [api|client|baseline|telegram|whatsapp|all]   compile checks / service tests on the server,
#                    in isolated containers, one at a time (default all = api + client) [--tag T] [--filter PATH]
#   release.sh stand [SET ...]   tree -> QA stand, rebuild it, preview client build, `qa check` of the sets
#                    (REQUIRED_SETS + the named ones; --only: just the named), and on success records the
#                    sources' hashes as passed [--take-lock]
#   release.sh preflight         read-only: tree hashes, stand gate, drift of production, pending migrations
#   release.sh backup            production database dump  [--label WHAT]
#   release.sh stage             API of the tree -> staging (build, migrations on crm_staging); prod untouched
#   release.sh api               drift check, stage, then API -> production (backup, build, migrations,
#                                restart, health; puts the old code back on failure)
#   release.sh client            client of the tree -> prod build -> publish (backup of the live folder)
#   release.sh services telegram|whatsapp|all   messenger services: tests, backup, copy, rebuild, restart
#   release.sh verify            logs, 5xx, watchdog state, site  [--since 30m]
#   release.sh rollback [STAMP [api|client|services ...]]   no stamp: list releases; puts back the backups of STAMP
#   release.sh all               preflight -> backup -> api -> client -> verify, stops at the first failure
# Options: --dry-run (print every server command, run nothing there), --stamp STAMP (one stamp for several
# steps), --force (skip the stand gate), --accept-drift, --take-lock, --only, --label, --since, --tag, --filter.
# Environment: CRM_SSH_KEY, CRM_SSH_HOST, CRM_DEPLOYED_REF, CRM_REQUIRED_SETS, CRM_ALLOWED_PROBLEMS, CRM_MIN_MEM_MB.
# How to release: deploy/prod/README.md («Как выкладывать»).
set -euo pipefail
# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

usage() { sed -n '2,21p' "$SCRIPTS_DIR/release.sh" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

FORCE=0; ACCEPT_DRIFT=0; TAKE_LOCK=0; ONLY=0; STAMP=""; LABEL=release; SINCE=""; TAG=release; FILTER=""
GATE_DONE=0; DRIFT_DONE=0; DONE_STEPS=""; STAND_TOKEN=""
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --force) FORCE=1 ;;
    --accept-drift) ACCEPT_DRIFT=1 ;;
    --take-lock) TAKE_LOCK=1 ;;
    --only) ONLY=1 ;;
    --stamp) STAMP="${2:?--stamp STAMP}"; shift ;;
    --label) LABEL="${2:?--label WHAT}"; shift ;;
    --since) SINCE="${2:?--since TIME}"; shift ;;
    --tag) TAG="${2:?--tag TAG}"; shift ;;
    --filter) FILTER="${2:?--filter PATH}"; shift ;;
    -h|--help) usage 0 ;;
    --*) die "unknown option $1" ;;
    *) ARGS+=("$1") ;;
  esac
  shift
done
[ ${#ARGS[@]} -gt 0 ] || usage 2
CMD="${ARGS[0]}"; ARGS=("${ARGS[@]:1}")
if [ -n "$STAMP" ] && ! [[ "$STAMP" =~ ^[0-9]{8}-[0-9]{4,6}$ ]]; then die "--stamp: like 20261215-2010"; fi
[[ "$LABEL" =~ ^[a-z0-9-]+$ ]] || die "--label: lowercase letters, digits, dashes"
[[ "$TAG" =~ ^[a-z0-9-]+$ ]] || die "--tag: lowercase letters, digits, dashes"
[ ! -f "$SSH_KEY" ] && [ "$DRY_RUN" = 0 ] && die "no ssh key $SSH_KEY (CRM_SSH_KEY)"
if [ "$DRY_RUN" = 1 ]; then dry_banner; fi

on_exit() {
  local code=$?
  if [ -n "$STAND_TOKEN" ]; then
    remote "unlock the QA stand" stand-lock.sh ACTION=unlock "TOKEN=$STAND_TOKEN" OWNER= TAKE=0 </dev/null || true
  fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  if [ "$code" != 0 ] && [ -n "$DONE_STEPS" ]; then
    printf '[release] FAILED after:%s. Undo what was done: %s rollback %s%s\n' "$DONE_STEPS" "$0" "$STAMP" \
      "$(case "$DONE_STEPS" in *backup*) echo " (the database dump is not restored by rollback: see README)";; esac)" >&2
  fi
}
trap on_exit EXIT

stamp() { if [ -z "$STAMP" ]; then STAMP="$(new_stamp)"; log "stamp of this release: $STAMP (--stamp $STAMP adds later steps to it)"; fi; }
hint() { log "done: $1. Undo it: $0 rollback $STAMP $2"; DONE_STEPS="$DONE_STEPS $1"; }

# --- steps ---------------------------------------------------------------------------------------------
cmd_check() {
  local what="${1:-all}"
  case "$what" in
    api) ship tar_api_check "type check of the API (tsc --noEmit)" check.sh WHAT=api "TAG=$TAG" "FILTER=$FILTER" ;;
    client) ship tar_client_check "compile check of the client (against the baseline)" check.sh WHAT=client "TAG=$TAG" "FILTER=$FILTER" ;;
    baseline) ship git_client_head "client check baseline = errors of HEAD" check.sh WHAT=baseline TAG=baseline FILTER= ;;
    telegram) ship "tar_svc_check parisahon-telegram-service" "Telegram service tests" check.sh WHAT=telegram "TAG=$TAG" FILTER= ;;
    whatsapp) ship "tar_svc_check parisahon-whatsapp-service" "WhatsApp service tests" check.sh WHAT=whatsapp "TAG=$TAG" FILTER= ;;
    all) cmd_check api; cmd_check client ;;
    *) die "check api|client|baseline|telegram|whatsapp|all" ;;
  esac
}

cmd_stand() {
  local -a sets=() wanted=()
  local s seen=" " owner
  if [ "$ONLY" = 1 ]; then wanted=("$@"); else read -r -a wanted <<< "$REQUIRED_SETS"; wanted+=("$@"); fi
  for s in "${wanted[@]}"; do
    [[ "$s" =~ ^[a-z0-9_]+$ ]] && [ -f "$ROOT/local/checks/${s}_check.py" ] || die "no check set '$s' (local/checks/${s}_check.py)"
    case "$seen" in *" $s "*) ;; *) sets+=("$s"); seen="$seen$s " ;; esac
  done
  [ ${#sets[@]} -gt 0 ] || die "stand: no sets"
  tree_hashes
  owner="$(printf '%s@%s' "$(whoami 2>/dev/null || echo user)" "$(hostname 2>/dev/null || echo host)" | tr -c 'A-Za-z0-9@._-' '_')"
  STAND_TOKEN="$(date +%s)-$RANDOM$RANDOM"
  remote "lock the QA stand" stand-lock.sh ACTION=lock "TOKEN=$STAND_TOKEN" "OWNER=$owner" "TAKE=$TAKE_LOCK" </dev/null
  ship tar_tree "tree -> QA stand, rebuild its API" stand-sync.sh "EXPECT_API=$API_HASH" "EXPECT_CLIENT=$CLIENT_HASH"
  ship tar_client "client sources -> staging/web" client-sync.sh "EXPECT_CLIENT=$CLIENT_HASH"
  remote "preview client build, web copy of the QA stand" stand-preview.sh "EXPECT_CLIENT=$CLIENT_HASH" </dev/null
  remote "check sets on the QA stand" stand-check.sh "SETS=${sets[*]}" "EXPECT_API=$API_HASH" "EXPECT_CLIENT=$CLIENT_HASH" \
    "COMMIT=$COMMIT" "OWNER=$owner" </dev/null
  local api_was="$API_HASH" client_was="$CLIENT_HASH"
  tree_hashes
  if [ "$api_was" != "$API_HASH" ] || [ "$client_was" != "$CLIENT_HASH" ]; then
    warn "the tree changed during the run: the pass is recorded for the sources as they were sent (api ${api_was:0:12}, client ${client_was:0:12}), not for the tree now; run stand again before releasing"
  fi
  log "QA stand: passed ${sets[*]}"
}

cmd_preflight() {
  tree_hashes
  ask server
  ask releases
  REPORT_ONLY=1 require_stand all
  REPORT_ONLY=1 check_drift
  pending_migrations
}

cmd_backup() {
  stamp
  remote "production database dump" db-dump.sh "STAMP=$STAMP" "LABEL=$LABEL" </dev/null
  DONE_STEPS="$DONE_STEPS backup"
  log "done: database dump db-before-$LABEL-$STAMP.dump (restoring it is a manual step: deploy/prod/README.md, «Откат базы»)"
}

cmd_stage() {
  if [ -z "$API_HASH" ]; then tree_hashes; fi
  ship tar_api "API -> staging (build, migrations on crm_staging)" api-stage.sh "EXPECT_API=$API_HASH"
}

cmd_api() {
  if [ -z "$API_HASH" ]; then tree_hashes; fi
  if [ "$GATE_DONE" = 0 ]; then require_stand api; fi
  if [ "$DRIFT_DONE" = 0 ]; then check_drift; fi
  stamp
  cmd_stage
  remote "API -> production" api-prod.sh "STAMP=$STAMP" "EXPECT_API=$API_HASH" "COMMIT=$COMMIT" </dev/null
  hint "api" "api"
}

cmd_client() {
  if [ -z "$CLIENT_HASH" ]; then tree_hashes; fi
  if [ "$GATE_DONE" = 0 ]; then require_stand client; fi
  stamp
  ship tar_client "client sources -> staging/web" client-sync.sh "EXPECT_CLIENT=$CLIENT_HASH"
  remote "client: production build and publication" client-prod.sh "STAMP=$STAMP" "EXPECT_CLIENT=$CLIENT_HASH" \
    "COMMIT=$COMMIT" "MIN_MEM_MB=$MIN_MEM_MB" </dev/null
  hint "client" "client"
}

cmd_services() {
  local -a list=()
  local s
  [ $# -gt 0 ] || die "services: name them (telegram, whatsapp or all); they are deployed only when asked"
  for s in "$@"; do
    case "$s" in
      telegram|whatsapp) list+=("$s") ;;
      all) list+=(telegram whatsapp) ;;
      *) die "services telegram|whatsapp|all" ;;
    esac
  done
  if [ -z "$COMMIT" ]; then tree_hashes; fi
  stamp
  for s in "${list[@]}"; do
    if [ "$FORCE" = 0 ]; then cmd_check "$s"; else warn "--force: $s tests skipped"; fi
    ship "tar_service parisahon-$s-service" "$s service -> production" services.sh "SERVICE=$s" "STAMP=$STAMP" "COMMIT=$COMMIT"
    hint "$s service" "services"
  done
}

cmd_verify() {
  remote "verify production" verify.sh "SINCE=${SINCE:-30m}" "ALLOWED_PROBLEMS=$ALLOWED_PROBLEMS" </dev/null
}

cmd_rollback() {
  local c
  if [ $# -eq 0 ]; then ask releases; return 0; fi
  [[ "$1" =~ ^[0-9]{8}-[0-9]{4,6}$ ]] || die "rollback STAMP [api|client|services ...]: STAMP like 20261215-2010"
  STAMP="$1"; shift
  for c in "$@"; do case "$c" in api|client|services) ;; *) die "rollback: components are api, client, services" ;; esac; done
  remote "rollback of $STAMP" rollback.sh "STAMP=$STAMP" "COMPONENTS=$*" "NOW=$(date -u +%Y%m%d-%H%M%S)" </dev/null
}

cmd_all() {
  local since
  since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  stamp
  log "== 0/4 preflight"
  tree_hashes
  require_stand all; GATE_DONE=1
  check_drift; DRIFT_DONE=1
  pending_migrations
  log "== 1/4 backup"; cmd_backup
  log "== 2/4 api"; cmd_api
  log "== 3/4 client"; cmd_client
  log "== 4/4 verify"; SINCE="${SINCE:-$since}"; cmd_verify
  log "release $STAMP done (commit $COMMIT). Undo: $0 rollback $STAMP; the database dump: db-before-$LABEL-$STAMP.dump"
}

case "$CMD" in
  check) cmd_check "${ARGS[@]}" ;;
  stand) cmd_stand "${ARGS[@]}" ;;
  preflight) cmd_preflight ;;
  backup) cmd_backup ;;
  stage) cmd_stage ;;
  api) cmd_api ;;
  client) cmd_client ;;
  services) cmd_services "${ARGS[@]}" ;;
  verify) cmd_verify ;;
  rollback) cmd_rollback "${ARGS[@]}" ;;
  all) cmd_all ;;
  help) usage 0 ;;
  *) die "unknown step '$CMD' (release.sh --help)" ;;
esac
