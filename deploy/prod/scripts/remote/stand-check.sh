# shellcheck shell=bash
# Runs the check sets on the QA stand (`qa check`, one after another), judges their logs, makes sure the
# stand still holds the expected tree, and only then records the pass in $REL/stand-pass.log.
# Vars: SETS (space-separated), EXPECT_API, EXPECT_CLIENT, COMMIT, OWNER
export PATH="$PATH:/usr/local/bin"
say "checks on the QA stand: $SETS"
# shellcheck disable=SC2086 # the set names are words
qa check $SETS || fail "qa check did not run"
failed=0
# shellcheck disable=SC2086
treetool check-logs "$QA/results" $SETS || failed=1
expect_hash "QA stand API after the checks" "api:$QA/repo/parisahon-api" "$EXPECT_API"
expect_hash "QA stand client after the checks" "client:$QA/repo/parisahon-client/app" "$EXPECT_CLIENT"
[ "$failed" = 0 ] || fail "some sets failed (logs: $QA/results/<set>.log): nothing recorded"
mkdir -p "$REL"
printf '%s api=%s client=%s sets=%s commit=%s by=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$EXPECT_API" "$EXPECT_CLIENT" \
  "$(printf '%s' "$SETS" | tr ' ' ',')" "$COMMIT" "$OWNER" >> "$REL/stand-pass.log"
say "recorded in $REL/stand-pass.log: this tree passed $SETS"
