# shellcheck shell=bash
# Compile checks and service tests of the tree on the server, in a private folder per TAG, one heavy job
# at a time (flock). Same as the old tsc-check.sh, client-check.sh and svc-test.sh, but the exit code says
# the result.   stdin: tar of the sources.   Vars: WHAT (api|client|baseline|telegram|whatsapp), TAG, FILTER
case "$WHAT" in
  api)
    D="$QA/tsc/$TAG"
    rm -rf "$D" && mkdir -p "$D" && tar xf - --no-same-owner -C "$D"
    ln -s "$QA/repo/parisahon-api/node_modules" "$D/node_modules"
    code=0
    heavy docker run --rm --cpus 1 --memory 1400m -e NODE_OPTIONS=--max-old-space-size=1100 -v "$D:$D" \
      -v "$QA/repo/parisahon-api/node_modules:$QA/repo/parisahon-api/node_modules:ro" -w "$D" "$API_IMAGE" \
      node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json > "$D/tsc.log" 2>&1 </dev/null || code=$?
    if [ -n "$FILTER" ]; then grep -F -- "$FILTER" "$D/tsc.log" | head -60 || true; else head -80 "$D/tsc.log"; fi
    n=$(grep -c 'error TS' "$D/tsc.log" || true)
    [ "$code" -eq 0 ] || fail "TSC ERRORS: $n (all files; log $D/tsc.log)"
    say "TSC OK" ;;
  client|baseline)
    D="$QA/vtsc/$TAG"
    rm -rf "$D" && mkdir -p "$D" && tar xf - --no-same-owner -C "$D"
    find "$D" -type f \( -name '*.ts' -o -name '*.vue' -o -name '*.js' -o -name '*.mjs' -o -name '*.json' \) -exec sed -i 's/\r$//' {} +
    ln -s "$STAGING_WEB/node_modules" "$D/node_modules"
    heavy docker run --rm --cpus 1 --memory 700m -v "$D:$D" -v "$QA/sfc-check.cjs:/sfc-check.cjs:ro" \
      -v "$STAGING_WEB/node_modules:$STAGING_WEB/node_modules:ro" -w "$D" "$NODE_IMAGE" \
      node /sfc-check.cjs "$D" > "$D/check.log" 2> "$D/check.err" </dev/null || true
    grep -q '^checked;' "$D/check.err" || { tail -15 "$D/check.err" || true; fail "the client check did not run"; }
    { sort -u "$D/check.log" | grep . || true; } > "$D/errors.txt"
    if [ "$WHAT" = baseline ]; then
      cp "$D/errors.txt" "$QA/client-baseline.txt"
      say "baseline saved: $(wc -l < "$QA/client-baseline.txt") errors"
      exit 0
    fi
    sed -E 's/:[0-9]+: / /' "$QA/client-baseline.txt" | sort -u > "$D/base.key"
    awk '{k=$0; sub(/:[0-9]+: /, " ", k); print k "\t" $0}' "$D/errors.txt" | sort > "$D/cur.key"
    { cut -f1 "$D/cur.key" | grep . | sort -u | comm -23 - "$D/base.key" || true; } > "$D/new.key"
    if [ -s "$D/new.key" ]; then grep -F -f "$D/new.key" "$D/cur.key" | cut -f2 | grep -F -- "$FILTER" | head -60 || true; fi
    n=$(grep -c . "$D/new.key" || true)
    [ "$n" -eq 0 ] || fail "CLIENT NEW ERRORS: $n (all files; against the baseline $QA/client-baseline.txt)"
    say "CLIENT OK" ;;
  telegram|whatsapp)
    D="$QA/svc/$TAG-$WHAT"
    rm -rf "$D" && mkdir -p "$D" && tar xf - --no-same-owner -C "$D"
    code=0
    if [ "$WHAT" = telegram ]; then
      flock -w 1800 "$QA/svc.lock" docker run --rm --cpus 1 --memory 900m -v "$D:/app" -w /app -e SERVICE_DB=/tmp/t.db \
        -e LOGS_DIR=/tmp/logs "$TG_IMAGE:latest" python -m unittest discover -s tests -t . > "$D/test.log" 2>&1 </dev/null || code=$?
    else
      flock -w 1800 "$QA/svc.lock" docker run --rm --cpus 1 --memory 900m -v "$D:/app" \
        -v "$CRM2/parisahon-whatsapp-service/node_modules:/app/node_modules:ro" -w /app "$API_IMAGE" \
        node --test tests/ > "$D/test.log" 2>&1 </dev/null || code=$?
    fi
    tail -30 "$D/test.log" || true
    [ "$code" -eq 0 ] || fail "$WHAT tests failed (log $D/test.log)"
    say "$WHAT tests OK" ;;
  *) fail "unknown check: $WHAT" ;;
esac
