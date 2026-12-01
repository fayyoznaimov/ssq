#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Parisa CRM: remove the MOCK data set of wipe_and_seed.py from a CRM database, keep the real data.

  python3 remove_mock.py --db crm_staging                     # the plan only (read only): what goes, what stays; exit 2
  python3 remove_mock.py --db crm_staging --rollback          # all of it and the checks, then ROLLBACK (dry run)
  python3 remove_mock.py --db crm_staging --i-have-a-backup   # delete + checks in ONE transaction, COMMIT

Only the databases parisahon (production) and crm_staging are accepted.

Which rows are mock: wipe_and_seed.py put the mock rows of every table into an id range of their own and marked
it on the table's sequence («COMMENT ON SEQUENCE … 'parisa-mock <first>-<last>'»); the sequence stands after the
range, so nothing else ever got those ids. This script reads those marks (and, as a cross-check, the «mock ids:»
line of the seed's run log) and deletes
  - every row in the mock range of the business tables (staff and contacts, companies, deals and their
    contacts / products / fields / stage history, tasks, notifications, letters, calls, history, products,
    the field values of all of them, groups without a remaining member);
  - every row created later that hangs on a mock row: the history, tasks, files, trigger runs of a mock deal,
    the AI rows (ai_job, conversation_turn / _item, market_mention, deal_inbound, conversation_review,
    ai_notice) of mock deals and mock staff, bot links / reminders, recorder tokens, call uploads, mailboxes,
    messenger links of mock staff, read marks, …
It keeps the pipeline and its stages, the task types, the setting row and ALL custom field definitions (made by
the seed, used by the real data), the admin and what belongs to him, and every row that is not mock: the real
staff, their group, companies, contacts and field values. The journal audit_log is not touched: it is
append-only by design (trigger audit_log_guard; DELETE only by the retention cleanup), it has no foreign keys
and a row outlives what it is about.

Refuses (nothing changed) when a mock-range row does not look mock (staff e-mail not on example.com, contact phone
outside the reserved ranges, a mock row pointing to a real one), when a real row looks mock, when a kept row
refers to a row that would go (other than the few links that are cleared on purpose: setting.defaultAgentId,
the admin's «Не клиент» list), or when the seed log disagrees with the marks.
No sequence is touched (no setval, no ALTER SEQUENCE, the marks stay): --rollback and a failed run leave the
database exactly as it was, and the script compares every sequence and an md5 of every table to prove it.
Talks to Postgres through `docker exec -i <container> psql`; Python 3.8+, standard library only. See README.md.
"""

import argparse
import os
import re
import subprocess
import sys

ADMIN_ID = 1
TZ_NAME = 'Asia/Tashkent'
DATABASES = ('parisahon', 'crm_staging')
SEED_DIR = '/root/crm2/seed'
MARK_RE = re.compile(r'^parisa-mock (\d+)-(\d+)$')
SEP = '\x1f'

# made by the seed inside its ranges, but used by the real data / the system: kept as they are
KEEP_SEEDED = ('collection', 'deal_stage', 'task_type', 'setting', 'filler')
# the seed marks these; without them there is nothing to recognise
REQUIRED_MARKS = ('user', 'company', 'deal')
# mock e-mail domains and phone ranges of wipe_and_seed.py (README «Безопасность»)
MOCK_MAIL = r"'@example\.(com|org|net)$'"
MOCK_PHONE = r"'^\+(998000|996000|7000000)'"

# a row of <child> created at any time goes with the mock row its <col> points to (it belongs to it)
OWNED = [
    ('user_filler', 'user_id', 'user'),
    ('company_filler', 'company_id', 'company'),
    ('deal_filler', 'deal_id', 'deal'),
    ('product_filler', 'product_id', 'product'),
    ('deal_product', 'deal_id', 'deal'),
    ('deal_stage_record', 'deal_id', 'deal'),
    ('notification', 'company_id', 'company'),
    ('email_to', 'email_id', 'email'),
    ('email_cc', 'email_id', 'email'),
    ('file', 'email_id', 'email'),
    ('recording', 'user_id', 'user'),
    ('call_upload', 'user_id', 'user'),
    ('call_upload', 'recording_id', 'recording'),
    ('recorder_token', 'user_id', 'user'),
    ('email_transporter', 'user_id', 'user'),
    ('email_template', 'created_by', 'user'),
    ('messenger_ignore', 'agent_id', 'user'),
    ('ai_notice', 'user_id', 'user'),
    ('conversation_turn', 'deal_id', 'deal'),
    ('conversation_item', 'deal_id', 'deal'),
    ('conversation_item', 'turn_id', 'conversation_turn'),
    ('market_mention', 'deal_id', 'deal'),
    ('market_mention', 'turn_id', 'conversation_turn'),
    ('deal_inbound', 'deal_id', 'deal'),
    ('conversation_review', 'deal_id', 'deal'),
    ('trigger_run', 'deal_id', 'deal'),
]

# tables without an id column: their rows go by a condition on what they belong to
PRED_TABLES = {
    'deal_user': '"dealId" IN {deal}',
    'email_read': 'email_id IN {email} OR user_id IN {user}',
    'deal_file': '"dealId" IN {deal} OR "fileId" IN {file}',
    'bot_account': 'user_id IN {user}',
    'bot_link_code': 'user_id IN {user}',
    'bot_reminder': 'task_id IN {task}',
    'control_notice': 'event_id IN {event}',
    'messenger_account': 'user_id IN {user}',
    'telegram_remote_file': 'agent_id IN {user}',
    'deal_number_backup': 'deal_id IN {deal}',
}

# links of kept rows to mock rows that are cleared on purpose (the kept row stays valid without them)
CLEARED = {
    ('setting', 'defaultAgentId'): 'the default responsible of new deals was a mock employee',
    ('messenger_ignore', 'contact_id'): 'an entry of the admin\'s «Не клиент» list was linked to a mock contact',
    ('messenger_ignore', 'created_by'): 'an entry of the admin\'s «Не клиент» list was made by a mock employee',
}

# ids without a foreign key that point to rows: (table, column, target)
SOFT_REFS = [
    ('conversation_turn', 'from_event_id', 'event'), ('conversation_turn', 'to_event_id', 'event'),
    ('conversation_item', 'event_id', 'event'),
    ('market_mention', 'event_id', 'event'),
    ('deal_inbound', 'event_id', 'event'), ('deal_inbound', 'quote_event_id', 'event'),
    ('deal_inbound', 'note_event_id', 'event'),
    ('conversation_review', 'from_event_id', 'event'), ('conversation_review', 'to_event_id', 'event'),
]

# tables that are kept whole on purpose (besides KEEP_SEEDED and the tables without deletions)
KEPT_WHOLE = {
    'migrations': 'service table',
    'typeorm_metadata': 'service table',
    'audit_log': 'append-only journal (trigger audit_log_guard): not touched by design',
    'ai_usage': 'daily counters of AI calls (budget), not about any deal',
    'trigger': 'deal automation settings (none refers to mock rows, else refused)',
}

# the columns the rules above use (checked before anything is read)
NEEDED_COLUMNS = {
    'user': ['id', 'role', 'email', 'phone', 'group_id', 'company_id', 'created_by', 'deleted_at', 'username'],
    'company': ['id', 'email', 'phone', 'created_by', 'deleted_at'],
    'deal': ['id', 'company_id', 'agent_id'],
    'task': ['id', 'deal_id', 'company_id', 'ctr_agent_id', 'agent_id'],
    'event': ['id', 'deal_id', 'company_id', 'contact_id', 'task_id', 'user_id', 'target_user_id'],
    'group': ['id', 'name'],
}


def out(text=''):
    print(text, flush=True)


def qi(name):
    return '"' + name.replace('"', '""') + '"'


def q(text):
    return "'" + str(text).replace("'", "''") + "'"


class Db:
    def __init__(self, container, user, name):
        self.name = name
        self.cmd = ['docker', 'exec', '-i', '-e', 'PGCLIENTENCODING=UTF8', container,
                    'psql', '-U', user, '-d', name, '-v', 'ON_ERROR_STOP=1', '-X', '-q']

    def rows(self, sql):
        """Read only: one statement in its own READ ONLY transaction."""
        res = subprocess.run(self.cmd + ['-A', '-t', '-F', SEP],
                             input='BEGIN READ ONLY;\n' + sql.rstrip().rstrip(';') + ';\nCOMMIT;\n',
                             capture_output=True, encoding='utf-8')
        if res.returncode != 0:
            raise SystemExit(f'psql failed ({self.name}): {res.stderr.strip()}')
        return [line.split(SEP) for line in res.stdout.split('\n') if line != '']

    def script(self, sql):
        """The script of the run: returns (exit code, tagged output rows, notices/errors)."""
        res = subprocess.run(self.cmd + ['-A', '-t', '-F', SEP], input=sql, capture_output=True, encoding='utf-8')
        rows = [line.split(SEP) for line in res.stdout.split('\n') if line != '']
        return res.returncode, rows, res.stderr


# ======================================================================================= the catalog

def catalog(db):
    tables = [r[0] for r in db.rows(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY 1")]
    cols = {}
    notnull = {}
    for t, c, nn in db.rows("SELECT table_name, column_name, is_nullable FROM information_schema.columns "
                            "WHERE table_schema = 'public'"):
        cols.setdefault(t, set()).add(c)
        notnull[(t, c)] = nn == 'NO'
    fks = []
    for child, col, parent, refcol, multi in db.rows("""
        SELECT cl.relname, a.attname, rc.relname, ra.attname, (array_length(c.conkey, 1) > 1)::text
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = cl.relnamespace
          JOIN pg_class rc ON rc.oid = c.confrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[1]
         WHERE c.contype = 'f' AND ns.nspname = 'public' ORDER BY 1, 2"""):
        if multi == 'true':
            raise SystemExit(f'a foreign key of {child} has several columns: this script does not know such keys, nothing done')
        if refcol != 'id':
            raise SystemExit(f'the foreign key {child}.{col} points to {parent}.{refcol}, not to an id: unknown, nothing done')
        fks.append(dict(child=child, col=col, parent=parent, notnull=notnull[(child, col)]))
    return tables, cols, fks


def read_marks(db):
    """{table: (first, last, sequence)} of the sequences marked «parisa-mock <first>-<last>» (owned by table.id)."""
    marks = {}
    for t, col, seq, cmt in db.rows("""
        SELECT t.relname, a.attname, s.relname, coalesce(obj_description(s.oid, 'pg_class'), '')
          FROM pg_depend d
          JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
          JOIN pg_class t ON t.oid = d.refobjid
          JOIN pg_namespace n ON n.oid = t.relnamespace
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
         WHERE n.nspname = 'public' AND d.deptype IN ('a', 'i') ORDER BY 1"""):
        m = MARK_RE.match(cmt)
        if m and col == 'id':
            marks[t] = (int(m.group(1)), int(m.group(2)), seq)
    return marks


def seed_log_ranges(path):
    """The «mock ids: group 101-102; user 201-255; …» line of the last seed run: {table: (first, last)}."""
    found = None
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('mock ids: '):
                found = line[len('mock ids: '):].strip()
    if found is None:
        return None
    res = {}
    for part in found.split(';'):
        m = re.match(r'^\s*(\S+)\s+(\d+)-(\d+)\s*$', part)
        if m:
            res[m.group(1)] = (int(m.group(2)), int(m.group(3)))
    return res


def seq_state(db):
    names = [r[0] for r in db.rows("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                                   "WHERE n.nspname = 'public' AND c.relkind = 'S' ORDER BY 1")]
    if not names:
        return {}
    parts = [f"SELECT {q(name)}, s.last_value, s.is_called, "
             f"coalesce(obj_description({q('public.' + qi(name))}::regclass, 'pg_class'), '') FROM public.{qi(name)} s"
             for name in names]
    return {r[0]: (int(r[1]), r[2] == 't', r[3]) for r in db.rows(' UNION ALL '.join(parts))}


def fingerprint(db, tables):
    """{table: (rows, md5 of all rows with every column)} — read only."""
    parts = [f"SELECT {q(t)}, count(*), coalesce(md5(string_agg(x::text, E'\\n' ORDER BY x::text)), '-') FROM public.{qi(t)} x"
             for t in tables]
    return {r[0]: (int(r[1]), r[2]) for r in db.rows(' UNION ALL '.join(parts))}


def compare(before, after):
    return [f'  {k}: {before.get(k)} -> {after.get(k)}' for k in sorted(set(before) | set(after)) if before.get(k) != after.get(k)]


# ========================================================================================== the SQL

def build(args, tables, cols, fks, marks):
    present = set(tables)
    has = lambda t, *cs: t in present and all(c in cols.get(t, set()) for c in cs)  # noqa: E731
    id_tables = [t for t in tables if 'id' in cols.get(t, set())]
    rm = lambda t: f"(SELECT id FROM rm WHERE tbl = {q(t)})"  # noqa: E731
    sets = {t: rm(t) for t in ('user', 'company', 'deal', 'task', 'event', 'email', 'file', 'recording',
                               'product', 'conversation_turn', 'group')}

    def pred(t):
        if t in PRED_TABLES:
            return PRED_TABLES[t].format(**sets)
        if t in id_tables:
            return f'x.id IN {rm(t)}'
        return 'FALSE'

    deleting = [t for t in tables if (t in id_tables and t not in KEEP_SEEDED and t not in KEPT_WHOLE)
                or t in PRED_TABLES]
    range_tables = [t for t in marks if t not in KEEP_SEEDED and t != 'group' and t in present]
    plan_only = not args.i_have_a_backup and not args.rollback

    s = ['BEGIN;', "SET LOCAL lock_timeout = '20s';", f'SET LOCAL TIME ZONE {q(TZ_NAME)};',
         "SET LOCAL client_min_messages = notice;"]
    if not plan_only:
        s.append('-- nobody writes into the CRM meanwhile (the API waits for the commit, a few seconds)')
        s.append('LOCK TABLE ' + ', '.join(qi(t) for t in tables if t != 'migrations') + ' IN ACCESS EXCLUSIVE MODE;')
    s += ['CREATE TEMP TABLE rm (tbl text NOT NULL, id bigint NOT NULL, why text NOT NULL, PRIMARY KEY (tbl, id)) ON COMMIT DROP;',
          'CREATE TEMP TABLE mock_range (tbl text PRIMARY KEY, seq text NOT NULL, lo bigint NOT NULL, hi bigint NOT NULL) ON COMMIT DROP;',
          'CREATE TEMP TABLE refuse (what text NOT NULL) ON COMMIT DROP;',
          'CREATE TEMP TABLE fp_before (tbl text PRIMARY KEY, n bigint NOT NULL, h text NOT NULL) ON COMMIT DROP;']
    if plan_only:
        s.append('-- the plan: nothing but these temporary tables may be written')
        s.append('SET LOCAL transaction_read_only = on;')
    s.append('INSERT INTO mock_range VALUES ' + ', '.join(
        f'({q(t)}, {q(seq)}, {lo}, {hi})' for t, (lo, hi, seq) in sorted(marks.items())) + ';')
    # the marks are still what the plan read (under the locks)
    s.append("""DO $marks$
DECLARE r record; cmt text;
BEGIN
  FOR r IN SELECT * FROM mock_range LOOP
    cmt := obj_description(format('public.%I', r.seq)::regclass, 'pg_class');
    IF cmt IS DISTINCT FROM format('parisa-mock %s-%s', r.lo, r.hi) THEN
      RAISE EXCEPTION 'the mark of % changed since it was read (now %): run the script again', r.seq, cmt;
    END IF;
  END LOOP;
END $marks$;""")

    # ---- 1. the rows in the mock ranges
    for t in range_tables:
        lo, hi, _ = marks[t]
        extra = f' AND id <> {ADMIN_ID}' if t == 'user' else ''
        s.append(f"INSERT INTO rm SELECT {q(t)}, id, 'mock range' FROM public.{qi(t)} WHERE id BETWEEN {lo} AND {hi}{extra};")
    # groups of the mock range that keep no member
    if 'group' in marks:
        lo, hi, _ = marks['group']
        s.append(f"""INSERT INTO rm SELECT 'group', g.id, 'mock range' FROM public."group" g
 WHERE g.id BETWEEN {lo} AND {hi}
   AND NOT EXISTS (SELECT 1 FROM public."user" u WHERE u.group_id = g.id AND u.id NOT IN {rm('user')});""")

    # ---- 2. what hangs on them (to a fixed point)
    closure = []
    for child, col, parent in OWNED:
        if has(child, 'id', col) and parent in present:
            closure.append(f"INSERT INTO rm SELECT {q(child)}, c.id, 'hangs on {parent}' FROM public.{qi(child)} c "
                           f"WHERE c.{qi(col)} IN {rm(parent)} ON CONFLICT DO NOTHING")
    # a task belongs to its deal, else its company, else its contact, else its assignee
    closure.append(f"""INSERT INTO rm SELECT 'task', t.id, 'hangs on a mock deal/company/contact/employee' FROM public.task t
 WHERE t.deal_id IN {sets['deal']} OR (t.deal_id IS NULL AND (t.company_id IN {sets['company']}
    OR (t.company_id IS NULL AND (t.ctr_agent_id IN {sets['user']} OR (t.ctr_agent_id IS NULL AND t.agent_id IN {sets['user']})))))
 ON CONFLICT DO NOTHING""")
    # a history entry belongs to its deal, else company, else contact, else task, else the employee
    closure.append(f"""INSERT INTO rm SELECT 'event', e.id, 'hangs on a mock deal/company/contact/task/employee' FROM public.event e
 WHERE e.deal_id IN {sets['deal']} OR (e.deal_id IS NULL AND (e.company_id IN {sets['company']}
    OR (e.company_id IS NULL AND (e.contact_id IN {sets['user']}
    OR (e.contact_id IS NULL AND (e.task_id IN {sets['task']}
    OR (e.task_id IS NULL AND (e.user_id IN {sets['user']} OR e.target_user_id IN {sets['user']}))))))))
 ON CONFLICT DO NOTHING""")
    if has('file', 'id', 'uploaded_by', 'email_id') and has('deal_file', 'fileId', 'dealId'):
        closure.append(f"""INSERT INTO rm SELECT 'file', f.id, 'hangs on a mock deal/employee' FROM public.file f
 WHERE (EXISTS (SELECT 1 FROM public.deal_file df WHERE df."fileId" = f.id AND df."dealId" IN {sets['deal']})
        AND NOT EXISTS (SELECT 1 FROM public.deal_file df WHERE df."fileId" = f.id AND df."dealId" NOT IN {sets['deal']}))
    OR (f.uploaded_by IN {sets['user']} AND f.email_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.deal_file df WHERE df."fileId" = f.id))
 ON CONFLICT DO NOTHING""")
    if has('ai_job', 'id', 'entity', 'entity_id', 'input', 'requested_by', 'kind'):
        closure.append(f"""INSERT INTO rm SELECT 'ai_job', j.id, 'about a mock deal/turn/employee' FROM public.ai_job j
 WHERE (j.entity = 'deal' AND j.entity_id IN {sets['deal']})
    OR (j.entity = 'turn' AND j.entity_id IN {sets['conversation_turn']})
    OR (j.entity = 'user' AND j.entity_id IN {sets['user']})
    OR (j.input ? 'deal_id' AND jsonb_typeof(j.input -> 'deal_id') = 'number' AND (j.input ->> 'deal_id')::bigint IN {sets['deal']})
    OR j.requested_by IN {sets['user']}
    OR (j.entity = 'day' AND jsonb_typeof(j.input -> 'managers') = 'array' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(j.input -> 'managers') m
           WHERE m ->> 'name' IN (SELECT u.username FROM public."user" u WHERE u.id IN {sets['user']} AND u.role <> 'ctr_agent')))
 ON CONFLICT DO NOTHING""")
    if has('phone_original', 'id', 'entity', 'row_id'):
        closure.append(f"""INSERT INTO rm SELECT 'phone_original', p.id, 'about a mock contact/company' FROM public.phone_original p
 WHERE (p.entity IN ('user', 'contact', 'ctr_agent') AND p.row_id IN {sets['user']})
    OR (p.entity = 'company' AND p.row_id IN {sets['company']}) ON CONFLICT DO NOTHING""")
    body = '\n'.join(f"    EXECUTE {q(c)};\n    GET DIAGNOSTICS n = ROW_COUNT; added := added + n;" for c in closure)
    s.append(f"""DO $closure$
