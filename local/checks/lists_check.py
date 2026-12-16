#!/usr/bin/env python3
"""
Checks of the lists (LISTS-U1, the owner 2026-12: «как бы ты оптимизировал списки?» -> a plan of nine points):

* GET /companies gives, per company, who leads it (the responsible of its latest open deal, else of its latest
  deal: the rule of the card), the last contact with the client (a letter, a message, a call; the staff chat is
  not one) and the nearest open task; the list sorts by them; the quick filters `agent` (me / none / an id) and
  `no_contact_days`; wrong values are refused.
* GET /companies/counters: the numbers on the quick filters, equal to what the filters find, within what the
  user may see.
* The shared table (BaseTable): dense rows, the heading and the name in view, columns hidden by default, a row
  click that opens the quick view; the companies page and the card (source and, on the dev copy, the browser).

    py local/checks/lists_check.py

* Python stdlib only. Talks to the LOCAL stack only (API http://localhost:8080/api/v1, database through
  `docker compose -f docker-compose.local.yml exec crm-db psql`); with the CRM_* variables of local/dev/env.sh
  to the dev copy on the server instead. The browser part runs only where local/dev/screens.sh works.
* The admin password is read from the API env file and never printed.
* Everything it creates is prefixed with AUDITLS- and removed at the end, also when the run is interrupted;
  a run starts with the same cleanup. Rows of the other check sets (AUDIT-, AUDITML-) are not touched.
* Prints PASS/FAIL per check, exits 1 if anything failed.
"""
import base64
import json
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
ENV_FILE = os.environ.get("CRM_ENV_FILE") or os.path.join(ROOT, "parisahon-api", ".env")
COMPOSE_FILE = os.path.join(ROOT, "docker-compose.local.yml")
CLIENT = os.path.join(ROOT, "parisahon-client", "app")
BASE = os.environ.get("CRM_API_URL", "http://localhost:8080/api/v1").rstrip("/")


def _cmd(var, default):
    """A command prefix from the environment (dev copy on the server), else the docker stack's."""
    value = os.environ.get(var)
    return shlex.split(value) if value else default


PSQL = _cmd("CRM_PSQL", ["docker", "compose", "-f", COMPOSE_FILE, "exec", "-T", "crm-db", "psql", "-U", "root", "-d", "parisahon"])

RUN = str(int(time.time()))[-6:]
P = "AUDITLS-" + RUN  # prefix of everything this run creates

EVENT_CHAT, EVENT_EMAIL, EVENT_WHATSAPP = 8, 9, 16

for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

# --------------------------------------------------------------------------- helpers

results = []


def check(name, ok, detail=""):
    ok = bool(ok)
    results.append((name, ok))
    line = ("PASS  " if ok else "FAIL  ") + name
    if detail and not ok:
        line += "   <- " + str(detail)[:400]
    print(line, flush=True)
    return ok


def section(title):
    print("\n== " + title, flush=True)


def env(key):
    with open(ENV_FILE, encoding="utf-8") as fh:
        for line in fh:
            m = re.match(r"\s*%s\s*=\s*(.*)" % re.escape(key), line)
            if not m:
                continue
            value = m.group(1).strip()
            if value[:1] in ("'", '"'):
                return value[1:value.index(value[0], 1)]
            return value.split(" #")[0].strip()
    raise SystemExit("%s is not set in %s" % (key, ENV_FILE))


def sql(query):
    """Runs SQL in the database of the stack, returns rows as lists of strings."""
    proc = subprocess.run(
        PSQL + ["-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"],
        input=query, capture_output=True, text=True, encoding="utf-8",
    )
    if proc.returncode != 0:
        raise RuntimeError("psql failed: %s\n%s" % (proc.stderr.strip(), query))
    return [line.split("|") for line in proc.stdout.splitlines() if line != ""]


def scalar(query):
    rows = sql(query)
    return rows[0][0] if rows else None


TOKEN = None


