#!/usr/bin/env python3
"""
Checks of «Задачи», «Сделки» and «Аналитика» after the plan of 2026-12-15 (the owner: «Да, делай» to the board of
tasks by deadline, the next step of a deal, stuck deals and the faster reports):

* GET /tasks/counters: the numbers of the quick filters (open, overdue, today, tomorrow, this week, next week, later),
  equal to what GET /tasks finds with the same day (day_from / day_till) or status; fields=short gives a light task.
* POST /tasks/bulk: close, move (same time of day, same length) and hand over several tasks; a closed task and a task
  the user may not change come back in `failed`, the rest is done; wrong input is refused.
* GET /deals: next_task_at, no_task, last_activity_at, stuck_days of each deal; ?stuck=true; the stage's stuck_days
  (0 — never stuck); /deals/stats stuck_deals.
* GET /analytics/overview: this period against the previous one and «требует внимания»; GET /analytics/managers:
  tasks set, done and overdue of an employee; GET /analytics/control: the clients waiting for an answer, one line
  per client with the number of their deals.

    py local/checks/pulse_check.py

Uses the helpers and the cleanup of lists_check.py (everything it makes is prefixed AUDITLS- and removed at the end).
Prints PASS/FAIL per check, exits 1 if anything failed.
"""
import base64
import json
import os
import secrets
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lists_check as L  # noqa: E402

check, section, sql, scalar, http, http_as, iso = L.check, L.section, L.sql, L.scalar, L.http, L.http_as, L.iso
P = L.P
q = lambda s: "'" + str(s).replace("'", "''") + "'"


def login(email, password):
    status, body = http("POST", "/auth/login", {"email": email, "password": password}, auth=False)
    if status not in (200, 201):
        raise SystemExit("login %s failed: HTTP %s" % (email, status))
    return body["access_token"]


