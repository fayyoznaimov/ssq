# shellcheck shell=bash
# Shared part of release.sh: configuration, logging, ssh with --dry-run, the tar streams sent to the
# server, tree hashes and the gates. Sourced by release.sh, not run by itself.

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(git -C "$SCRIPTS_DIR" rev-parse --show-toplevel 2>/dev/null)" || { echo "release: $SCRIPTS_DIR is not in a git work tree" >&2; exit 1; }

# --- configuration (environment overrides; defaults = production on 2026-12-15) -----------------------
SSH_KEY="${CRM_SSH_KEY:-$HOME/.ssh/parsahome_do}"
SSH_HOST="${CRM_SSH_HOST:-root@138.197.184.63}"
# what production runs when no API release of release.sh is recorded on the server yet (drift check)
DEPLOYED_REF="${CRM_DEPLOYED_REF:-33fb167}"
# sets the QA stand must have passed for the tree before api / client / all
REQUIRED_SETS="${CRM_REQUIRED_SETS:-schema smoke auth ui}"
# watchdog problems that do not fail verify
ALLOWED_PROBLEMS="${CRM_ALLOWED_PROBLEMS:-offsite}"
# the client build needs this much free memory on the server
MIN_MEM_MB="${CRM_MIN_MEM_MB:-1800}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20
          -o ServerAliveInterval=30 -o ServerAliveCountMax=10)

DRY_RUN=0
API_HASH=""; CLIENT_HASH=""; COMMIT=""
WORK=""
exec 3>&1                                   # messages go to the terminal even inside $(...)

log()  { printf '[release %s] %s\n' "$(date +%H:%M:%S)" "$*" >&3; }
warn() { printf '[release %s] WARNING: %s\n' "$(date +%H:%M:%S)" "$*" >&3; }
die()  { printf '[release %s] ERROR: %s\n' "$(date +%H:%M:%S)" "$*" >&2; exit 1; }
new_stamp() { date -u +%Y%m%d-%H%M; }
workdir() { if [ -z "$WORK" ]; then WORK="$(mktemp -d)"; fi; }

# --- python (python3; on Windows it may be called python) ---------------------------------------------
PY=""
for _py in python3 python; do
  if command -v "$_py" >/dev/null 2>&1 && "$_py" -c 'import sys; sys.exit(sys.version_info < (3, 6))' >/dev/null 2>&1; then
    PY="$_py"; break
  fi
done
[ -n "$PY" ] || die "python 3 is needed on this machine"
TREETOOL="$SCRIPTS_DIR/treetool.py"
if command -v cygpath >/dev/null 2>&1; then TREETOOL="$(cygpath -m "$TREETOOL")"; fi
treetool() { "$PY" "$TREETOOL" "$@"; }
TREETOOL_B64="$(tr -d '\r' < "$SCRIPTS_DIR/treetool.py" | base64 | tr -d '\n')"