DECLARE n bigint; added bigint; rounds int := 0;
BEGIN
  LOOP
    added := 0;
{body}
    rounds := rounds + 1;
    EXIT WHEN added = 0;
    IF rounds > 20 THEN RAISE EXCEPTION 'the rows that hang on mock rows do not settle'; END IF;
  END LOOP;
END $closure$;""")

    # ---- 3. cross-checks: the mock rows look mock, the kept ones do not
    if 'user' in marks:
        lo, hi, _ = marks['user']
        s.append(f"""INSERT INTO refuse SELECT format('user %s (role %s) is in the mock range but does not look mock (e-mail / phone / author)', u.id, u.role)
  FROM public."user" u WHERE u.id IN {sets['user']} AND NOT (
    u.role IN ('manager', 'agent', 'ctr_agent')
    AND (CASE WHEN u.role = 'ctr_agent' THEN coalesce(u.email, '@example.com') ~* {MOCK_MAIL} AND coalesce(u.phone, '+998000') ~ {MOCK_PHONE}
              ELSE coalesce(u.email, '') ~* {MOCK_MAIL} END)
    AND (u.created_by IS NULL OR u.created_by = {ADMIN_ID} OR u.created_by BETWEEN {lo} AND {hi}));""")
    s.append(f"""INSERT INTO refuse SELECT format('user %s (role %s) is kept but looks mock (e-mail on example.* or a reserved phone)', u.id, u.role)
  FROM public."user" u WHERE u.id <> {ADMIN_ID} AND u.id NOT IN {sets['user']}
   AND (coalesce(u.email, '') ~* {MOCK_MAIL} OR coalesce(u.phone, '') ~ {MOCK_PHONE});""")
    s.append(f"""INSERT INTO refuse SELECT format('company %s is in the mock range but does not look mock (e-mail / phone / author %s)', c.id, c.created_by)
  FROM public.company c WHERE c.id IN {sets['company']}
   AND NOT (coalesce(c.email, '@example.com') ~* {MOCK_MAIL} AND coalesce(c.phone, '+998000') ~ {MOCK_PHONE}
            AND (c.created_by IS NULL OR c.created_by = {ADMIN_ID} OR c.created_by IN {sets['user']}));""")
    s.append(f"""INSERT INTO refuse SELECT format('company %s is kept but looks mock (e-mail on example.* or a reserved phone)', c.id)
  FROM public.company c WHERE c.id NOT IN {sets['company']}
   AND (coalesce(c.email, '') ~* {MOCK_MAIL} OR coalesce(c.phone, '') ~ {MOCK_PHONE});""")
    # a mock-range row points to a kept real row (other than the admin and the kept seed objects)
    for fk in fks:
        c, col, p = fk['child'], fk['col'], fk['parent']
        if c in range_tables and p not in KEEP_SEEDED and p != 'group' and p in id_tables:
            admin = f' AND x.{qi(col)} <> {ADMIN_ID}' if p == 'user' else ''
            s.append(f"""INSERT INTO refuse SELECT format('%s rows of the mock range of {c} point to kept {p} rows by {col} (e.g. {c} %s -> {p} %s)', count(*), min(x.id), min(x.{qi(col)}))
  FROM public.{qi(c)} x WHERE x.id IN (SELECT id FROM rm WHERE tbl = {q(c)} AND why = 'mock range')
   AND x.{qi(col)} IS NOT NULL AND x.{qi(col)} NOT IN {rm(p)}{admin} HAVING count(*) > 0;""")

    # ---- 4. kept rows that refer to rows that go: cleared on purpose, or the run is refused
    cleared_sql = []
    for fk in fks:
        c, col, p = fk['child'], fk['col'], fk['parent']
        if p not in id_tables:
            continue
        if (c, col) in CLEARED:
            cleared_sql.append((c, col, p))
            continue
        s.append(f"""INSERT INTO refuse SELECT format('%s kept rows of {c} refer by {col} to {p} rows that would be deleted (e.g. {p} %s)', count(*), min(x.{qi(col)}))
  FROM public.{qi(c)} x WHERE NOT ({pred(c)}) AND x.{qi(col)} IN {rm(p)} HAVING count(*) > 0;""")
    for c, col, p in SOFT_REFS:
        if has(c, col) and p in present:
            s.append(f"""INSERT INTO refuse SELECT format('%s kept rows of {c} refer by {col} (no foreign key) to {p} rows that would be deleted', count(*))
  FROM public.{qi(c)} x WHERE NOT ({pred(c)}) AND x.{qi(col)} IN {rm(p)} HAVING count(*) > 0;""")

    # ---- 5. the report of the plan
    s.append("SELECT 'MARK', tbl, lo, hi FROM mock_range ORDER BY tbl;")
    for t in tables:
        if t in PRED_TABLES:
            s.append(f"SELECT 'COUNT', {q(t)}, count(*), count(*) FILTER (WHERE {pred(t)}), 0 FROM public.{qi(t)} x;")
        elif t in id_tables:
            s.append(f"SELECT 'COUNT', {q(t)}, count(*), count(*) FILTER (WHERE x.id IN (SELECT id FROM rm WHERE tbl = {q(t)} AND why = 'mock range')), "
                     f"count(*) FILTER (WHERE x.id IN (SELECT id FROM rm WHERE tbl = {q(t)} AND why <> 'mock range')) FROM public.{qi(t)} x;")
        else:
            s.append(f"SELECT 'COUNT', {q(t)}, count(*), 0, 0 FROM public.{qi(t)} x;")
    s.append("SELECT 'WHY', tbl, why, count(*) FROM rm WHERE why <> 'mock range' GROUP BY 2, 3 ORDER BY 2, 3;")
    # the kept seed objects
    keep_q = {
        'collection': "SELECT 'KEEP', 'collection', id, name || CASE WHEN is_active THEN ' (active)' ELSE '' END FROM public.collection",
        'deal_stage': "SELECT 'KEEP', 'deal_stage', id, name || ' (' || coalesce(kind, '') || ')' FROM public.deal_stage",
        'task_type': "SELECT 'KEEP', 'task_type', id, name FROM public.task_type",
        'setting': "SELECT 'KEEP', 'setting', id, 'default stage ' || coalesce(default_stage_id::text, '-') || ', default agent ' || coalesce(\"defaultAgentId\"::text, '-') FROM public.setting",
        'filler': "SELECT 'KEEP', 'filler', id, target || ': ' || field || CASE WHEN is_required THEN ' (required)' ELSE '' END FROM public.filler",
    }
    for t in KEEP_SEEDED:
        if t in marks and t in present:
            lo, hi, _ = marks[t]
            s.append(f"{keep_q[t]} WHERE id BETWEEN {lo} AND {hi} ORDER BY id;")
    if 'group' in marks:
        lo, hi, _ = marks['group']
        s.append(f"""SELECT 'KEEPGROUP', g.id, g.name, (SELECT count(*) FROM public."user" u WHERE u.group_id = g.id) FROM public."group" g
 WHERE g.id BETWEEN {lo} AND {hi} AND g.id NOT IN {sets['group']} ORDER BY g.id;""")
    # staff that go, with what the outside services may hold for them
    links = []
    for t in ('messenger_account', 'bot_account', 'recorder_token', 'call_upload'):
        links.append(f"(SELECT count(*) FROM public.{qi(t)} y WHERE y.user_id = u.id)" if has(t, 'user_id') else '0')
    s.append(f"""SELECT 'STAFF', u.id, u.role, u.email, {', '.join(links)} FROM public."user" u
 WHERE u.id IN {sets['user']} AND u.role <> 'ctr_agent' ORDER BY u.id;""")
    s.append(f"""SELECT 'CONTACTS', count(*), min(u.id), max(u.id) FROM public."user" u WHERE u.id IN {sets['user']} AND u.role = 'ctr_agent';""")
    # what stays of the real data
    s.append(f"""SELECT 'REAL', (SELECT count(*) FROM public.company c WHERE c.deleted_at IS NULL AND c.id NOT IN {sets['company']}),
       (SELECT count(*) FROM public."user" u WHERE u.role = 'ctr_agent' AND u.deleted_at IS NULL AND u.id NOT IN {sets['user']}),
       (SELECT count(*) FROM public."user" u WHERE u.role <> 'ctr_agent' AND u.id <> {ADMIN_ID} AND u.deleted_at IS NULL AND u.id NOT IN {sets['user']}),
       (SELECT count(*) FROM public.deal d WHERE d.id NOT IN {sets['deal']});""")
    for c, col, p in cleared_sql:
        s.append(f"SELECT 'CLEAR', {q(c)}, {q(col)}, count(*) FROM public.{qi(c)} x WHERE NOT ({pred(c)}) AND x.{qi(col)} IN {rm(p)};")
    s.append("SELECT 'REFUSE', what FROM refuse ORDER BY what;")

    if plan_only:
        s.append('ROLLBACK;')
        return '\n'.join(s) + '\n'

    # ---- 6. the change
    s.append("""DO $refuse$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM refuse;
  IF n > 0 THEN RAISE EXCEPTION 'refused: % problem(s), see the REFUSE lines; nothing changed', n; END IF;
