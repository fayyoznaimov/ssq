#!/usr/bin/env python3
"""
Checks of «Мои фильтры», the saved filter sets of the lists (src/saved-view, components/common/SavedViews.vue; the
owner 2026-12: set the filters of a list, «Сохранить фильтр» under a name, pick it again later from «Мои фильтры»):

* POST /saved-views: a set of a list (page: deals, companies, contacts, tasks), its name (trimmed, 1..80, unique per
  user and list whatever the letter case), the page's filter state (a JSON object under 8 KB, given back as it came),
  optionally «по умолчанию»; at most 30 per user and list.
* GET /saved-views?page=...: the user's own sets of the list, by name.
* PATCH /saved-views/:id: rename, new filters, «по умолчанию» on (the list's other default goes off) or off.
* DELETE /saved-views/:id.
* Nobody else sees or changes a set, not another employee, not the admin: 404. Wrong input: 400 with a Russian message.
* The table: one name and one default per user and list (unique indexes), the sets go with their user (CASCADE).
* The client (source): the control with its markers, wired into the deals page with the default set on open.

    py local/checks/views_check.py

Uses the helpers and the cleanup of lists_check.py (everything it makes is prefixed AUDITLS- and removed at the end:
the test employees with their sets, and any AUDITLS- set by name). Prints PASS/FAIL per check, exits 1 if anything
failed.
"""
import os
import re
import secrets
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lists_check as L  # noqa: E402

check, section, sql, scalar, http, http_as = L.check, L.section, L.sql, L.scalar, L.http, L.http_as
P = L.P
q = lambda s: "'" + str(s).replace("'", "''") + "'"
CYRILLIC = re.compile("[А-Яа-яЁё]")

_shared_cleanup, _shared_leftovers = L.cleanup, L.leftovers


def table_exists():
    return scalar("SELECT to_regclass('public.saved_view') IS NOT NULL") == "t"


def cleanup():
    """the AUDITLS- sets (also of the admin) and those of the test employees, then the shared cleanup"""
    if table_exists():
        sql("DELETE FROM saved_view WHERE name LIKE 'AUDITLS-%' "
            "OR user_id IN (SELECT id FROM \"user\" WHERE username LIKE 'AUDITLS-%')")
    _shared_cleanup()


def leftovers():
    left = _shared_leftovers()
    if table_exists():
        n = int(scalar("SELECT count(*) FROM saved_view WHERE name LIKE 'AUDITLS-%'") or 0)
        if n:
            left["saved_view"] = n
    return left


def login(email, password):
    status, body = http("POST", "/auth/login", {"email": email, "password": password}, auth=False)
    if status not in (200, 201):
        raise SystemExit("login %s failed: HTTP %s" % (email, status))
    return body["access_token"]


def message_of(body):
    if isinstance(body, dict):
        text = body.get("message")
        return "; ".join(map(str, text)) if isinstance(text, list) else str(text or "")
    return str(body or "")


def refused(status, body):
    """400 with a message the user can read (Russian)"""
    return status == 400 and bool(CYRILLIC.search(message_of(body)))


def client_sources():
    section("The client: the control and the deals page (source)")
    try:
        control = L.read("components", "common", "SavedViews.vue")
        deals = L.read("pages", "deals", "index.vue")
    except OSError as error:
        check("the client sources are readable", False, error)
        return
    check("SavedViews.vue: the markers data-saved-views, data-saved-view-item, data-saved-view-save",
          all(m in control for m in ("data-saved-views", "data-saved-view-item", "data-saved-view-save")))
    check("SavedViews.vue: props page / current / isEmpty, the event apply, the API /saved-views, the default-set helper",
          all(s in control for s in ("page:", "current:", "isEmpty:", "apply:", "'saved-views'", "export function useDefaultSavedView")))
    check("the deals page: the control with page=\"deals\", its current() and apply(), the default set when the address has no filters",
          all(s in deals for s in ('<SavedViews page="deals"', ':current="savedViewState"', '@apply="applySavedView"',
                                    "useDefaultSavedView('deals')", "addressHasFilters()")))


