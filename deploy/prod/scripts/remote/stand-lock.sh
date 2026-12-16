# shellcheck shell=bash
# One release.sh stand run at a time on the QA stand (a folder as the lock; older than 6 h counts as dead).
# Vars: ACTION (lock|unlock), TOKEN, OWNER, TAKE (1 = take a lock held by someone else)
L="$QA/release-stand.lock"
case "$ACTION" in
  lock)
    if ! mkdir "$L" 2>/dev/null; then
      age=$(( $(date +%s) - $(stat -c %Y "$L") ))
      who=$(cut -d' ' -f2- "$L/owner" 2>/dev/null || echo "?")
      if [ "$TAKE" = 1 ] || [ "$age" -gt 21600 ]; then
        say "taking the QA stand lock of: $who ($((age / 60)) min old)"
        rm -rf "$L" && mkdir "$L"
      else
        fail "the QA stand is in use by: $who (for $((age / 60)) min). Wait, or --take-lock if that run is dead"
      fi
    fi
    printf '%s %s\n' "$TOKEN" "$OWNER" > "$L/owner"
    say "QA stand locked for this run" ;;
  unlock)
    if [ "$(cut -d' ' -f1 "$L/owner" 2>/dev/null || true)" = "$TOKEN" ]; then rm -rf "$L"; say "QA stand unlocked"; fi ;;
  *) fail "ACTION lock|unlock" ;;
esac