END $refuse$;""")
    for c, col, p in cleared_sql:
        s.append(f"UPDATE public.{qi(c)} x SET {qi(col)} = NULL WHERE NOT ({pred(c)}) AND x.{qi(col)} IN {rm(p)};")
    # the md5 of the kept rows of every table, to compare with the tables after the deletion
    for t in tables:
        s.append(f"INSERT INTO fp_before SELECT {q(t)}, count(*), coalesce(md5(string_agg(x::text, E'\\n' ORDER BY x::text)), '-') "
                 f"FROM public.{qi(t)} x WHERE NOT ({pred(t)});")
    # links between rows that all go are cleared first (they may point both ways: company <-> contact)
    dels = [t for t in deleting]
    for fk in fks:
        c, col, p = fk['child'], fk['col'], fk['parent']
        if c in dels and p in dels and not fk['notnull']:
            s.append(f"UPDATE public.{qi(c)} x SET {qi(col)} = NULL WHERE ({pred(c)}) AND x.{qi(col)} IS NOT NULL AND x.{qi(col)} IN {rm(p)};")
    # children first, by the NOT NULL keys
    order = []
    left = list(dels)
    while left:
        ready = [t for t in left if not any(fk['notnull'] and fk['parent'] == t and fk['child'] != t and fk['child'] in left
                                            for fk in fks)]
        if not ready:
            raise SystemExit('internal error: the tables to delete from form a cycle of NOT NULL keys: ' + ', '.join(left))
        for t in ready:
            order.append(t)
            left.remove(t)
    for t in order:
        s.append(f"WITH d AS (DELETE FROM public.{qi(t)} x WHERE {pred(t)} RETURNING 1) SELECT 'DELETED', {q(t)}, count(*) FROM d;")

    # ---- 7. the checks (any failure: exception, the transaction is rolled back)
    fp_after = ' UNION ALL '.join(
        f"SELECT {q(t)} AS tbl, count(*) AS n, coalesce(md5(string_agg(x::text, E'\\n' ORDER BY x::text)), '-') AS h FROM public.{qi(t)} x"
        for t in tables)
    s.append(f"""DO $fp$