def main():
    L.cleanup()
    L.TOKEN = login("admin@gmail.com", L.env("ADMIN_PASSWORD"))
    stages = [s for s in http("GET", "/stages")[1]]
    by_kind = {s.get("kind"): s for s in stages if s.get("kind")}
    task_type = int(scalar("SELECT id FROM task_type ORDER BY id LIMIT 1"))
    group = int(scalar("INSERT INTO \"group\" (name) VALUES (%s) RETURNING id" % q(P + "-group")))
    full = {"view": 3, "create": 3, "update": 3, "delete": 3, "export": 3}

    def staff(name, task_scope=3):
        person = {"email": "auditls-pulse-%s-%s@example.test" % (name, L.RUN), "password": secrets.token_urlsafe(12)}
        status, body = http("POST", "/users", {
            "email": person["email"], "password": person["password"], "username": "%s-%s" % (P, name), "role": "agent", "group_id": group,
            "permissions": {"deal": full, "contact": full, "company": full, "task": {"update": task_scope, "delete": task_scope}, "mail": True, "file": True},
        })
        if status != 201:
            raise SystemExit("cannot create the test %s: %s %s" % (name, status, body))
        person["id"] = int(body["id"])
        person["token"] = login(person["email"], person["password"])
        return person

    agent = staff("agent")
    other = staff("other", task_scope=1)  # may change only own tasks
    co = int(scalar("INSERT INTO company (name, created_by) VALUES (%s, %d) RETURNING id" % (q(P + "-co"), agent["id"])))

    def deal(label, agent_id=agent["id"], kind="first_contact"):
        status, body = http("POST", "/deals", {"label": "%s-%s" % (P, label), "budget": 100, "agent_id": agent_id, "company_id": co,
                                               "ctr_agent_ids": [], "fillers": [], "products": [], "stage_id": by_kind[kind]["id"]})
        if status != 201:
            raise SystemExit("deal %s -> %s %s" % (label, status, body))
        return int(body["id"])

    def task(label, deal_id, start, minutes=30, agent_id=None, closed=False):
        status, body = http("POST", "/tasks", {"label": "%s-%s" % (P, label), "type_id": task_type,
                                               "assign_to": {"target": "agent", "id": agent_id or agent["id"]},
                                               "link_to": {"target": "deal", "id": deal_id}, "start_time": iso(start),
                                               "end_time": iso(start + timedelta(minutes=minutes)), "allDay": False,
                                               "allow_past": True, "allow_duplicate": True})
        if status not in (200, 201):
            raise SystemExit("task %s -> %s %s" % (label, status, body))
        tid = int(body["id"])
        if closed:
            http("PATCH", "/tasks/%d/close" % tid, {"result": "done"})
        return tid

    # ------------------------------------------------------------------ counters and the days of the board
    section("Tasks: counters, days, the light list")
    now = datetime.now(timezone.utc).replace(microsecond=0)
    # the edges as the browser sends them: its own midnights (here: UTC)
    today0 = now.replace(hour=0, minute=0, second=0)
    tomorrow, after = today0 + timedelta(days=1), today0 + timedelta(days=2)
    next_week = today0 + timedelta(days=7 - today0.weekday())
    future = next_week + timedelta(days=7)
    edges = ",".join(iso(d) for d in (tomorrow, after, next_week, future))

    d1, d2, d3 = deal("with-tasks"), deal("more-tasks"), deal("no-task")
    starts = {
        "overdue": now - timedelta(days=2),
        "running": now - timedelta(hours=1),          # started, ends in the future: today
        "soon": now + timedelta(minutes=10),
        "tomorrow": tomorrow + timedelta(hours=10),
        "day3": now + timedelta(days=3),
        "day9": now + timedelta(days=9),
        "day20": now + timedelta(days=20),
    }
    ids = {}
    for name, start in starts.items():
        ids[name] = task(name, d1 if name in ("overdue", "soon", "day9") else d2, start, minutes=180 if name == "running" else 30)
    ids["closed"] = task("closed", d2, now - timedelta(hours=3), closed=True)

    def bucket(start, end):
        if end < now:
            return "overdue"
        day = max(start, now)
        if day < tomorrow:
            return "today"
        if day < after:
            return "tomorrow"
        if day < next_week:
            return "this_week"
        if day < max(after, future) and day >= max(after, next_week):
            return "next_week"
        if day >= max(after, future):
            return "later"
        return "?"

    expected = {k: 0 for k in ("open", "overdue", "today", "tomorrow", "this_week", "next_week", "later")}
    for name, start in starts.items():
        end = start + timedelta(minutes=180 if name == "running" else 30)
        expected["open"] += 1
        expected[bucket(start, end)] += 1

    status, counters = http_as(agent["token"], "GET", "/tasks/counters?mine=true&edges=" + edges)
    got = {k: counters.get(k) for k in expected} if isinstance(counters, dict) else counters
    check("GET /tasks/counters?mine=true: open, overdue, today, tomorrow, this week, next week, later of the agent", status == 200 and got == expected,
          {"status": status, "got": got, "expected": expected})
    check("counters: closed_today counts the task done today", isinstance(counters, dict) and counters.get("closed_today") == 1, counters)

    ranges = {
        "today": "day_till=%s" % iso(tomorrow),
        "tomorrow": "day_from=%s&day_till=%s" % (iso(tomorrow), iso(after)),
        "this_week": "day_from=%s&day_till=%s" % (iso(after), iso(next_week)),
        "next_week": "day_from=%s&day_till=%s" % (iso(max(after, next_week)), iso(future)),
        "later": "day_from=%s" % iso(max(after, future)),
    }
    for key, query in ranges.items():
        status, body = http_as(agent["token"], "GET", "/tasks?mine=true&fields=short&limit=50&" + query)
        check("the board column «%s» (day_from / day_till) lists as many tasks as its counter" % key,
              status == 200 and body.get("count") == expected[key] and len(body.get("data", [])) == expected[key],
              {"status": status, "count": body.get("count") if isinstance(body, dict) else body, "expected": expected[key]})
    status, body = http_as(agent["token"], "GET", "/tasks?mine=true&type=overdue&fields=short&limit=50")
    check("the overdue column (type=overdue) lists as many tasks as its counter", status == 200 and body.get("count") == expected["overdue"], body.get("count") if isinstance(body, dict) else body)

    status, body = http_as(agent["token"], "GET", "/tasks?mine=true&fields=short&limit=5&sort[end_time]=1")
    first = (body.get("data") or [{}])[0] if isinstance(body, dict) else {}
    check("fields=short: a task with start / end, its deal (id, label), assignee (id, username) and type, nothing heavier",
          status == 200 and "start" in first and "end" in first and set((first.get("deal") or {}).keys()) <= {"id", "label", "display_id", "closed_at", "company"}
          and set((first.get("agent") or {}).keys()) <= {"id", "username"} and "deal_fillers" not in json.dumps(first),
          {"status": status, "keys": sorted(first.keys()), "deal": first.get("deal"), "agent": first.get("agent")})
    status, _ = http_as(agent["token"], "GET", "/tasks?fields=everything")
    check("fields with another value is refused (400)", status == 400, status)
    status, _ = http_as(agent["token"], "GET", "/tasks/counters?edges=" + "x" * 300)
    check("counters: an edges value longer than 200 is refused (400)", status == 400, status)

    # ------------------------------------------------------------------ bulk
    section("Tasks: bulk close, move, hand over")
    move_day = (now + timedelta(days=4)).date().isoformat()
    before = {r[0]: r[1:] for r in sql("SELECT id, start_time, end_time FROM task WHERE id IN (%d, %d)" % (ids["day3"], ids["day9"]))}
    status, body = http_as(agent["token"], "POST", "/tasks/bulk", {"ids": [ids["day3"], ids["day9"], ids["closed"]], "action": "move", "day": move_day})
    check("move: two open tasks moved, the closed one in failed", status in (200, 201) and body.get("done") == 2
          and [f.get("id") for f in body.get("failed", [])] == [ids["closed"]], {"status": status, "body": body})
    rows = {r[0]: r for r in sql("SELECT id, to_char(start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), "
                                 "extract(epoch FROM end_time - start_time)::int, to_char(start_time, 'YYYY-MM-DD') "
                                 "FROM task WHERE id IN (%d, %d)" % (ids["day3"], ids["day9"]))}
    old_len = {k: int(scalar("SELECT extract(epoch FROM '%s'::timestamptz - '%s'::timestamptz)::int" % (v[1], v[0]))) for k, v in before.items()}
    same_time = all(scalar("SELECT to_char('%s'::timestamptz, 'HH24:MI')" % before[k][0]) == scalar("SELECT to_char(start_time, 'HH24:MI') FROM task WHERE id = %s" % k) for k in before)
    check("move: the day is the chosen one (server time), the time of day and the length stay",
          all(r[3] == move_day for r in rows.values()) and same_time and all(int(rows[k][2]) == old_len[k] for k in rows),
          {"rows": rows, "old_len": old_len, "same_time": same_time})

    status, body = http_as(agent["token"], "POST", "/tasks/bulk", {"ids": [ids["day3"]], "action": "assign", "agent_id": other["id"]})
    who = scalar("SELECT agent_id FROM task WHERE id = %d" % ids["day3"])
    check("assign: the task goes to the other employee", status in (200, 201) and body.get("done") == 1 and str(who) == str(other["id"]), {"status": status, "body": body, "agent": who})

    status, body = http_as(other["token"], "POST", "/tasks/bulk", {"ids": [ids["day3"], ids["day20"]], "action": "close"})
    closed = dict(sql("SELECT id, COALESCE(result, '') FROM task WHERE id IN (%d, %d) AND closed_at IS NOT NULL" % (ids["day3"], ids["day20"])))
    check("close by an employee with «own tasks»: his task done with «Выполнено», a task of another in failed",
          status in (200, 201) and body.get("done") == 1 and [f.get("id") for f in body.get("failed", [])] == [ids["day20"]]
          and closed.get(str(ids["day3"])) == "Выполнено" and str(ids["day20"]) not in closed, {"status": status, "body": body, "closed": closed})

    for bad, why in (({"ids": [], "action": "close"}, "no ids"), ({"ids": [ids["day20"]], "action": "delete"}, "an unknown action"),
                     ({"ids": [ids["day20"]], "action": "move", "day": "15.12.2026"}, "a day not YYYY-MM-DD"),
                     ({"ids": list(range(1, 502)), "action": "close"}, "more than 500 ids")):
        status, _ = http_as(agent["token"], "POST", "/tasks/bulk", bad)
        check("bulk: %s is refused (400)" % why, status == 400, status)

    # ------------------------------------------------------------------ deals: next step and stuck
    section("Deals: the next step, stuck deals")
    stuck = deal("stuck")
    sql("UPDATE deal SET created_at = now() - interval '12 days' WHERE id = %d; "
        "UPDATE event SET created_at = now() - interval '12 days' WHERE deal_id = %d" % (stuck, stuck))
    status, body = http_as(agent["token"], "GET", "/deals?limit=100&q=" + P)
    deals = {int(d["id"]): d for d in body.get("data", [])} if isinstance(body, dict) else {}
    nearest = scalar("SELECT MIN(end_time) FROM task WHERE deal_id = %d AND closed_at IS NULL" % d1)
    check("GET /deals: a deal with open tasks has next_task_at (its nearest deadline) and no «нет задачи»",
          d1 in deals and deals[d1].get("next_task_at") is not None and deals[d1].get("no_task") is False
          and scalar("SELECT '%s'::timestamptz = '%s'::timestamptz" % (deals[d1].get("next_task_at"), nearest)) == "t",
          {k: deals.get(d1, {}).get(k) for k in ("next_task_at", "no_task")})
    check("GET /deals: a deal without an open task is «нет задачи»", d3 in deals and deals[d3].get("no_task") is True and deals[d3].get("next_task_at") is None,
          {k: deals.get(d3, {}).get(k) for k in ("next_task_at", "no_task")})
    check("GET /deals: nothing for 12 days is «застряла 12 дн», a fresh deal is not",
          stuck in deals and deals[stuck].get("stuck_days") == 12 and deals[d3].get("stuck_days") is None and deals[stuck].get("last_activity_at"),
          {k: deals.get(stuck, {}).get(k) for k in ("stuck_days", "last_activity_at")})

    status, body = http_as(agent["token"], "GET", "/deals?limit=200&stuck=true&q=" + P)
    found = [int(d["id"]) for d in body.get("data", [])] if isinstance(body, dict) else []
    check("GET /deals?stuck=true finds the stuck deal and not the fresh ones", status == 200 and stuck in found and d1 not in found and d3 not in found, {"status": status, "found": found})
    status, stats = http_as(agent["token"], "GET", "/deals/stats")
    row = stats[0] if isinstance(stats, list) and stats else stats
    check("GET /deals/stats has stuck_deals", status == 200 and isinstance(row, dict) and int(row.get("stuck_deals") or 0) >= 1, row)

    stage = by_kind["first_contact"]
    payload = {"name": stage["name"], "order": stage.get("order"), "description": stage.get("description"), "color": stage.get("color"),
               "collection_id": stage.get("collection_id") or int(scalar("SELECT collection_id FROM deal_stage WHERE id = %d" % stage["id"]))}
    try:
        status, _ = http("PATCH", "/stages/%d" % stage["id"], dict(payload, stuck_days=0))
        _, body = http_as(agent["token"], "GET", "/deals?limit=200&stuck=true&q=" + P)
        found = [int(d["id"]) for d in body.get("data", [])] if isinstance(body, dict) else []
        check("a stage with «застревает через 0 дн» never makes a deal stuck", status == 200 and stuck not in found, {"status": status, "found": found})
        status, _ = http("PATCH", "/stages/%d" % stage["id"], dict(payload, stuck_days=20))
        _, body = http_as(agent["token"], "GET", "/deals?limit=100&q=" + P)
        mine = {int(d["id"]): d for d in body.get("data", [])} if isinstance(body, dict) else {}
        check("a stage with 20 days: 12 idle days are not stuck yet", status == 200 and mine.get(stuck, {}).get("stuck_days") is None, mine.get(stuck, {}).get("stuck_days"))
        status, _ = http("PATCH", "/stages/%d" % stage["id"], dict(payload, stuck_days=400))
        check("stuck_days over 365 is refused (400)", status == 400, status)
        status, _ = http("PATCH", "/stages/%d" % stage["id"], payload)
        kept = scalar("SELECT stuck_days FROM deal_stage WHERE id = %d" % stage["id"])
        check("a save without stuck_days (an older page) keeps the value", status == 200 and kept == "20", kept)
    finally:
        sql("UPDATE deal_stage SET stuck_days = %s WHERE id = %d" % ("NULL" if stage.get("stuck_days") is None else int(stage["stuck_days"]), stage["id"]))

    # ------------------------------------------------------------------ analytics
    section("Analytics: overview, managers, control")
    month_from = now.date().replace(day=1).isoformat()
    period = "from_date=%s&till_date=%s" % (month_from, now.date().isoformat())
    status, ov = http("GET", "/analytics/overview?" + period)
    keys = {"new_deals", "won", "win_rate", "average_won", "new_clients", "calls", "tasks_done", "first_response_median_sec", "in_sla_share"}
    check("GET /analytics/overview: this period, the previous one of the same length, «требует внимания»",
          status == 200 and keys <= set(ov.get("current", {})) and keys <= set(ov.get("previous", {}))
          and {"overdue_tasks", "deals_without_tasks", "stuck_deals", "waiting_now"} <= set(ov.get("now", {}))
          and ov["current"]["tasks_done"] >= 2 and ov["now"]["stuck_deals"] >= 1 and ov["now"]["overdue_tasks"] >= 1,
          {"status": status, "current": (ov or {}).get("current"), "now": (ov or {}).get("now")})
    status, _ = http_as(agent["token"], "GET", "/analytics/overview")
    check("an agent may not read the overview (403)", status == 403, status)

    status, body = http("GET", "/analytics/managers?" + period)
    row = next((r for r in (body or {}).get("data", []) if int(r["id"]) == other["id"]), {}) if isinstance(body, dict) else {}
    arow = next((r for r in (body or {}).get("data", []) if int(r["id"]) == agent["id"]), {}) if isinstance(body, dict) else {}
    check("by managers: tasks set, done in the period and overdue now of each employee",
          status == 200 and row.get("task_created") == 1 and row.get("task_closed") == 1
          and arow.get("task_created") == 7 and arow.get("task_closed") == 1 and arow.get("task_overdue") == 1,
          {"other": {k: row.get(k) for k in ("task_created", "task_closed", "task_overdue")},
           "agent": {k: arow.get(k) for k in ("task_created", "task_closed", "task_overdue")}})

    # a client writing in two deals, no answer for 3 hours: one line, «2 сделки»
    client = int(scalar("INSERT INTO \"user\" (username, role, company_id) VALUES (%s, 'ctr_agent', %d) RETURNING id" % (q(P + "-client"), co)))
    for d in (d2, d3):
        sql("INSERT INTO deal_user (\"dealId\", \"userId\") VALUES (%d, %d) ON CONFLICT DO NOTHING" % (d, client))
        sql("INSERT INTO event (type, outgoing, deal_id, user_id, created_at, after_state) VALUES (16, false, %d, %d, now() - interval '3 hours', %s)"
            % (d, client, q(json.dumps({"message": P + " когда счёт?"}))))
    status, rep = http("GET", "/analytics/control?" + period)
    lines = [w for w in (rep or {}).get("waiting", []) if w.get("contact_id") == client] if isinstance(rep, dict) else []
    check("control: a client waiting in two deals is one line with deals = 2", status == 200 and len(lines) == 1 and lines[0].get("deals") == 2,
          {"status": status, "lines": lines})
    check("control: waiting_now counts the clients (the lines)", status == 200 and rep["summary"]["waiting_now"] == len(rep["waiting"]),
          {"waiting_now": (rep or {}).get("summary", {}).get("waiting_now"), "lines": len((rep or {}).get("waiting", []))})


if __name__ == "__main__":
    L.main = main
    L.run()