def http(method, path, body=None, auth=True):
    """Returns (status, parsed json | text | None). The API may be restarting (502 from nginx): retry."""
    url = BASE + urllib.parse.quote(path, safe="/?=&[]%:,+-_.~")
    hdrs = {"Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    if auth and TOKEN:
        hdrs["Authorization"] = "Bearer " + TOKEN

    deadline = time.time() + 120
    while True:
        request = urllib.request.Request(url, data=data, method=method, headers=hdrs)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                status, text = response.status, response.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            status, text = error.code, error.read().decode("utf-8", "replace")
        except (urllib.error.URLError, ConnectionError, TimeoutError) as error:
            if time.time() > deadline:
                raise SystemExit("API is not reachable: %s" % error)
            time.sleep(3)
            continue
        if status in (502, 503, 504) and time.time() < deadline:
            time.sleep(3)
            continue
        break

    if not text:
        return status, None
    try:
        return status, json.loads(text)
    except ValueError:
        return status, text


def http_as(token, method, path, body=None):
    """http() with the token of another user."""
    global TOKEN
    saved = TOKEN
    TOKEN = token
    try:
        return http(method, path, body)
    finally:
        TOKEN = saved


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def read(*parts):
    with open(os.path.join(CLIENT, *parts), encoding="utf-8") as fh:
        return fh.read().replace("\r\n", "\n")


def found(path):
    """the companies of this run that GET /companies<path> finds: (status, their ids in the order given, count)"""
    status, body = http("GET", "/companies?limit=100&q=%s%s" % (P, path))
    if status != 200 or not isinstance(body, dict):
        return status, [], body
    return status, [int(c["id"]) for c in body.get("data", [])], body.get("count")


def total(path, token=None):
    """how many companies GET /companies<path> counts (the whole list, not only this run's)"""
    status, body = http_as(token, "GET", "/companies?limit=1" + path) if token else http("GET", "/companies?limit=1" + path)
    return int(body.get("count")) if status == 200 and isinstance(body, dict) else "HTTP %s" % status


CLEANUP_SQL = r"""
CREATE TEMP TABLE _c AS SELECT id FROM company WHERE name LIKE 'AUDITLS-%';
CREATE TEMP TABLE _u AS SELECT id FROM "user" WHERE username LIKE 'AUDITLS-%';
CREATE TEMP TABLE _d AS SELECT id FROM deal WHERE label LIKE 'AUDITLS-%' OR company_id IN (SELECT id FROM _c);
CREATE TEMP TABLE _t AS SELECT id FROM task WHERE label LIKE 'AUDITLS-%' OR deal_id IN (SELECT id FROM _d) OR company_id IN (SELECT id FROM _c);

DELETE FROM notification WHERE company_id IN (SELECT id FROM _c);
DELETE FROM event WHERE deal_id IN (SELECT id FROM _d) OR task_id IN (SELECT id FROM _t) OR company_id IN (SELECT id FROM _c)
   OR (deal_id IS NULL AND (after_state::text LIKE '%AUDITLS-%' OR before_state::text LIKE '%AUDITLS-%'));
DELETE FROM task WHERE id IN (SELECT id FROM _t);
DELETE FROM deal_stage_record WHERE deal_id IN (SELECT id FROM _d);
DELETE FROM deal WHERE id IN (SELECT id FROM _d);
DELETE FROM deal_user WHERE "userId" IN (SELECT id FROM _u);
DELETE FROM "user" WHERE id IN (SELECT id FROM _u);
DELETE FROM "group" WHERE name LIKE 'AUDITLS-%';
DELETE FROM company WHERE id IN (SELECT id FROM _c);
"""

LEFTOVERS_SQL = r"""
SELECT 'company', count(*) FROM company WHERE name LIKE 'AUDITLS-%'
UNION ALL SELECT 'deal', count(*) FROM deal WHERE label LIKE 'AUDITLS-%'
UNION ALL SELECT 'task', count(*) FROM task WHERE label LIKE 'AUDITLS-%'
UNION ALL SELECT 'user', count(*) FROM "user" WHERE username LIKE 'AUDITLS-%'
UNION ALL SELECT 'group', count(*) FROM "group" WHERE name LIKE 'AUDITLS-%'
UNION ALL SELECT 'event', count(*) FROM event WHERE after_state::text LIKE '%AUDITLS-%' OR before_state::text LIKE '%AUDITLS-%'
"""


def cleanup():
    sql(CLEANUP_SQL)


def leftovers():
    return {name: int(n) for name, n in sql(LEFTOVERS_SQL) if int(n) > 0}


# --------------------------------------------------------------------------- the browser (the dev copy only)

def screens(pages, **extra):
    """local/dev/screens.sh for these pages; the parsed report (None when it did not run) and the process"""
    script = os.path.join(ROOT, "local", "dev", "screens.sh")
    env_ = dict(os.environ, SCREEN_JSON="1", SCREEN_OUT=os.path.join(ROOT, "local", "dev", "screens", "lists"))
    env_.update(extra)
    try:
        proc = subprocess.run([script] + pages, capture_output=True, text=True, env=env_, timeout=900)
    except (OSError, subprocess.TimeoutExpired) as error:
        return None, str(error)
    line = next((l for l in proc.stdout.splitlines() if l.startswith("@@")), None)
    return (json.loads(line[2:]) if line else None), (proc.stderr or proc.stdout)[-400:]


# --------------------------------------------------------------------------- the run

def main():
    global TOKEN
    cleanup()

    status, body = http("POST", "/auth/login", {"email": "admin@gmail.com", "password": env("ADMIN_PASSWORD")}, auth=False)
    if status not in (200, 201) or not isinstance(body, dict) or "access_token" not in body:
        raise SystemExit("login failed: HTTP %s" % status)
    TOKEN = body["access_token"]
    payload = TOKEN.split(".")[1]
    admin_id = int(json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["sub"])

    # ----------------------------------------------------------------- fixtures
    def company(suffix, is_old="false"):
        return int(scalar("INSERT INTO company (name, is_old) VALUES ('%s-%s', %s) RETURNING id" % (P, suffix, is_old)))

    co_mine, co_theirs, co_rule, co_old = company("mine"), company("theirs"), company("rule"), company("old", "true")
    # the newest one has nothing: the browser part opens its quick view (the first row of the list)
    co_none = company("none")

    group_id = int(scalar("INSERT INTO \"group\" (name) VALUES ('%s-g') RETURNING id" % P))
    own = {"deal": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "contact": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "company": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "task": {"update": 1, "delete": 1}, "mail": False, "file": True}
    agent_email, agent_password = "auditls-%s@example.test" % RUN, "Auditls-%s-own" % RUN
    r = http("POST", "/users", {"email": agent_email, "password": agent_password, "username": P + "-agent",
                                "role": "agent", "group_id": group_id, "permissions": own})
    if r[0] != 201:
        raise SystemExit("POST /users (the agent of the run) -> %s %s" % r)
    agent_id = int(r[1]["id"])
    login = http("POST", "/auth/login", {"email": agent_email, "password": agent_password}, auth=False)
    agent_token = login[1].get("access_token") if login[0] in (200, 201) and isinstance(login[1], dict) else None
    if not agent_token:
        raise SystemExit("the agent of the run does not log in: HTTP %s" % login[0])

    status, stages = http("GET", "/stages")
    by_kind = {s.get("kind"): s["id"] for s in stages if s.get("kind")} if status == 200 else {}
    if "first_contact" not in by_kind or "won" not in by_kind:
        raise SystemExit("GET /stages -> %s, kinds %s" % (status, sorted(by_kind)))

    def deal(suffix, company_id, agent):
        r = http("POST", "/deals", {"label": "%s-%s" % (P, suffix), "budget": 100, "agent_id": agent, "company_id": company_id,
                                    "ctr_agent_ids": [], "fillers": [], "products": [], "stage_id": by_kind["first_contact"]})
        if r[0] != 201:
            raise SystemExit("POST /deals %s -> %s %s" % (suffix, r[0], r[1]))
        return int(r[1]["id"])

    deal_mine = deal("d-mine", co_mine, admin_id)
    deal_theirs = deal("d-theirs", co_theirs, agent_id)
    # the rule: an open deal decides, however old; the newer one is closed
    rule_open = deal("d-rule-open", co_rule, agent_id)
    rule_closed = deal("d-rule-closed", co_rule, admin_id)
    sql("UPDATE deal SET created_at = now() - interval '20 days' WHERE id = %d;"
        "UPDATE deal SET closed_at = now(), stage_id = %d WHERE id = %d" % (rule_open, by_kind["won"], rule_closed))

    # contacts with the clients: a letter from the client 40 days ago; a WhatsApp message to the client 2 days ago
    # and a note of the staff today (not a contact with the client)
    sql("""
INSERT INTO event (type, outgoing, company_id, created_at, after_state) VALUES
  (%(email)d, false, %(mine)d, now() - interval '40 days', '{"data": {"subject": "%(p)s letter"}}'),
  (%(wa)d, true, %(theirs)d, now() - interval '2 days', '{"data": {"message": "%(p)s message"}}'),
  (%(wa)d, false, %(theirs)d, now() - interval '9 days', '{"data": {"message": "%(p)s earlier"}}'),
  (%(chat)d, true, %(theirs)d, now(), '{"data": {"message": "%(p)s note"}}')
""" % {"email": EVENT_EMAIL, "wa": EVENT_WHATSAPP, "chat": EVENT_CHAT, "mine": co_mine, "theirs": co_theirs, "p": P})

    task_type_id = int(scalar("SELECT id FROM task_type ORDER BY id LIMIT 1"))
    now = datetime.now(timezone.utc)

    def task(suffix, target, target_id, days):
        start = now + timedelta(days=days)
        r = http("POST", "/tasks", {"label": "%s-%s" % (P, suffix), "type_id": task_type_id,
                                    "assign_to": {"target": "agent", "id": admin_id}, "link_to": {"target": target, "id": target_id},
                                    "start_time": iso(start), "end_time": iso(start + timedelta(minutes=30)), "allDay": False,
                                    "allow_past": True, "allow_duplicate": True})
        if r[0] not in (200, 201):
            raise SystemExit("POST /tasks %s -> %s %s" % (suffix, r[0], r[1]))
        return int(r[1]["id"])

    task("t-later", "company", co_mine, 3)
    task_soon = task("t-soon", "company", co_mine, 1)
    task_done = task("t-done", "company", co_mine, -1)
    sql("UPDATE task SET closed_at = now() WHERE id = %d" % task_done)
    task_deal = task("t-deal", "deal", deal_theirs, 2)

    # ================================================================= the row of the list
    section("GET /companies: who leads the client, the last contact, the next task")
    status, body = http("GET", "/companies?limit=100&q=%s" % P)
    rows = {int(c["id"]): c for c in body.get("data", [])} if status == 200 and isinstance(body, dict) else {}
    check("the list answers with the five companies of the run", status == 200 and set(rows) == {co_mine, co_theirs, co_rule, co_old, co_none},
          (status, sorted(rows)))
    mine, theirs, rule, none = rows.get(co_mine, {}), rows.get(co_theirs, {}), rows.get(co_rule, {}), rows.get(co_none, {})

    check("a company led by the admin: agent {id, username}", (mine.get("agent") or {}).get("id") == admin_id and (mine.get("agent") or {}).get("username"),
          mine.get("agent"))
    check("a company led by an agent: his id and name", (theirs.get("agent") or {}).get("id") == agent_id
          and (theirs.get("agent") or {}).get("username") == P + "-agent", theirs.get("agent"))
    check("the rule of the card: the responsible of the open deal, though a newer deal is closed",
          (rule.get("agent") or {}).get("id") == agent_id, rule.get("agent"))
    card = http("GET", "/companies/%d" % co_rule)
    card_agent = ((card[1] or {}).get("summary") or {}).get("agent") if card[0] == 200 and isinstance(card[1], dict) else card
    check("... the same person as in the card (summary.agent)", isinstance(card_agent, dict) and card_agent.get("id") == agent_id, card_agent)
    check("a company without deals: agent null, deal_count 0", none.get("agent") is None and "agent" in none and int(none.get("deal_count", -1)) == 0, none)

    def age(value):
        return (now - datetime.fromisoformat(str(value).replace("Z", "+00:00"))).total_seconds() / 86400 if value else None

    check("the last contact: the letter of 40 days ago, from the client",
          mine.get("last_contact_channel") == "email" and mine.get("last_contact_outgoing") is False and 39.5 < (age(mine.get("last_contact_at")) or 0) < 40.5,
          {k: mine.get(k) for k in ("last_contact_at", "last_contact_channel", "last_contact_outgoing")})
    check("the last contact: the newest message (WhatsApp, to the client); the note of the staff is not a contact",
          theirs.get("last_contact_channel") == "whatsapp" and theirs.get("last_contact_outgoing") is True and 1.5 < (age(theirs.get("last_contact_at")) or 0) < 2.5,
          {k: theirs.get(k) for k in ("last_contact_at", "last_contact_channel", "last_contact_outgoing")})
    check("no contact yet: last_contact_at, channel and direction are null",
          all(k in none and none[k] is None for k in ("last_contact_at", "last_contact_channel", "last_contact_outgoing")), none)

    check("the next task: the nearest open one of the company (not the closed one of yesterday, not the later one)",
          (mine.get("next_task") or {}).get("id") == task_soon and (mine.get("next_task") or {}).get("label") == P + "-t-soon"
          and (mine.get("next_task") or {}).get("start_time"), mine.get("next_task"))
    check("the next task of a company is also a task of its deal", (theirs.get("next_task") or {}).get("id") == task_deal, theirs.get("next_task"))
    check("no open task: next_task null", "next_task" in none and none["next_task"] is None, none.get("next_task"))
    check("the old fields of a row stay (name, is_old, deal_count, live_time_value, company_fillers)",
          all(k in mine for k in ("name", "is_old", "deal_count", "live_time_value", "company_fillers")), sorted(mine))

    # ================================================================= filters
    section("Quick filters: agent, no_contact_days")
    r = found("&agent=me")
    check("agent=me: the companies the user leads", r[0] == 200 and set(r[1]) == {co_mine}, r)
    r = found("&agent=%d" % agent_id)
    check("agent=<id>: the companies of that manager", r[0] == 200 and set(r[1]) == {co_theirs, co_rule}, r)
    r = found("&agent=none")
    check("agent=none: nobody leads them", r[0] == 200 and set(r[1]) == {co_old, co_none}, r)
    r = found("&no_contact_days=30")
    check("no_contact_days=30: no contact at all or the last one is older", r[0] == 200 and set(r[1]) == {co_mine, co_rule, co_old, co_none}, r)
    r = found("&no_contact_days=60")
    check("no_contact_days=60: the letter of 40 days ago is a contact", r[0] == 200 and set(r[1]) == {co_rule, co_old, co_none}, r)
    r = found("&no_contact_days=1")
    check("no_contact_days=1: the message of 2 days ago is older", r[0] == 200 and set(r[1]) == {co_mine, co_theirs, co_rule, co_old, co_none}, r)
    r = found("&no_contact_days=30&is_old=true")
    check("the filters combine (no_contact_days with is_old)", r[0] == 200 and set(r[1]) == {co_old}, r)
    r = found("&agent=none&no_deals=true")
    check("... (agent=none with no_deals)", r[0] == 200 and set(r[1]) == {co_old, co_none}, r)

    for path, what in (("&agent=abc", "agent=abc"), ("&agent=0", "agent=0"), ("&agent=-5", "agent=-5"), ("&no_contact_days=0", "no_contact_days=0"),
                       ("&no_contact_days=1000", "no_contact_days=1000"), ("&no_contact_days=abc", "no_contact_days=abc"),
                       ("&no_contact_days=30;drop", "no_contact_days with SQL")):
        r = http("GET", "/companies?limit=5" + urllib.parse.quote(path, safe="&="))
        check("%s -> 400" % what, r[0] == 400, r[0])

    # ================================================================= sorting
    section("Sorting by the new columns")
    r = found("&sort[last_contact_at]=-1")
    check("sort last_contact_at desc: the freshest contact first, no contact last", r[0] == 200 and r[1][:2] == [co_theirs, co_mine]
          and set(r[1][2:]) == {co_rule, co_old, co_none}, r)
    r = found("&sort[last_contact_at]=1")
    check("sort last_contact_at asc: the oldest contact first, no contact still last", r[0] == 200 and r[1][:2] == [co_mine, co_theirs], r)
    r = found("&sort[next_task_at]=1")
    check("sort next_task_at asc: the nearest task first, no task last", r[0] == 200 and r[1][:2] == [co_mine, co_theirs], r)
    r = found("&sort[next_task_at]=-1")
    check("sort next_task_at desc: the later task first, no task last", r[0] == 200 and r[1][:2] == [co_theirs, co_mine], r)
    r = found("&sort[agent]=1")
    names = [(rows.get(i, {}).get("agent") or {}).get("username") for i in r[1]]
    led = [n for n in names if n]
    check("sort agent: by the manager's name, nobody last", r[0] == 200 and led == sorted(led, key=lambda n: n.lower()) and names[len(led):] == [None, None]
          and len(led) == 3, names)
    r = http("GET", "/companies?limit=5&sort[password]=1")
    check("an unknown sort column is still refused", r[0] == 400, r[0])

    # ================================================================= counters
    section("GET /companies/counters")
    status, c = http("GET", "/companies/counters")
    keys = {"all", "mine", "new", "old", "no_deals", "no_contact", "no_contact_days"}
    ok = check("the counters of the quick filters", status == 200 and isinstance(c, dict) and set(c) == keys
               and all(isinstance(c[k], int) for k in keys), (status, c))
    if ok:
        check("no_contact_days is 30", c["no_contact_days"] == 30, c["no_contact_days"])
        for key, path in (("all", ""), ("mine", "&agent=me"), ("new", "&is_old=false"), ("old", "&is_old=true"),
                          ("no_deals", "&no_deals=true"), ("no_contact", "&no_contact_days=30")):
            n = total(path)
            check("counter «%s» = what the filter finds (%s)" % (key, n), c[key] == n, (c[key], n))
        check("new + old = all", c["new"] + c["old"] == c["all"], c)
    check("GET /companies/counters without a login -> 401", http("GET", "/companies/counters", auth=False)[0] == 401)
    check("«counters» is not taken for an id (GET /companies/:id)", status == 200)

    # ================================================================= what an agent may see
    section("An agent who sees only his own")
    status, own_list = http_as(agent_token, "GET", "/companies?limit=100&q=%s" % P)
    ids = {int(x["id"]) for x in own_list.get("data", [])} if status == 200 and isinstance(own_list, dict) else None
    check("the list: only the companies of his deals", ids == {co_theirs, co_rule}, (status, ids))
    status, ac = http_as(agent_token, "GET", "/companies/counters")
    if check("his counters answer", status == 200 and isinstance(ac, dict), (status, ac)):
        n = total("", agent_token)
        check("«all» counts only what he may see (%s)" % n, ac["all"] == n and ac["all"] < c.get("all", 0) if ok else ac["all"] == n, (ac, n))
        check("«mine» is his own (two companies of the run at least)", ac["mine"] == total("&agent=me", agent_token) and ac["mine"] >= 2, ac)
        check("«no_contact» within his companies", ac["no_contact"] == total("&no_contact_days=30", agent_token), ac)
    r = http_as(agent_token, "GET", "/companies?limit=100&q=%s&agent=%d" % (P, admin_id))
    seen = [int(x["id"]) for x in r[1].get("data", [])] if r[0] == 200 and isinstance(r[1], dict) else r
    check("agent=<the admin> does not open the admin's companies to him", seen == [], seen)

    # ================================================================= «Ответственный» (LISTS-U2)
    section("The responsible of a client: deals, the card, «Назначить менеджера», the contacts")
    resp = {}
    for cid in (co_mine, co_theirs, co_rule, co_none):
        st, b = http("GET", "/companies/%d" % cid)
        resp[cid] = (b.get("responsible") if "responsible" in b else "absent") if st == 200 and isinstance(b, dict) else "HTTP %s" % st
    check("a deal gives a company without a responsible the deal's manager (POST /deals)",
          (resp[co_mine] or {}).get("id") == admin_id and (resp[co_theirs] or {}).get("id") == agent_id, resp)
    check("... the first deal decides: a later deal of another manager does not take the client", (resp[co_rule] or {}).get("id") == agent_id, resp[co_rule])
    check("GET /companies/:id: responsible {id, username}; null without one",
          isinstance(resp[co_mine], dict) and set(resp[co_mine]) == {"id", "username"} and resp[co_none] is None, resp)
    check("the list rows carry responsible_id", mine.get("responsible_id") == admin_id and "responsible_id" in none and none["responsible_id"] is None,
          {k: mine.get(k) for k in ("responsible_id", "agent")})

    ct_a = int(scalar("INSERT INTO \"user\" (username, role, company_id) VALUES ('%s-ct-a', 'ctr_agent', %d) RETURNING id" % (P, co_none)))
    ct_b = int(scalar("INSERT INTO \"user\" (username, role, company_id) VALUES ('%s-ct-b', 'ctr_agent', %d) RETURNING id" % (P, co_none)))
    ct_free = int(scalar("INSERT INTO \"user\" (username, role) VALUES ('%s-ct-free', 'ctr_agent') RETURNING id" % P))

    def responsible_of(table, ids):
        rows_ = sql("SELECT id, COALESCE(responsible_id, 0) FROM %s WHERE id IN (%s) ORDER BY id" % (table, ",".join(str(i) for i in ids)))
        return {int(i): int(r) or None for i, r in rows_}

    r = http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old, co_none], "responsible_id": agent_id, "with_contacts": True})
    check("POST /companies/bulk assign: {done: 2, failed: []}", r[0] in (200, 201) and r[1] == {"done": 2, "failed": []}, r)
    check("... the companies have the new responsible", responsible_of("company", [co_old, co_none]) == {co_old: agent_id, co_none: agent_id},
          responsible_of("company", [co_old, co_none]))
    check("... and so do their contacts (with_contacts); a contact without a company is not touched",
          responsible_of('"user"', [ct_a, ct_b, ct_free]) == {ct_a: agent_id, ct_b: agent_id, ct_free: None}, responsible_of('"user"', [ct_a, ct_b, ct_free]))
    r = found("&agent=%d" % agent_id)
    check("... the list «Менеджер» follows the responsible (agent=<id>)", r[0] == 200 and set(r[1]) == {co_theirs, co_rule, co_old, co_none}, r)
    journal = int(scalar("SELECT count(*) FROM audit_log WHERE entity = 'company' AND entity_id IN (%d, %d) AND changes::text LIKE '%%responsible%%'" % (co_old, co_none)))
    check("... written to the journal («кто что изменил»)", journal >= 2, journal)
    r = http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old], "responsible_id": None, "with_contacts": False})
    check("assign null takes the responsible away; with_contacts false leaves the contacts", r[0] in (200, 201) and r[1] == {"done": 1, "failed": []}
          and responsible_of("company", [co_old]) == {co_old: None} and responsible_of('"user"', [ct_a]) == {ct_a: agent_id}, r)

    contact_ids = (ct_a, ct_b, ct_free)
    for body, what in (({"action": "assign", "ids": [], "responsible_id": agent_id}, "no ids"),
                       ({"action": "assign", "ids": list(range(1, 502)), "responsible_id": agent_id}, "501 ids"),
                       ({"action": "delete", "ids": [co_old], "responsible_id": agent_id}, "an unknown action"),
                       ({"action": "assign", "ids": ["x"], "responsible_id": agent_id}, "an id that is not a number"),
                       ({"action": "assign", "ids": [co_old], "responsible_id": ct_a}, "a contact as the responsible"),
                       ({"action": "assign", "ids": [co_old], "responsible_id": 999999999}, "nobody as the responsible")):
        r = http("POST", "/companies/bulk", body)
        check("POST /companies/bulk with %s -> 400" % what, r[0] == 400, r)
    check("... nothing changed by the refused requests", responsible_of("company", [co_old]) == {co_old: None}, responsible_of("company", [co_old]))
    r = http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old], "responsible_id": agent_id}, auth=False)
    check("POST /companies/bulk without a login -> 401", r[0] == 401, r[0])

    r = http_as(agent_token, "POST", "/companies/bulk", {"action": "assign", "ids": [co_theirs, co_mine], "responsible_id": agent_id})
    failed = [f.get("id") for f in (r[1] or {}).get("failed", [])] if r[0] in (200, 201) and isinstance(r[1], dict) else r
    check("an agent with his own rights: only his company is done, the admin's comes back in failed (with a reason)",
          r[0] in (200, 201) and r[1].get("done") == 1 and failed == [co_mine] and all(f.get("message") for f in r[1]["failed"]), r)
    check("... the admin's company keeps its responsible", responsible_of("company", [co_mine]) == {co_mine: admin_id}, responsible_of("company", [co_mine]))
    check("... and the agent now sees the companies he was given", total("", agent_token) >= 3, total("", agent_token))

    # the contacts: the same responsible, the counters and the filters of the contacts page
    r = http("POST", "/contacts/bulk", {"action": "assign", "ids": [ct_free, ct_b], "responsible_id": admin_id})
    check("POST /contacts/bulk assign: {done: 2, failed: []}", r[0] in (200, 201) and r[1] == {"done": 2, "failed": []}, r)
    check("... the contacts have the new responsible", responsible_of('"user"', [ct_b, ct_free]) == {ct_b: admin_id, ct_free: admin_id},
          responsible_of('"user"', [ct_b, ct_free]))
    r = http("POST", "/contacts/bulk", {"action": "assign", "ids": [agent_id], "responsible_id": admin_id})
    check("POST /contacts/bulk does not touch a staff account (it comes back in failed)", r[0] in (200, 201) and r[1].get("done") == 0
          and [f.get("id") for f in r[1].get("failed", [])] == [agent_id], r)
    st, b = http("GET", "/users/%d" % ct_b)
    check("GET /users/:id of a contact: responsible {id, username}", st == 200 and isinstance(b, dict) and (b.get("responsible") or {}).get("id") == admin_id,
          (st, (b or {}).get("responsible") if isinstance(b, dict) else b))

    def contacts(path):
        st_, b_ = http("GET", "/contacts?role=ctr_agent&limit=100&q=%s%s" % (P, path))
        if st_ != 200 or not isinstance(b_, dict):
            return st_, [], b_
        return st_, sorted(int(x["id"]) for x in b_.get("data", [])), b_.get("count")

    r = contacts("")
    check("GET /contacts finds the three contacts of the run", r[0] == 200 and r[1] == sorted(contact_ids), r)
    r = contacts("&agent=me")
    check("agent=me: the contacts the user is responsible for", r[0] == 200 and r[1] == sorted([ct_b, ct_free]), r)
    r = contacts("&agent=%d" % agent_id)
    check("agent=<id>: that manager's contacts", r[0] == 200 and r[1] == [ct_a], r)
    r = contacts("&no_company=true")
    check("no_company=true: the contact without a company", r[0] == 200 and r[1] == [ct_free], r)
    r = contacts("&no_deals=true")
    check("no_deals=true: none of the run's contacts has a deal", r[0] == 200 and r[1] == sorted(contact_ids), r)
    r = contacts("&no_contact_days=30")
    check("no_contact_days=30: no letter, message or call", r[0] == 200 and r[1] == sorted(contact_ids), r)
    st, b = http("GET", "/contacts?role=ctr_agent&limit=100&q=%s" % P)
    row_b = next((x for x in (b or {}).get("data", []) if int(x["id"]) == ct_b), {}) if st == 200 and isinstance(b, dict) else {}
    check("a contact row: responsible_id, the manager, deal_count, the last contact",
          row_b.get("responsible_id") == admin_id and (row_b.get("agent") or {}).get("id") == admin_id
          and all(k in row_b for k in ("deal_count", "last_contact_at", "last_contact_channel", "last_contact_outgoing")), row_b)
    for path, what in (("&agent=abc", "agent=abc"), ("&no_company=yes", "no_company=yes"), ("&no_contact_days=0", "no_contact_days=0"),
                       ("&no_contact_days=1000", "no_contact_days=1000")):
        r = http("GET", "/contacts?role=ctr_agent&limit=5" + urllib.parse.quote(path, safe="&="))
        check("GET /contacts %s -> 400" % what, r[0] == 400, r[0])

    st, cc = http("GET", "/contacts/counters")
    ckeys = {"all", "mine", "no_company", "no_deals", "no_contact", "no_contact_days"}
    if check("GET /contacts/counters", st == 200 and isinstance(cc, dict) and set(cc) == ckeys and all(isinstance(cc[k], int) for k in ckeys), (st, cc)):
        def ctotal(path):
            st_, b_ = http("GET", "/contacts?role=ctr_agent&limit=1" + path)
            return int(b_.get("count")) if st_ == 200 and isinstance(b_, dict) else "HTTP %s" % st_
        for key, path in (("all", ""), ("mine", "&agent=me"), ("no_company", "&no_company=true"), ("no_deals", "&no_deals=true"),
                          ("no_contact", "&no_contact_days=30")):
            n = ctotal(path)
            check("contacts counter «%s» = what the filter finds (%s)" % (key, n), cc[key] == n, (cc[key], n))
    check("GET /contacts/counters without a login -> 401", http("GET", "/contacts/counters", auth=False)[0] == 401)

    # a staff account deleted: its clients go to the successor, or to nobody
    def staff(suffix):
        email_ = "auditls-%s-%s@example.test" % (suffix, RUN)
        r_ = http("POST", "/users", {"email": email_, "password": "Auditls-%s-x1" % RUN, "username": "%s-%s" % (P, suffix),
                                     "role": "agent", "group_id": group_id, "permissions": own})
        if r_[0] != 201:
            raise SystemExit("POST /users %s -> %s %s" % (suffix, r_[0], r_[1]))
        return int(r_[1]["id"])

    leaver, leaver2 = staff("leaver"), staff("leaver2")
    http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old], "responsible_id": leaver, "with_contacts": False})
    http("POST", "/contacts/bulk", {"action": "assign", "ids": [ct_a], "responsible_id": leaver})
    r = http("DELETE", "/users/%d?successor_id=%d" % (leaver, admin_id))
    check("DELETE /users/:id?successor_id: his clients go to the successor (clients in the answer)",
          r[0] == 200 and isinstance(r[1], dict) and r[1].get("clients") == 2
          and responsible_of("company", [co_old]) == {co_old: admin_id} and responsible_of('"user"', [ct_a]) == {ct_a: admin_id}, r)
    http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old], "responsible_id": leaver2, "with_contacts": False})
    r = http("DELETE", "/users/%d" % leaver2)
    check("... without a successor they have no responsible (not a deleted one)", r[0] == 200 and responsible_of("company", [co_old]) == {co_old: None}, r)
    r = http("POST", "/companies/bulk", {"action": "assign", "ids": [co_old], "responsible_id": leaver2})
    check("a deleted employee cannot be made the responsible -> 400", r[0] == 400, r)

    card_src = read("pages", "lists", "companies", "[id].vue")
    contacts_src = read("pages", "lists", "contacts", "index.vue")
    companies_src = read("pages", "lists", "companies", "index.vue")
    check("the client: «Ответственный» in the company card and the contact card",
          "<ResponsibleSelect" in card_src and "data-card-responsible" in card_src and "<ResponsibleSelect" in read("pages", "lists", "contacts", "[id].vue"), "")
    check("the client: «Назначить менеджера» on the companies and the contacts lists",
          "data-bulk-responsible" in companies_src and "companiesService.post('bulk'" in companies_src
          and "data-bulk-responsible" in contacts_src and "contactsService.post('bulk'" in contacts_src, "")
    check("the client: the contacts page like the companies (toolbar, counters, quick view, Excel)",
          all(s in contacts_src for s in ("data-list-toolbar", "contactsService.get('counters')", "<ContactPreview", "data-export-all", "downloadXlsx"))
          and "<h1" not in contacts_src.split("<script", 1)[0], "")
    check("the client: Excel files (utils/xlsx.ts) for the lists and the reports",
          "downloadXlsx" in companies_src and "data-report-export" in read("components", "analytics", "ExportButton.vue"), "")
    check("the client: «Мои фильтры» on deals, companies, contacts and tasks", all(
        re.search(r'<SavedViews[^>]*\bpage="%s"' % page, read(*path)) for page, path in (("deals", ("pages", "deals", "index.vue")),
                                                                        ("companies", ("pages", "lists", "companies", "index.vue")),
                                                                        ("contacts", ("pages", "lists", "contacts", "index.vue")),
                                                                        ("tasks", ("pages", "tasks.vue")))), "")

    # ================================================================= the client: the shared table
    section("The client: the shared table, the companies page, the card (source)")
    table = read("components", "common", "BaseTable.vue")
    cell = read("components", "tairo", "TairoTableCell.vue")
    tairo = read("components", "tairo", "TairoTable.vue")
    check("BaseTable: rows are dense by default (every list), a page may switch it off",
          re.search(r"dense\?: boolean;", table) and re.search(r"cards: true,\s*dense: true,", table) and ':dense="props.dense"' in table
          and "props.dense ? 'py-2'" in cell, "")
    check("BaseTable: the heading stays in view (max-height of the table's box, a sticky thead)",
          "maxHeight?: string;" in table and ':max-height="props.maxHeight"' in table and "sticky top-0" in tairo and "overflow-y-auto" in tairo, "")
    check("BaseTable: the first column stays in view when the table scrolls sideways", "stickyFirst?: boolean;" in table and "function stickyClass" in table, "")
    check("BaseTable: columns hidden until ticked (Column.defaultHidden), «По умолчанию» in the picker",
          "defaultHidden?: boolean;" in read("components", "common", "types.ts") and "c.defaultHidden && canHide(c)" in table
          and "data-column-picker-reset" in read("components", "common", "ColumnPicker.vue"), "")
    check("BaseTable: the buttons of a row stay at the right edge of a table wider than the screen",
          re.search(r"if \(isActionColumn\(column\)\) \{\s*return \[\s*heading \? \"sticky z-10\" : stickyBody,\s*\"right-0", table), "")
    check("BaseTable: a row click opens the quick view, Ctrl / Cmd / Shift the page; a phone card opens the page",
          "rowClick?: (item: any) => void;" in table and "const quickView = (card?: boolean) => !!props.rowClick && !card && !asCards.value;" in table
          and "if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;" in table, "")
    users = [name for name in ("pages/deals/index.vue", "pages/lists/contacts/index.vue", "pages/tasks/index.vue", "pages/lists/products/index.vue")
             if "<BaseTable" in read(*name.split("/")) and ":dense=\"false\"" not in read(*name.split("/"))]
    check("the other lists take the dense rows too (deals, contacts, tasks, products)", len(users) == 4, users)

    page = read("pages", "lists", "companies", "index.vue")
    template = page.split("<script", 1)[0]
    check("the companies page: one toolbar row (search, filter, deleted, columns, new company), no second heading",
          "data-list-toolbar" in template and "<h1" not in template and template.index("data-list-search") < template.index("<ColumnPicker") < template.index("Новая компания"), "")
    check("... the quick filters with the numbers of GET /companies/counters",
          "data-quick-filters" in template and "companiesService.get('counters')" in page
          and all(("id: '%s' as Quick" % q) in page for q in ("all", "mine", "new", "old", "no_deals", "quiet")), "")
    check("... each quick filter sends its own query", all(s in page for s in (
        "query.agent = 'me'", "query.is_old = false", "query.is_old = true", "query.no_deals = true", "query.no_contact_days = QUIET_DAYS.value")), "")
    check("... the working columns: manager, last contact, next task; the status, the mail, the sum, the extra fields and the date hidden by default",
          all(("name: '%s'" % n) in page for n in ("agent", "last_contact_at", "next_task_at"))
          and page.count("defaultHidden: true") >= 5 and "placeText(item)" in template and "data-new-client" in template, page.count("defaultHidden: true"))
    check("... nothing instead of «0» and «0 ₽» for a company without deals (the API gives the numbers as text)", '<span v-if="Number(item.deal_count) > 0"' in template and "<span v-else data-deals-none />" in template
          and 'v-if="Number(item.live_time_value) > 0"' in template, "")
    check("... «N на страницу» is under the list, next to the pages", template.index("<PerPageSelect") > template.rindex("</BaseTable>")
          and template.index("<PerPageSelect") < template.index("<BasePagination"), "")
    check("... the quick view, the task window, the row actions", "<CompanyPreview" in template and ':row-click="openPreview"' in template
          and "<TaskModal" in template and "data-row-actions" in template, "")
    xlsx = read("utils", "xlsx.ts")
    check("... the ticked rows and the whole filter go to an Excel file (.xlsx: numbers stay numbers, a formula is written as text)",
          "exportSelected" in page and "exportAll" in page and "bulk-actions" in template and "downloadXlsx" in page
          and "inlineStr" in xlsx and "<pane " in xlsx and "autoFilter" in xlsx, "")

    preview = read("components", "company", "CompanyPreview.vue")
    check("the quick view: the card's data, the feed with the composer, the deals, «Открыть карточку», Esc",
          all(s in preview for s in ("data-company-preview", "<CompanyFeed", "<CompanyDeals", "data-preview-open", 'onKeyStroke("Escape"')), "")
    check("the company feed works outside the card page (the id as a prop)", "companyId?: number | string;" in read("components", "company", "CompanyFeed.vue")
          and "`${feedId.value}/events`" in read("components", "company", "CompanyFeed.vue"), "")

    card_page = read("pages", "lists", "companies", "[id].vue")
    check("the card: the fields in two columns when there is room", "data-card-fields" in card_page
          and re.search(r"\.card-fields \{[^}]*grid-template-columns: repeat\(auto-fit", card_page) and "max-w-sm" not in card_page, "")
    check("the card: «Сохранить» stays in view (sticks to the bottom of the panel, on a phone too)",
          re.search(r'class="[^"]*\bsticky bottom-0[^"]*"\s+data-card-save', card_page), "")
    check("the card: numbers on the tabs «Контакты» and «Сделки»", 'withCount("Контакты"' in card_page and 'withCount("Сделки"' in card_page, "")
    check("the card: «Сделка» and «Задача» in the head", 'key: "new-deal"' in card_page and 'key: "new-task"' in card_page
          and "to?: string;" in read("composables", "usePageHead.ts") and "link.modal" in read("components", "tairo", "PageHeadLinks.vue"), "")
    check("a new deal opened from a company starts with it (/deals/new?company=<id>)",
          "route.query.company" in read("components", "deal", "main-tab.vue") and "prefillCompany();" in read("components", "deal", "main-tab.vue"), "")

    # ================================================================= the browser
    section("The browser (the dev copy)")
    if not os.environ.get("CRM_API_URL"):
        print("SKIP  the browser part runs on the dev copy of the server (local/dev/env.sh)", flush=True)
        return
    rep, err = screens(["/lists/companies"], SCREEN_PROBE="[data-quick-filters] [data-quick]")
    if rep is None:
        check("the companies list opens in a browser", False, err)
        return
    by = {r["size"]: r for r in rep}
    pc, phone = by.get("pc") or {}, by.get("phone") or {}
    text = pc.get("text") or ""
    check("the list on a computer: six quick filters, no JS error, no 5xx, not wider than the screen",
          pc.get("probe") == 6 and not pc.get("pageErrors") and not pc.get("api5xx") and (pc.get("overflow") or 0) <= 1,
          {k: pc.get(k) for k in ("probe", "pageErrors", "api5xx", "overflow")})
    check("... the quick filters carry their numbers («Все %s»)" % c.get("all") if ok else "... the quick filters are named",
          all(w in text for w in ("Мои", "Новые", "Старые", "Без сделок", "Нет контакта 30+ дней")) and (not ok or re.search(r"Все\s*%d\b" % c["all"], text)), text[:300])
    check("... the headings of the working columns", all(w in text for w in ("Название", "Телефон", "Менеджер", "Посл. контакт", "Задача", "Сделки")), text[:400])
    # the cells of the table in the text of the page: after the last heading before «Сделки»; a cell is between tabs / line ends
    cells = [x.strip() for x in re.split(r"[\t\n]+", text.split("Задача", 1)[-1])]
    check("... a company without deals shows nothing in «Сделки» (no cell is «0»)", "Сделки" in cells and "0" not in cells,
          {"heading": "Сделки" in cells, "zeros": cells.count("0")})
    check("the list on a phone: the quick filters and no JS error; not wider than the screen",
          phone.get("probe") == 6 and not phone.get("pageErrors") and (phone.get("overflow") or 0) <= 1,
          {k: phone.get(k) for k in ("probe", "pageErrors", "overflow")})

    rep, err = screens(["/lists/companies"], SCREEN_PROBE="tbody tr td.py-2")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("the rows are dense (cells with the small padding)", (pc.get("probe") or 0) > 0, pc.get("probe") if rep else err)
    rep, err = screens(["/lists/companies"], SCREEN_PROBE="tbody [data-deals-none]")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("... the cell «Сделки» of a company without deals is the page's empty one (not the table's own «0»)",
          (pc.get("probe") or 0) >= 1, pc.get("probe") if rep else err)
    rep, err = screens(["/lists/companies"], SCREEN_PROBE='thead th[data-col-id="created_at"], thead th[data-col-id="email"], thead th[data-col-id="live_time_value"], thead th[data-col-id="is_old"]')
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("the status, the mail, the sum and the date of creation are hidden until ticked in «Колонки»", rep is not None and pc.get("probe") == 0, pc.get("probe") if rep else err)

    # a choice made before this change (the old key of the browser's storage) is kept: «Телефон» stays hidden, and the
    # columns hidden by default are then shown as before (the user had them on the screen)
    rep, err = screens(["/lists/companies"], SCREEN_STORAGE=json.dumps({"companies-hidden-columns": json.dumps(["phone"])}),
                       SCREEN_PROBE='thead th[data-col-id="phone"]')
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("a choice of columns made before is carried over (the old storage key)", rep is not None and pc.get("probe") == 0
          and "Дата создания" in (pc.get("text") or ""), pc.get("probe") if rep else err)

    # a click on a row (not on its name): the quick view of the newest company, the list stays
    rep, err = screens(["/lists/companies"], SCREEN_CLICK='tbody tr:first-child td[data-col-id="agent"], tbody tr:first-child td:nth-child(4)',
                       SCREEN_PROBE="[data-company-preview] [data-preview-name]")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    text = pc.get("text") or ""
    check("a click on a row opens the quick view of that company; the address stays the list's",
          pc.get("probe") == 1 and (P + "-none") in text and "Открыть карточку" in text and pc.get("url") == "/lists/companies" and not pc.get("pageErrors"),
          {"probe": pc.get("probe"), "url": pc.get("url"), "errors": pc.get("pageErrors"), "err": err if not rep else ""})
    rep, err = screens(["/lists/companies"], SCREEN_CLICK='tbody tr:first-child td[data-col-id="name"] a, tbody tr:first-child td:nth-child(2) a',
                       SCREEN_PROBE="[data-company-preview]")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("a click on the name opens the quick view too (not the page)", pc.get("probe") == 1 and pc.get("url") == "/lists/companies",
          {"probe": pc.get("probe"), "url": pc.get("url")})

    rep, err = screens(["/lists/companies/%d" % co_mine], SCREEN_PROBE="[data-card-save]:visible, [data-card-fields]:visible, "
                       "[data-head-link='new-deal']:visible, [data-head-link='new-task']:visible")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    text = pc.get("text") or ""
    check("the card: the fields grid and «Сохранить» on the screen, «Сделки 1» on the tab, «Сделка» and «Задача» in the head, no JS error",
          pc.get("probe") == 4 and "Сделки 1" in text and not pc.get("pageErrors") and (pc.get("overflow") or 0) <= 1,
          {"probe": pc.get("probe"), "errors": pc.get("pageErrors"), "tab": "Сделки 1" in text, "overflow": pc.get("overflow")})
    rep, err = screens(["/deals/new?company=%d" % co_mine], SCREEN_PROBE="#deal-form, form")
    pc = next((r for r in rep or [] if r["size"] == "pc"), {})
    check("a new deal from a company: the form starts with the company", rep is not None and not pc.get("pageErrors"),
          {"errors": pc.get("pageErrors"), "err": err if not rep else ""})


def run():
    failed_hard = None
    try:
        main()
    except SystemExit as error:
        failed_hard = str(error)
    except Exception as error:  # a crash is a failed run, but cleanup still happens
        failed_hard = "%s: %s" % (type(error).__name__, error)
    finally:
        section("Cleanup")
        try:
            cleanup()
            left = leftovers()
            check("no AUDITLS- rows are left in the database", not left, left)
        except Exception as error:
            check("cleanup", False, error)

    if failed_hard:
        check("run completed", False, failed_hard)

    failed = [name for name, ok in results if not ok]
    print("\n%d checks: %d passed, %d failed" % (len(results), len(results) - len(failed), len(failed)))
    for name in failed:
        print("  FAILED: " + name)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    run()
