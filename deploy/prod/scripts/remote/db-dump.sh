# shellcheck shell=bash
# Dump of the production database before a release: $BK/db-before-<LABEL>-<STAMP>.dump.
# Vars: STAMP, LABEL
db_dump "$LABEL"