def main():
    client_sources()
    if not table_exists():
        raise SystemExit("there is no table saved_view: the migration 1795950000000-saved-views is not applied")
    cleanup()
    L.TOKEN = login("admin@gmail.com", L.env("ADMIN_PASSWORD"))
    group = int(scalar("INSERT INTO \"group\" (name) VALUES (%s) RETURNING id" % q(P + "-views")))
    own = {"deal": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "contact": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "company": {"view": 1, "create": 3, "update": 1, "delete": 0, "export": 0},
           "task": {"update": 1, "delete": 1}, "mail": False, "file": True}

    def staff(name):
        person = {"email": "auditls-views-%s-%s@example.test" % (name, L.RUN), "password": secrets.token_urlsafe(12)}
        status, body = http("POST", "/users", {"email": person["email"], "password": person["password"],
                                               "username": "%s-views-%s" % (P, name), "role": "agent",
                                               "group_id": group, "permissions": own})
        if status != 201:
            raise SystemExit("cannot create the test employee %s: %s %s" % (name, status, body))
        person["id"] = int(body["id"])
        person["token"] = login(person["email"], person["password"])
        return person

    a, b = staff("a"), staff("b")

    def listed(person, page="deals"):
        status, body = http_as(person["token"], "GET", "/saved-views?page=" + page)
        return status, (body if isinstance(body, list) else [])

    def create(person, name, payload, page="deals", **extra):
        body = {"page": page, "name": name, "payload": payload}
        body.update(extra)
        return http_as(person["token"], "POST", "/saved-views", body)

    def patch(person, view_id, body):
        return http_as(person["token"], "PATCH", "/saved-views/%s" % view_id, body)

    def delete(person, view_id):
        return http_as(person["token"], "DELETE", "/saved-views/%s" % view_id)

    def defaults(person, page="deals"):
        return [int(r[0]) for r in sql("SELECT id FROM saved_view WHERE user_id = %d AND page = %s AND is_default ORDER BY id"
                                       % (person["id"], q(page)))]

    def exists(view_id):
        return scalar("SELECT count(*) FROM saved_view WHERE id = %d" % view_id) == "1"

    # ------------------------------------------------------------------ the life of a set
    section("Saved views: create, list, rename, default, delete")
    hot_payload = {"stages": [{"id": 1, "name": "Первичный контакт"}], "agent": {"id": a["id"], "username": "Менеджер"},
                   "tasks": ["overdue", "no_task"], "budgetFrom": "1000", "q": "Ташкент", "stuck": True,
                   "dealFillers": {"3": "опт"}, "company": {"dates": ["2026-01-01", "2026-12-31"]}}
    status, hot = create(a, P + "-b-hot", hot_payload)
    check("POST: 201, the set with its id, list, name, the filters as they came, not the default",
          status == 201 and isinstance(hot, dict) and hot.get("id") and hot.get("page") == "deals"
          and hot.get("name") == P + "-b-hot" and hot.get("payload") == hot_payload and hot.get("is_default") is False
          and hot.get("created_at"), {"status": status, "body": hot})
    if status != 201 or not isinstance(hot, dict):
        raise SystemExit("cannot go on without a set: %s %s" % (status, hot))
    hot_id = int(hot["id"])
    stored = scalar("SELECT jsonb_typeof(payload) || ':' || (payload->>'q') FROM saved_view WHERE id = %d" % hot_id)
    check("the filters are kept as a JSON object (jsonb), the Cyrillic intact", stored == "object:Ташкент", stored)

    status, trim = create(a, "   %s-a-trim    spaces  " % P, {"stuck": True})
    check("POST: the name is trimmed and its inner spaces collapsed",
          status == 201 and isinstance(trim, dict) and trim.get("name") == P + "-a-trim spaces", {"status": status, "body": trim})
    trim_id = int(trim["id"]) if status == 201 else 0

    status, sets = listed(a)
    check("GET ?page=deals: the user's sets by name, each with id, page, name, payload, is_default, created_at",
          status == 200 and [v.get("id") for v in sets] == [trim_id, hot_id]
          and all({"id", "page", "name", "payload", "is_default", "created_at"} <= set(v) for v in sets),
          {"status": status, "sets": [(v.get("id"), v.get("name")) for v in sets]})
    status, others = listed(a, "companies")
    check("GET ?page=companies: the sets of the deals are not there", status == 200 and not others, {"status": status, "sets": others})

    status, body = create(a, P + "-b-hot", {"q": "x"})
    check("POST: the same name in the same list is refused (400, Russian message)", refused(status, body), {"status": status, "body": body})
    status, body = create(a, (P + "-B-HOT").lower(), {"q": "x"})
    check("POST: the same name in other letters is refused too (400)", refused(status, body), {"status": status, "body": body})
    status, co_set = create(a, P + "-b-hot", {"q": "x"}, page="companies")
    check("POST: the same name in another list is fine (201)", status == 201, {"status": status, "body": co_set})
    co_id = int(co_set["id"]) if status == 201 else 0
    status, body = create(b, P + "-b-hot", {"q": "x"})
    check("POST: the same name of another employee is fine (201)", status == 201, {"status": status, "body": body})

    status, body = patch(a, hot_id, {"name": "  %s-c-renamed " % P})
    check("PATCH name: renamed (trimmed), the filters stay",
          status == 200 and isinstance(body, dict) and body.get("name") == P + "-c-renamed" and body.get("payload") == hot_payload,
          {"status": status, "body": body})
    status, body = patch(a, hot_id, {"name": P + "-A-TRIM SPACES"})
    check("PATCH to the name of another set of the list is refused (400, Russian message)", refused(status, body), {"status": status, "body": body})
    status, body = patch(a, hot_id, {"name": P + "-C-RENAMED"})
    check("PATCH to its own name in other letters is fine", status == 200 and isinstance(body, dict) and body.get("name") == P + "-C-RENAMED",
          {"status": status, "body": body})
    new_payload = {"stuck": True, "q": "новый"}
    status, body = patch(a, hot_id, {"payload": new_payload})
    check("PATCH payload: the filters are replaced, the name stays",
          status == 200 and isinstance(body, dict) and body.get("payload") == new_payload and body.get("name") == P + "-C-RENAMED",
          {"status": status, "body": body})

    status, body = patch(a, trim_id, {"is_default": True})
    check("PATCH is_default=true: the set is the list's default",
          status == 200 and isinstance(body, dict) and body.get("is_default") is True and defaults(a) == [trim_id],
          {"status": status, "body": body, "defaults": defaults(a)})
    status, third = create(a, P + "-d-third", {"tasks": ["today"]}, is_default=True)
    third_id = int(third["id"]) if status == 201 else 0
    check("POST with is_default: the new set is the default, the old one no more (one per list)",
          status == 201 and third.get("is_default") is True and defaults(a) == [third_id], {"status": status, "body": third, "defaults": defaults(a)})
    status, sets = listed(a)
    flags = {v.get("id"): v.get("is_default") for v in sets}
    check("GET shows that one default", flags.get(third_id) is True and flags.get(trim_id) is False and flags.get(hot_id) is False, flags)
    status, body = patch(a, hot_id, {"is_default": True})
    check("PATCH another set to the default: it takes over", status == 200 and defaults(a) == [hot_id], {"status": status, "defaults": defaults(a)})
    status, body = patch(a, co_id, {"is_default": True})
    check("a default of another list (companies) does not touch the default of the deals",
          status == 200 and defaults(a) == [hot_id] and defaults(a, "companies") == [co_id],
          {"status": status, "deals": defaults(a), "companies": defaults(a, "companies")})
    status, body = patch(a, hot_id, {"is_default": False})
    check("PATCH is_default=false: the list has no default", status == 200 and isinstance(body, dict) and body.get("is_default") is False and defaults(a) == [],
          {"status": status, "body": body, "defaults": defaults(a)})

    status, _ = delete(a, trim_id)
    check("DELETE: 200, the set is gone", status == 200 and not exists(trim_id), status)
    status, sets = listed(a)
    check("... and not listed any more", status == 200 and trim_id not in [v.get("id") for v in sets], [v.get("id") for v in sets])
    status, body = delete(a, trim_id)
    check("DELETE of a set that is gone: 404", status == 404, {"status": status, "body": body})

    # ------------------------------------------------------------------ the table itself
    section("The table: unique name, one default, cascade")
    try:
        sql("INSERT INTO saved_view (user_id, page, name, payload, is_default) VALUES (%d, 'deals', %s, '{}', true), (%d, 'deals', %s, '{}', true)"
            % (a["id"], q(P + "-x1"), a["id"], q(P + "-x2")))
        second_default = True
    except RuntimeError:
        second_default = False
    check("the table refuses a second default of the same user and list (partial unique index)", not second_default)
    try:
        sql("INSERT INTO saved_view (user_id, page, name, payload) VALUES (%d, 'deals', %s, '{}')" % (a["id"], q(P + "-d-third")))
        same_name = True
    except RuntimeError:
        same_name = False
    check("the table refuses the same name twice for a user and list (unique index)", not same_name)
    rule = scalar("SELECT confdeltype FROM pg_constraint WHERE conrelid = 'saved_view'::regclass AND contype = 'f'")
    check("a set goes with its employee (foreign key to user, ON DELETE CASCADE)", rule == "c", rule)

    # ------------------------------------------------------------------ only the owner
    section("Only the owner sees and changes a set")
    status, sets = listed(b)
    check("another employee does not see the sets (GET lists none of them)",
          status == 200 and not {v.get("id") for v in sets} & {hot_id, third_id}, {"status": status, "sets": sets})
    before = sql("SELECT name, payload::text, is_default FROM saved_view WHERE id = %d" % hot_id)
    status, body = patch(b, hot_id, {"name": P + "-stolen", "payload": {"q": "x"}, "is_default": True})
    after = sql("SELECT name, payload::text, is_default FROM saved_view WHERE id = %d" % hot_id)
    check("another employee's PATCH: 404, nothing changed", status == 404 and before == after, {"status": status, "before": before, "after": after})
    status, _ = delete(b, hot_id)
    check("another employee's DELETE: 404, the set stays", status == 404 and exists(hot_id), status)
    status, sets = http("GET", "/saved-views?page=deals")
    check("the admin does not see an employee's sets either",
          status == 200 and isinstance(sets, list) and not {v.get("id") for v in sets} & {hot_id, third_id}, {"status": status})
    status, _ = http("PATCH", "/saved-views/%d" % hot_id, {"name": P + "-admin"})
    status2, _ = http("DELETE", "/saved-views/%d" % hot_id)
    check("the admin's PATCH and DELETE of an employee's set: 404, the set stays",
          status == 404 and status2 == 404 and exists(hot_id) and before == sql("SELECT name, payload::text, is_default FROM saved_view WHERE id = %d" % hot_id),
          {"patch": status, "delete": status2})
    status, _ = http("GET", "/saved-views?page=deals", auth=False)
    check("without a token: 401", status == 401, status)
    status, _ = patch(a, "abc", {"name": P + "-x"})
    check("PATCH /saved-views/abc: 400", status == 400, status)
    for missing in (999999999, 99999999999):
        status, _ = patch(a, missing, {"name": P + "-none"})
        check("PATCH of an id that is not there (%d): 404" % missing, status == 404, status)

    # ------------------------------------------------------------------ validation and limits
    section("Validation and limits")
    for page in ("reports", "", "DEALS"):
        status, body = http_as(a["token"], "GET", "/saved-views?page=" + page)
        check("GET ?page=%s (not a list of the CRM): 400, Russian message" % (page or "<empty>"), refused(status, body), {"status": status, "body": body})
    status, body = http_as(a["token"], "GET", "/saved-views")
    check("GET without page: 400", status == 400, {"status": status, "body": body})
    status, body = create(a, P + "-bad-page", {"q": "x"}, page="reports")
    check("POST to an unknown list: 400, Russian message", refused(status, body), {"status": status, "body": body})

    long_name = P + "-" + "я" * 80
    for name, why in (("", "an empty name"), ("    ", "a name of spaces"), (None, "no name"), (12345, "a name that is not text"),
                      (long_name[:81], "a name of 81 characters")):
        body = {"page": "contacts", "payload": {"q": "x"}}
        if name is not None:
            body["name"] = name
        status, answer = http_as(a["token"], "POST", "/saved-views", body)
        check("POST with %s: 400, Russian message" % why, refused(status, answer), {"status": status, "body": answer})
    status, body = create(a, long_name[:80], {"q": "x"}, page="contacts")
    check("POST with a name of 80 characters (Cyrillic): 201", status == 201 and isinstance(body, dict) and body.get("name") == long_name[:80],
          {"status": status, "body": body})

    for payload, why in (([], "a list"), ("text", "a text"), (5, "a number"), (None, "null"), ({"q": "x" * 9000}, "over 8 KB")):
        status, body = create(a, P + "-bad-payload", payload, page="contacts")
        check("POST with the filters as %s: 400, Russian message" % why, refused(status, body), {"status": status, "body": body})
    status, body = http_as(a["token"], "POST", "/saved-views", {"page": "contacts", "name": P + "-no-payload"})
    check("POST without the filters: 400", refused(status, body), {"status": status, "body": body})
    status, body = create(a, P + "-big-ok", {"q": "ж" * 3500}, page="contacts")
    check("POST with filters of 7 KB: 201", status == 201, {"status": status, "body": body})
    status, body = create(a, P + "-bad-default", {"q": "x"}, page="contacts", is_default="yes")
    check("POST with is_default that is not true / false: 400, Russian message", refused(status, body), {"status": status, "body": body})
    for change, why in (({"name": ""}, "an empty name"), ({"name": long_name[:81]}, "a name of 81 characters"),
                        ({"payload": []}, "the filters as a list"), ({"payload": {"q": "x" * 9000}}, "filters over 8 KB"),
                        ({"is_default": "yes"}, "is_default that is not true / false")):
        status, body = patch(a, hot_id, change)
        check("PATCH with %s: 400, Russian message" % why, refused(status, body), {"status": status, "body": body})
    check("... and the set is as it was", before == sql("SELECT name, payload::text, is_default FROM saved_view WHERE id = %d" % hot_id))

    statuses = [create(a, "%s-limit-%02d" % (P, i), {"q": str(i)}, page="tasks")[0] for i in range(30)]
    count = int(scalar("SELECT count(*) FROM saved_view WHERE user_id = %d AND page = 'tasks'" % a["id"]))
    check("30 sets in one list are taken", statuses == [201] * 30 and count == 30, {"statuses": sorted(set(statuses)), "count": count})
    status, body = create(a, P + "-limit-31", {"q": "31"}, page="tasks")
    check("the 31st set of a list is refused (400, Russian message)", refused(status, body), {"status": status, "body": body})
    check("... the list keeps 30", int(scalar("SELECT count(*) FROM saved_view WHERE user_id = %d AND page = 'tasks'" % a["id"])) == 30)
    status, body = create(a, P + "-limit-other", {"q": "x"}, page="deals")
    check("... while another list of the user still takes a set", status == 201, {"status": status, "body": body})


if __name__ == "__main__":
    L.cleanup, L.leftovers = cleanup, leftovers
    L.main = main
    L.run()