DECLARE bad text;
BEGIN
  SELECT string_agg(coalesce(a.tbl, b.tbl), ', ') INTO bad
    FROM fp_before b FULL JOIN ({fp_after}) a ON a.tbl = b.tbl
   WHERE a.n IS DISTINCT FROM b.n OR a.h IS DISTINCT FROM b.h;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'the kept rows changed in: %', bad; END IF;
  RAISE NOTICE 'check: every kept row of every table is exactly as before (md5 of all columns)';
END $fp$;""")
    left_checks = []
    for t in dels:
        left_checks.append(f"SELECT {q(t)} AS tbl, count(*) AS n FROM public.{qi(t)} x WHERE {pred(t)}")
    s.append(f"""DO $left$
DECLARE bad text;
BEGIN
  SELECT string_agg(tbl || ' ' || n, ', ') INTO bad FROM ({' UNION ALL '.join(left_checks)}) z WHERE n > 0;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'rows that should be gone are still there: %', bad; END IF;
END $left$;""")
    range_checks = []
    for t in range_tables + (['group'] if 'group' in marks else []):
        lo, hi, _ = marks[t]
        keep = f" AND x.id NOT IN (SELECT g.id FROM public.\"group\" g WHERE EXISTS (SELECT 1 FROM public.\"user\" u WHERE u.group_id = g.id))" if t == 'group' else ''
        keep += f' AND x.id <> {ADMIN_ID}' if t == 'user' else ''
        range_checks.append(f"SELECT {q(t)} AS tbl, count(*) AS n FROM public.{qi(t)} x WHERE x.id BETWEEN {lo} AND {hi}{keep}")
    if range_checks:
        s.append(f"""DO $ranges$