# --- the server ----------------------------------------------------------------------------------------
# remote <title> <script of remote/> [NAME=value ...]
# Runs "set -euo pipefail; TREETOOL_B64=...; remote/prelude.sh; NAME=value...; remote/<script>" with bash
# on the server; this function's stdin is the script's stdin. --dry-run prints all of it instead.
remote() {
  local title="$1" name="$2" file="$SCRIPTS_DIR/remote/$2" vars="" kv script b64
  shift 2
  [ -f "$file" ] || die "no $file"
  for kv in "$@"; do
    [[ "$kv" =~ ^[A-Z_][A-Z0-9_]*= ]] || die "remote $name: bad variable '$kv'"
    vars+="${kv%%=*}=$(printf '%q' "${kv#*=}")"$'\n'
  done
  if [ "$DRY_RUN" = 1 ]; then
    {
      printf '\n---- [dry-run] server step: %s  (remote/%s on %s)\n' "$title" "$name" "$SSH_HOST"
      if [ -n "$vars" ]; then printf '%s' "$vars" | sed 's/^/  > /'; fi
      sed 's/^/  | /' "$file"
    } >&3
    return 0
  fi
  script="set -euo pipefail"$'\n'"TREETOOL_B64=$TREETOOL_B64"$'\n'"$(cat "$SCRIPTS_DIR/remote/prelude.sh")"$'\n'"$vars$(cat "$file")"
  b64="$(printf '%s\n' "$script" | tr -d '\r' | base64 | tr -d '\n')"
  log "server: $title"
  ssh "${SSH_OPTS[@]}" "$SSH_HOST" "bash -c \"\$(echo $b64 | base64 -d)\" release-${name%.sh}"
}

# dry_banner: printed once at the start of a dry run (what every server step below is wrapped in)
dry_banner() {
  {
    printf '[release] DRY RUN: nothing is sent to %s; every server step is printed instead.\n' "$SSH_HOST"
    printf '==== each server step runs as: ssh %s %s '\''bash -c "<script>"'\''\n' "${SSH_OPTS[*]}" "$SSH_HOST"
    printf '==== <script> = set -euo pipefail; TREETOOL_B64=<treetool.py in base64>; remote/prelude.sh; the variables (>); the step (|)\n'
    printf '==== remote/prelude.sh:\n'
    sed 's/^/  : /' "$SCRIPTS_DIR/remote/prelude.sh"
  } >&3
}

# ask <WHAT> [NAME=value ...]: a read-only question (remote/query.sh); prints the answer (nothing in a dry run)
ask() { local what="$1"; shift; remote "read-only: $what" query.sh "WHAT=$what" "$@" </dev/null; }

# produce <description> <command ...>: "(cd ROOT && command) | treetool.py lf-tar" (CRLF -> LF, owner root)
produce() {
  local what="$1"; shift
  if [ "$DRY_RUN" = 1 ]; then
    printf '\n---- [dry-run] here, %s: (cd %q && %s) | %s %q lf-tar | ssh ... (stdin of the next step)\n' \
      "$what" "$ROOT" "$(printf '%q ' "$@")" "$PY" "$TREETOOL" >&3
    return 0
  fi
  (cd "$ROOT" && "$@") | treetool lf-tar
}
tar_api() {
  produce "API sources" tar cf - --exclude=node_modules --exclude=dist --exclude=public --exclude=keys --exclude=logs \
    --exclude=.env --exclude='.env.*' parisahon-api
}
tar_client() {
  produce "client sources" tar cf - -C parisahon-client --exclude=node_modules --exclude=.nuxt --exclude=.output \
    --exclude=.pnpm-store --exclude=.data --exclude=app/dist --exclude=.env --exclude='.env.*' app
}
# the whole tree for the QA stand (what the old qa-sync.sh sent; key files stay here)
tar_tree() {
  produce "the whole tree" tar cf - --exclude=.git --exclude=node_modules --exclude=dist --exclude=.nuxt --exclude=.output \
    --exclude=public/uploads --exclude=local/dev/tools --exclude=local/dev/screens --exclude=__pycache__ \
    --exclude=ffmpeg --exclude=ffmpeg-6.1-amd64-static --exclude=ffmpeg-6.1-arm64-static --exclude='*.DS_Store' \
    --exclude=parisahon-api/keys .
}
tar_service() {
  produce "$1 sources" tar cf - --exclude=node_modules --exclude='ffmpeg*' --exclude=__pycache__ --exclude=.idea \
    --exclude=logs --exclude=.DS_Store --exclude='*.db' --exclude=.env "$1"
}
tar_api_check() { produce "API sources to type-check" tar cf - -C parisahon-api src tsconfig.json tsconfig.build.json package.json nest-cli.json; }
tar_client_check() {
  produce "client sources to check" tar cf - -C parisahon-client/app --exclude=node_modules --exclude=.nuxt --exclude=.output \
    --exclude=dist .
}
git_client_head() { produce "client sources of HEAD" git archive --format=tar HEAD:parisahon-client/app; }
tar_svc_check() { produce "$1 sources to test" tar cf - -C "$1" --exclude=node_modules --exclude='ffmpeg*' --exclude=__pycache__ --exclude=.idea .; }

# ship "<producer> [args]" <title> <script> [NAME=value ...]: producer's tar stream -> a server step
ship() {
  local -a producer
  read -r -a producer <<< "$1"; shift
  if [ "$DRY_RUN" = 1 ]; then "${producer[@]}"; remote "$@" </dev/null; return 0; fi
  "${producer[@]}" | remote "$@"
}

# --- the tree ------------------------------------------------------------------------------------------
# API_HASH / CLIENT_HASH: sha256 of the manifests (treetool.py manifest) of the API and client sources
tree_hashes() {
  local dirty
  API_HASH="$(cd "$ROOT" && treetool manifest api:parisahon-api | sha256sum | cut -d' ' -f1)"
  CLIENT_HASH="$(cd "$ROOT" && treetool manifest client:parisahon-client/app | sha256sum | cut -d' ' -f1)"
  COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"
  dirty="$(git -C "$ROOT" status --porcelain -- parisahon-api parisahon-client | wc -l | tr -d ' ')"
  if [ "$dirty" != 0 ]; then COMMIT="$COMMIT+${dirty}changed"; fi
  log "tree $ROOT: api ${API_HASH:0:12}, client ${CLIENT_HASH:0:12}, commit $COMMIT"
}

# require_stand all|api|client: the QA stand passed these sources with every REQUIRED_SETS set
require_stand() {
  local kind="$1" lines line sets s ok found=""
  if [ "${FORCE:-0}" = 1 ]; then warn "--force: not checking that the QA stand passed this tree"; return 0; fi
  lines="$(ask gate "KIND=$kind" "EXPECT_API=$API_HASH" "EXPECT_CLIENT=$CLIENT_HASH")"
  if [ "$DRY_RUN" = 1 ]; then log "(dry run: the QA stand gate is taken as passed)"; return 0; fi
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    sets="$(printf '%s\n' "$line" | sed -n 's/.* sets=\([^ ]*\).*/\1/p')"
    ok=1
    for s in $REQUIRED_SETS; do
      case ",$sets," in *",$s,"*) ;; *) ok=0 ;; esac
    done
    if [ "$ok" = 1 ]; then found="$line"; fi
  done <<< "$lines"
  if [ -z "$found" ]; then
    if [ "${REPORT_ONLY:-0}" = 1 ]; then
      warn "the QA stand has not passed these sources ($kind) with the sets: $REQUIRED_SETS (release.sh stand)"; return 0
    fi
    die "the QA stand has not passed these sources ($kind: api ${API_HASH:0:12}, client ${CLIENT_HASH:0:12}) with the sets: $REQUIRED_SETS. Run '$0 stand [more sets]' first (or --force)"
  fi
  log "the QA stand passed these sources: $found"
}

