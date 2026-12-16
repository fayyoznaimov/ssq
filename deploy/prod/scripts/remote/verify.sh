# shellcheck shell=bash
# After a release: containers run, the API log has no WARN/ERROR since SINCE (or since its start, if later)
# and its start lists the routes (new ones against the last API release), nginx has no 5xx since SINCE, the
# watchdog state has no problem
# but the allowed ones, the site and the API answer from outside. Read-only (writes nothing).
# Vars: SINCE (docker logs --since: 30m, 2026-12-15T20:00:00Z), ALLOWED_PROBLEMS (watchdog keys, e.g. "offsite")
problems=0
problem() { say "PROBLEM: $*"; problems=$((problems + 1)); }
lines() { printf '%s' "$1" | grep -c . || true; }

for c in crm2-app crm2-telegram crm2-whatsapp crm2-ftp crm2-stt crm-db crm-nginx; do
  st=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo missing)
  [ "$st" = running ] || problem "container $c is $st"
done

started=$(docker inspect -f '{{.State.StartedAt}}' crm2-app 2>/dev/null || true)
if [ -n "$started" ]; then
  routes=$(docker logs --since "$started" crm2-app 2>&1 | strip_ansi | grep -oE 'Mapped \{[^}]*\}' | sort -u || true)
  bad=$(docker logs --since "$SINCE" crm2-app 2>&1 | strip_ansi | grep -E '\b(WARN|ERROR)\b' || true)
  say "crm2-app: started $started, $(lines "$routes") routes mapped"
  if [ -n "$bad" ]; then
    problem "the API log has $(lines "$bad") WARN/ERROR lines since $SINCE (first 20):"
    printf '%s\n' "$bad" | head -20 | clip 300 | sed 's/^/    /' || true
  else
    say "API log: no WARN/ERROR since $SINCE"
  fi
  last=$(grep -E '^[0-9]{8}-[0-9]+ api ' "$REL/releases.log" 2>/dev/null | tail -1 | awk '{print $3}' || true)
  if [ -n "$last" ] && [ -s "$last/routes.before" ]; then
    new=$(comm -13 "$last/routes.before" <(printf '%s\n' "$routes" | grep . || true) || true)
    gone=$(comm -23 "$last/routes.before" <(printf '%s\n' "$routes" | grep . || true) || true)
    say "routes against the release $(basename "$last"): $(lines "$new") new, $(lines "$gone") gone"
    [ -z "$new" ] || { printf '%s\n' "$new" | sed 's/^/    new: /' | head -60 || true; }
    [ -z "$gone" ] || { printf '%s\n' "$gone" | sed 's/^/    gone: /' | head -30 || true; }
  fi
else
  problem "crm2-app does not exist"
fi

err5=$(docker logs --since "$SINCE" crm-nginx 2>/dev/null | awk '$9 ~ /^5[0-9][0-9]$/' || true)
if [ -n "$err5" ]; then
  problem "nginx answered 5xx $(lines "$err5") times since $SINCE (last 10):"
  printf '%s\n' "$err5" | tail -10 | clip 250 | sed 's/^/    /'
else
  say "nginx: no 5xx since $SINCE"
fi

if ! python3 - "$OPS_STATUS" "$ALLOWED_PROBLEMS" <<'PY'; then problem "the watchdog state (above)"; fi
import datetime, json, sys
d = json.load(open(sys.argv[1]))
allowed = set(sys.argv[2].split())
at = d.get("at", "")
age = None
try:
    age = (datetime.datetime.now(datetime.timezone.utc)
           - datetime.datetime.strptime(at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)).total_seconds()
except ValueError:
    pass
print("  watchdog state of %s%s" % (at, "" if age is None else " (%d min ago)" % (age // 60)))
bad = 0
for k, v in (d.get("problems") or {}).items():
    print("    %s %s: %s" % ("allowed:" if k in allowed else "PROBLEM:", k, str(v)[:200]))
    bad += k not in allowed
if age is None or age > 900:
    print("    PROBLEM: the watchdog state is older than 15 min")
    bad += 1
sys.exit(1 if bad else 0)
PY

site=$(http_code "$PUBLIC_URL/"); health=$(http_code "$PUBLIC_URL/api/v1/health")
say "from outside: site $site, API health $health"
[ "$site" = 200 ] || problem "the site answers $site"
[ "$health" = 200 ] || problem "the API health answers $health"

[ "$problems" -eq 0 ] || fail "$problems problem(s), see above"
say "verify: all good"