DECLARE bad text;
BEGIN
  SELECT string_agg(tbl || ' ' || n, ', ') INTO bad FROM ({' UNION ALL '.join(range_checks)}) z WHERE n > 0;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'mock ranges not empty: %', bad; END IF;
  RAISE NOTICE 'check: the mock ranges are empty (but the kept seed objects)';
END $ranges$;""")
    s.append(dangling_sql(fks, 'DANGLING'))
    s.append(f"""DO $real$
DECLARE companies bigint; contacts bigint; staff bigint; admin_ok boolean;
BEGIN
  SELECT count(*) INTO companies FROM public.company WHERE deleted_at IS NULL;
  SELECT count(*) INTO contacts FROM public."user" WHERE role = 'ctr_agent' AND deleted_at IS NULL;
  SELECT count(*) INTO staff FROM public."user" WHERE role <> 'ctr_agent' AND id <> {ADMIN_ID} AND deleted_at IS NULL;
  SELECT EXISTS (SELECT 1 FROM public."user" WHERE id = {ADMIN_ID} AND role = 'admin' AND deleted_at IS NULL) INTO admin_ok;
  IF NOT admin_ok THEN RAISE EXCEPTION 'the admin (user {ADMIN_ID}) is not a live admin any more'; END IF;
  IF companies <> {args.expect_companies} OR contacts <> {args.expect_contacts} OR staff <> {args.expect_staff} THEN
    RAISE EXCEPTION 'the real data is not what is expected: companies % (expected {args.expect_companies}), contacts % (expected {args.expect_contacts}), staff % (expected {args.expect_staff}); see --expect-*',
      companies, contacts, staff;
  END IF;
  RAISE NOTICE 'check: real data: % companies, % contacts, % staff and the admin', companies, contacts, staff;