# check_drift: production API sources = what the last release left there (its saved manifest, or the commit
# DEPLOYED_REF when release.sh has not deployed the API yet), and the tree's package/tsconfig files =
# production's (the API step copies only src/). REPORT_ONLY=1: report, do not stop.
check_drift() {
  local label bad=0
  workdir
  ask prod-manifest > "$WORK/prod.manifest"
  ask stored-manifest > "$WORK/stored.manifest"
  if [ "$DRY_RUN" = 1 ]; then log "(dry run: the drift check compares the answers above with the saved manifest or $DEPLOYED_REF)"; return 0; fi
  [ -s "$WORK/prod.manifest" ] || die "could not read the production API sources"
  if [ -s "$WORK/stored.manifest" ]; then
    cp "$WORK/stored.manifest" "$WORK/expected.manifest"
    label="the manifest saved by the last API release"
  else
    git -C "$ROOT" rev-parse --verify -q "$DEPLOYED_REF^{commit}" >/dev/null || die "no commit $DEPLOYED_REF here (CRM_DEPLOYED_REF)"
    rm -rf "$WORK/ref" && mkdir -p "$WORK/ref"
    git -C "$ROOT" archive --format=tar "$DEPLOYED_REF" parisahon-api/src parisahon-api/package.json \
      parisahon-api/package-lock.json parisahon-api/tsconfig.json parisahon-api/tsconfig.build.json parisahon-api/nest-cli.json \
      | tar xf - -C "$WORK/ref"
    (cd "$WORK/ref" && treetool manifest api:parisahon-api) > "$WORK/expected.manifest"
    label="commit $DEPLOYED_REF"
  fi
  if (cd "$WORK" && treetool diff expected.manifest prod.manifest) > "$WORK/drift.txt"; then
    log "drift: production API sources = $label ($(wc -l < "$WORK/prod.manifest" | tr -d ' ') files)"
  else
    bad=1
    warn "production API sources differ from $label ($(wc -l < "$WORK/drift.txt" | tr -d ' ') files; changed = edited on the server, missing / extra = files):"
    head -40 "$WORK/drift.txt" | sed 's/^/    /' >&3 || true
  fi
  (cd "$ROOT" && treetool manifest api:parisahon-api) | grep -v '  api/src/' > "$WORK/tree.cfg" || true
  grep -v '  api/src/' "$WORK/prod.manifest" > "$WORK/prod.cfg" || true
  if ! (cd "$WORK" && treetool diff prod.cfg tree.cfg) > "$WORK/cfg.txt"; then
    bad=1
    warn "package.json / package-lock.json / tsconfig / nest-cli.json of the tree differ from production; the API step copies only src/ and installs nothing (do it by hand first):"
    sed 's/^/    /' "$WORK/cfg.txt" >&3
  fi
  [ "$bad" = 0 ] && return 0
  if [ "${REPORT_ONLY:-0}" = 1 ]; then return 0; fi
  if [ "${ACCEPT_DRIFT:-0}" = 1 ]; then warn "--accept-drift: going on (the API backup keeps the production sources)"; return 0; fi
  die "stopped before touching production: look at the differences above; --accept-drift goes on anyway"
}

# pending_migrations: migration classes of the tree that production has not run (informational)
pending_migrations() {
  local applied tree pending
  applied="$(ask migrations)"
  if [ "$DRY_RUN" = 1 ]; then return 0; fi
  tree="$(cd "$ROOT" && grep -ho 'export class [A-Za-z0-9_]*' parisahon-api/src/migrations/*.ts | awk '{print $3}' | sort -u)"
  pending="$(comm -23 <(printf '%s\n' "$tree") <(printf '%s\n' "$applied" | tr -d '\r' | sort -u) | grep . || true)"
  log "migrations: $(printf '%s\n' "$applied" | grep -c . || true) applied in production; pending in this tree: $(printf '%s' "$pending" | grep -c . || true)"
  if [ -n "$pending" ]; then printf '%s\n' "$pending" | sed 's/^/    /' >&3; fi
}