END $real$;""")
    s.append(after_sql(args))
    s.append("SELECT 'FPB', tbl, n, h FROM fp_before ORDER BY tbl;")
    if args.test_fail:
        s.append("DO $fail$ BEGIN RAISE EXCEPTION 'test: a failure right before the end of the transaction'; END $fail$;")
    s.append('ROLLBACK;' if args.rollback else 'COMMIT;')
    return '\n'.join(s) + '\n'


def dangling_sql(fks, tag):
    """Every foreign key: rows whose reference has no row (the database enforces them; checked anyway)."""
    parts = [f"SELECT {q(fk['child'] + '.' + fk['col'])} AS fk, count(*) AS n FROM public.{qi(fk['child'])} x "
             f"WHERE x.{qi(fk['col'])} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.{qi(fk['parent'])} p WHERE p.id = x.{qi(fk['col'])})"
             for fk in fks]
    return f"""DO $dangling$
DECLARE bad text;
BEGIN
  SELECT string_agg(fk || ' ' || n, ', ') INTO bad FROM ({' UNION ALL '.join(parts)}) z WHERE n > 0;
  IF bad IS NOT NULL THEN RAISE EXCEPTION '{tag}: references without a row: %', bad; END IF;
  RAISE NOTICE 'check: all {len(fks)} foreign keys resolve (no dangling reference)';
END $dangling$;"""


def after_sql(args):
    """The state of the real data, printed (the same query runs again after the COMMIT)."""
    return f"""SELECT 'AFTER',
  (SELECT count(*) FROM public.company WHERE deleted_at IS NULL),
  (SELECT count(*) FROM public."user" WHERE role = 'ctr_agent' AND deleted_at IS NULL),
  (SELECT count(*) FROM public."user" WHERE role <> 'ctr_agent' AND id <> {ADMIN_ID} AND deleted_at IS NULL),
  (SELECT count(*) FROM public.company_filler),
  (SELECT count(*) FROM public.user_filler),
  (SELECT count(*) FROM public.deal),
  (SELECT count(*) FROM public.task),
  (SELECT count(*) FROM public.event),
  (SELECT count(*) FROM public.email),
  (SELECT string_agg(g.name || ' (' || (SELECT count(*) FROM public."user" u WHERE u.group_id = g.id) || ')', ', ' ORDER BY g.id) FROM public."group" g),
  (SELECT count(*) FROM public.filler),
  (SELECT count(*) FROM public.company c WHERE c.deleted_at IS NULL AND c.created_by IN
     (SELECT id FROM public."user" WHERE role <> 'ctr_agent' AND id <> {ADMIN_ID}));"""


ADMIN_LINKS = [('messenger_account', 'user_id'), ('email_transporter', 'user_id'), ('bot_account', 'user_id'),
               ('messenger_ignore', 'agent_id'), ('email_template', 'created_by'), ('recorder_token', 'user_id')]


def admin_links(db, tables, cols):
    parts = [f"SELECT {q(t)}, count(*) FROM public.{qi(t)} WHERE {qi(c)} = {ADMIN_ID}"
             for t, c in ADMIN_LINKS if t in tables and c in cols.get(t, set())]
    return {r[0]: int(r[1]) for r in db.rows(' UNION ALL '.join(parts))} if parts else {}


# ============================================================================================== main

def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    ap = argparse.ArgumentParser(description='Remove the mock data of wipe_and_seed.py from a Parisa CRM database; keep the real data.')
    ap.add_argument('--db', required=True, choices=DATABASES, help='parisahon (production) or crm_staging: nothing else')
    ap.add_argument('--i-have-a-backup', action='store_true', help='without it the script only shows the plan (read only)')
    ap.add_argument('--rollback', action='store_true',
                    help='do everything and run the checks, then ROLLBACK: nothing changes (a dry run, no backup needed)')
    ap.add_argument('--container', default='crm-db', help='Postgres container (default crm-db)')
    ap.add_argument('--db-user', default='root', help='database role psql connects as (default root)')
    ap.add_argument('--seed-log', help=f'log of the last wipe_and_seed.py run on this database, for the cross-check of the '
                                       f'ranges (default {SEED_DIR}/run-<db>.log if it exists)')
    ap.add_argument('--expect-companies', type=int, default=50, help='real companies after the removal (default 50)')
    ap.add_argument('--expect-contacts', type=int, default=99, help='real contacts after the removal (default 99)')
    ap.add_argument('--expect-staff', type=int, default=4, help='real staff besides the admin after the removal (default 4)')
    ap.add_argument('--sql-out', help='also write the SQL of the run to this file (chmod 600) for review')
    ap.add_argument('--test-fail', action='store_true', help=argparse.SUPPRESS)   # staging: fail right before the end
    args = ap.parse_args()
    if args.test_fail and args.db != 'crm_staging':
        raise SystemExit('--test-fail is for crm_staging only')
    if args.rollback and args.i_have_a_backup:
        raise SystemExit('--rollback and --i-have-a-backup together: choose one')
    mode = 'rollback' if args.rollback else ('commit' if args.i_have_a_backup else 'plan')

    db = Db(args.container, args.db_user, args.db)
    out(f'== Parisa CRM: remove the mock data, database «{args.db}» (container {args.container}), mode: {mode}')
    tables, cols, fks = catalog(db)
    if 'migrations' not in tables or 'user' not in tables:
        raise SystemExit('this is not a CRM database (no migrations / user table): nothing done')
    admin = db.rows(f'SELECT id, role, deleted_at IS NULL FROM "user" WHERE id = {ADMIN_ID}')
    if not admin or admin[0][1] != 'admin' or admin[0][2] != 't':
        raise SystemExit(f'user {ADMIN_ID} is not a live admin here: refusing')
    missing = [f'{t}.{c}' for t, cs in NEEDED_COLUMNS.items() for c in cs if c not in cols.get(t, set())]
    if missing:
        raise SystemExit('the schema differs from what this script knows: ' + ', '.join(missing))
    now, migr = db.rows(f"SELECT to_char(now() AT TIME ZONE {q(TZ_NAME)}, 'YYYY-MM-DD HH24:MI:SS'), "
                        "(SELECT count(*) || ', last ' || (SELECT name FROM migrations ORDER BY id DESC LIMIT 1) FROM migrations)")[0]
    out(f'now (Asia/Tashkent): {now}; migrations applied: {migr}')

    marks = read_marks(db)
    absent = [t for t in REQUIRED_MARKS if t not in marks]
    if absent:
        raise SystemExit('no recorded mock range on the sequences of ' + ', '.join(absent) +
                         ' («parisa-mock <first>-<last>»): this database has no mock data of wipe_and_seed.py, nothing done')
    if marks['user'][0] <= ADMIN_ID:
        raise SystemExit('the mock range of user includes the admin: refusing')
    problems = []
    # cross-check with the log of the seed run
    log = args.seed_log or (os.path.join(SEED_DIR, f'run-{args.db}.log') if os.path.exists(os.path.join(SEED_DIR, f'run-{args.db}.log')) else None)
    if log:
        logged = seed_log_ranges(log)
        if logged is None:
            problems.append(f'the seed log {log} has no «mock ids:» line')
        else:
            out(f'seed log: {log}')
            bounds = []
            for t, (first, last) in sorted(logged.items()):
                if t not in marks:
                    problems.append(f'the seed log has mock ids of {t} ({first}-{last}), the database no mark')
                    continue
                lo, hi, _ = marks[t]
                if not (lo <= first <= last <= hi):
                    problems.append(f'{t}: the seed log says {first}-{last}, the mark {lo}-{hi}')
                bounds.append(f"SELECT {q(t)}, count(*) FROM public.{qi(t)} WHERE id BETWEEN {lo} AND {hi} AND NOT id BETWEEN {first} AND {last}")
            for t in marks:
                if t not in logged:
                    problems.append(f'{t} has a mark, the seed log no mock ids of it')
            if bounds:
                for t, n in db.rows(' UNION ALL '.join(bounds)):
                    if int(n):
                        problems.append(f'{t}: {n} rows in the reserved mock range but outside what the seed wrote')
    else:
        out(f'seed log: none ({SEED_DIR}/run-{args.db}.log not found, no --seed-log): the ranges are cross-checked on the rows only')
    out('')
    out('mock ranges (sequence marks «parisa-mock <first>-<last>»):')
    for t, (lo, hi, seq) in sorted(marks.items()):
        note = 'kept (seed object used by the real data)' if t in KEEP_SEEDED else ('deleted, but groups with members stay' if t == 'group' else 'deleted')
        out(f'  {t:<20} {lo:>6}-{hi:<6} {note}')

    sql = build(args, tables, cols, fks, marks)
    if args.sql_out:
        with open(args.sql_out, 'w', encoding='utf-8') as f:
            f.write(sql)
        os.chmod(args.sql_out, 0o600)

    seq_before = seq_state(db)
    fp_before = fingerprint(db, tables) if mode != 'plan' else None
    links_before = admin_links(db, tables, cols)
    if problems:
        out('')
        out('REFUSED: the seed log and the database disagree:')
        for p in problems:
            out('  ' + p)
        sys.exit(1)

    code, rows, err = db.script(sql)
    by = {}
    for r in rows:
        by.setdefault(r[0], []).append(r[1:])

    out('')
    out(f'{"table":<24} {"rows":>7} {"mock":>7} {"hanging":>8} {"stay":>7}  action')
    total = 0
    for t, n, rng, hang in by.get('COUNT', []):
        n, rng, hang = int(n), int(rng), int(hang)
        go = rng + hang
        total += go
        if t in KEEP_SEEDED:
            act = 'keep (seed objects in use)'
        elif t in KEPT_WHOLE:
            act = 'keep: ' + KEPT_WHOLE[t]
        elif t in PRED_TABLES:
            act = 'delete rows of mock rows'
        elif 'id' in cols.get(t, set()):
            act = 'delete mock rows' if go else 'nothing mock'
        else:
            act = 'keep (not known to this script)'
        out(f'{t:<24} {n:>7} {rng:>7} {hang:>8} {n - go:>7}  {act}')
    out(f'{"":<24} {"":>7} {"":>7} {"":>8} {"":>7}  {total} rows to delete')
    if by.get('WHY'):
        out('rows outside the mock ranges that hang on mock rows (created later):')
        for t, why, n in by['WHY']:
            out(f'  {t:<22} {n:>6}  {why}')
    unknown = [t for t in tables if t not in KEEP_SEEDED and t not in KEPT_WHOLE and t not in PRED_TABLES
               and t not in marks and t not in {c for c, _, _ in OWNED} and t not in
               {'ai_job', 'phone_original', 'file', 'task', 'event', 'conversation_turn'}]
    if unknown:
        out('tables this script has no rule for (kept; a reference of theirs to a deleted row refuses the run): ' + ', '.join(unknown))
    out('')
    out('kept seed objects (made by wipe_and_seed.py inside its ranges, used by the real data and the system):')
    for t, i, name in by.get('KEEP', []):
        out(f'  {t:<11} {i:>5}  {name}')
    for i, name, members in by.get('KEEPGROUP', []):
        out(f'  group       {i:>5}  {name}: kept, {members} members not mock')
    out('  every custom field above stays, also those without values after the removal; the values of the')
    out('  real companies and contacts stay; audit_log stays whole (append-only journal, see README).')
    staff = by.get('STAFF', [])
    out('')
    out(f'mock staff deleted: {len(staff)} (Telegram / WhatsApp / FTP services keep sessions by user id: '
        'log them out first if they have any)')
    for uid, role, email, msg, bot, tok, upl in staff:
        flags = [x for x in (f'messenger links {msg}' if int(msg) else '', 'CRM bot' if int(bot) else '',
                             f'recorder tokens {tok}' if int(tok) else '', f'call uploads {upl}' if int(upl) else '') if x]
        out(f'  user {uid:>6}  {role:<8} {email:<32} {", ".join(flags) or "no outside links"}')
    if staff:
        out('  their user ids: ' + ', '.join(r[0] for r in staff))
    for n, lo, hi in by.get('CONTACTS', []):
        out(f'mock contacts deleted: {n} (ids {lo}-{hi})')
    for comp, cont, st, deals in by.get('REAL', []):
        out(f'stays: {comp} companies, {cont} contacts, {st} staff besides the admin, {deals} deals')
    for t, col, n in by.get('CLEAR', []):
        if int(n):
            out(f'cleared link: {t}.{col} of {n} kept rows ({CLEARED[(t, col)]})')
    refuse = by.get('REFUSE', [])
    if refuse:
        out('')
        out('REFUSED: the run cannot explain these rows (nothing is changed):')
        for (what,) in refuse:
            out('  ' + what)

    notices = [line.replace('NOTICE:  ', '') for line in err.split('\n') if line.strip()]
    if by.get('DELETED'):
        out('')
        out('deleted: ' + (', '.join(f'{t} {n}' for t, n in by['DELETED'] if int(n)) or 'nothing') +
            f' (total {sum(int(n) for _, n in by["DELETED"])})')
    if notices:
        out('')
        for line in notices:
            out(('psql: ' if not line.startswith('check:') else '') + line)

    if mode == 'plan':
        if code != 0:
            out(f'\nthe plan failed (psql exit {code})')
            sys.exit(1)
        out('')
        if refuse:
            sys.exit(1)
        out('The plan only (read only). A dry run that changes nothing: --rollback. The change: --i-have-a-backup.')
        sys.exit(2)

    seq_after = seq_state(db)
    changed = compare(seq_before, seq_after)
    if code != 0 or mode == 'rollback':
        fp_after = fingerprint(db, tables)
        rows_changed = compare(fp_before, fp_after)
        out('')
        if code != 0:
            out(f'FAILED (psql exit {code}): the transaction was rolled back.')
        else:
            out('dry run passed: the deletion and all checks worked, then everything was rolled back.')
        out(f'sequences: all {len(seq_after)} exactly as before (last_value, is_called, comment).' if not changed else
            f'WARNING: {len(changed)} sequences differ from before (another session wrote meanwhile?):\n' + '\n'.join(changed))
        out(f'tables: all {len(fp_after)} exactly as before (row count and md5 of every row).' if not rows_changed else
            'WARNING: tables differ from before (another session wrote meanwhile?):\n' + '\n'.join(rows_changed))
        sys.exit(1 if code != 0 or changed or rows_changed else 0)

    # ---- committed: check again in a new session, read only
    out('')
    out('COMMITTED. Checks in a new read-only session:')
    db.rows(dangling_sql(fks, 'after the commit'))
    out(f'  all {len(fks)} foreign keys resolve (no dangling reference)')
    fpb = {t: (int(n), h) for t, n, h in by.get('FPB', [])}
    fp_now = fingerprint(db, tables)
    diff = [t for t in fp_now if fp_now[t] != fpb.get(t)]
    out('  every table equals its kept rows of before the deletion (md5 of all rows and columns)' if not diff else
        '  tables written after the commit by someone else (compare by hand): ' + ', '.join(diff))
    a = db.rows(after_sql(args))[0]
    out(f'  real data: {a[1]} companies ({a[12]} of them made by the staff), {a[2]} contacts, {a[3]} staff besides the admin; '
        f'field values: companies {a[4]}, contacts/staff {a[5]}; custom fields {a[11]}')
    out(f'  groups: {a[10] or "-"}')
    out(f'  left in deals {a[6]}, tasks {a[7]}, history {a[8]}, letters {a[9]}')
    links_after = admin_links(db, tables, cols)
    out('  the admin\'s own links: ' + ', '.join(f'{t} {n}' for t, n in links_after.items()) +
        (' (as before)' if links_after == links_before else f' — WERE {links_before}'))
    bad = int(a[1]) != args.expect_companies or int(a[2]) != args.expect_contacts or int(a[3]) != args.expect_staff \
        or links_after != links_before
    out(f'  sequences: all {len(seq_after)} as before (none is touched by this script)' if not changed else
        '  sequences moved (by the API after the commit):\n' + '\n'.join(changed))
    out('')
    out('done. Restart the API now (in-memory caches of the deleted rows): docker restart <api container>.')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
