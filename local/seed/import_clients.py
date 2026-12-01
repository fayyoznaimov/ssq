#!/usr/bin/env python3
"""
Import the owner's real clients into the CRM from «Клиенты для CRM.xlsx» (sheets «Компании» and «Контакты»),
through the CRM's own HTTP API, so validation, the history and the audit journal are written as usual.

Runs on the server (Python 3.8+, standard library only: the xlsx is read with zipfile). Every request goes
through a small Node bridge inside the API container (`docker exec -i <container> node -e …`): it signs a
token {sub, tv} with the container's own JWT secret for the user who should be the author (exactly as
/root/crm2/seed/stage-api.js does), sends the request to the API on 127.0.0.1 and returns status and body.
Tokens and secrets never leave the container; this script prints counts, never phones, e-mails or names.

  python3 import_clients.py --db crm_staging --dry-run              # the plan, nothing is written
  python3 import_clients.py --db crm_staging                        # import
  python3 import_clients.py --db crm_staging --verify               # check through the API (read only)
  python3 import_clients.py --db parisahon --dry-run
  python3 import_clients.py --db parisahon --i-have-a-backup        # production: only with a fresh backup

What it does (idempotent: a second run creates nothing):
 1. staff: every name of the column «Менеджер» -> an employee, role agent, group «Отдел продаж», rights of the
    mock agent with group scope (user 202); e-mail <surname>.<name>@parisahome.invalid (a reserved domain: nothing
    can reach anyone), a random password written ONLY to <users-dir>/real-staff-<db>.txt (dir 700, file 600).
    Matched by e-mail.
 2. custom fields: company and contact fields the data needs (text, not required); matched by name + target.
 3. companies: POST /companies AS THE COMPANY'S MANAGER (company visibility goes by created_by), with the
    requisites, the custom fields and the contacts of the company (users[]). A company whose name exists
    (case-insensitive, trimmed) is skipped; if this import made it (its author is one of the import's staff),
    its missing contacts are added (POST /users), matched by name or phone.
    A phone or e-mail the API refuses (format, taken by another contact, twice in one company) is moved into
    the contact's «Телефон 2» / «Почта 2» (or «Личное» when that is taken) and the request is repeated.
"""

import argparse
import json
import os
import re
import secrets
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET

DATABASES = {'parisahon': 'crm2-app', 'crm_staging': 'crm2-staging'}

COMPANY_SHEET = 'Компании'
CONTACT_SHEET = 'Контакты'

GROUP_NAME = 'Отдел продаж'
EMAIL_DOMAIN = 'parisahome.invalid'

# column of «Компании» -> company custom field (target company); None: not a field
COMPANY_FIELDS = [
    ('Страна', 'Страна'),
    ('Город', 'Город'),
    ('Код клиента', 'Код клиента 1С'),
    ('Юридическое название', 'Юридическое название'),
    ('Фактический адрес', 'Фактический адрес'),
    ('Сайт', 'Сайт'),
    ('Источник клиента', 'Источник клиента'),
    ('Дата первого заказа', 'Дата первого заказа'),
    ('Повторный клиент', 'Повторный клиент'),
    ('Каналы сбыта', 'Каналы сбыта'),
    ('Среднемесячный объём', 'Среднемесячный объём'),
    ('Частота заказов', 'Частота заказов'),
    ('Предпочитаемые цвета', 'Предпочитаемые цвета'),
    ('Размеры', 'Размеры'),
    ('Упаковка', 'Упаковка'),
]
COMPANY_REQUIRED_COLUMNS = ['Название', 'Менеджер', 'Руководитель (Ф.И.О.)', 'Юридический адрес', 'ИНН'] + [c for c, _ in COMPANY_FIELDS]

# column of «Контакты» -> contact custom field (target user)
CONTACT_FIELDS = [
    ('Должность', 'Должность'),
    ('Telegram', 'Telegram'),
    ('Телефон 2', 'Телефон 2'),
    ('Почта 2', 'Почта 2'),
    ('Дата рождения', 'Дата рождения'),
    ('Личное', 'Личное'),
]
CONTACT_REQUIRED_COLUMNS = ['Компания', 'Имя', 'Телефон', 'Почта'] + [c for c, _ in CONTACT_FIELDS]

PHONE2, EMAIL2, PERSONAL = 'Телефон 2', 'Почта 2', 'Личное'

# helper/validators.ts PHONE_PATTERN
PHONE_PATTERN = re.compile(r'^\+?(?:[\s\-().]*\d){5,15}[\s\-().]*$')

TRANSLIT = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh', 'з': 'z', 'и': 'i',
    'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't',
    'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch', 'ъ': '', 'ы': 'y', 'ь': '',
    'э': 'e', 'ю': 'yu', 'я': 'ya', 'ў': 'o', 'қ': 'q', 'ғ': 'g', 'ҳ': 'h',
}


def permissions(scope):
    """The rights of the mock agent: group (user 202) or own (user 203) scope; create 3, delete/export 0."""
    level = 2 if scope == 'group' else 1
    entity = {'view': level, 'create': 3, 'update': level, 'delete': 0, 'export': 0}
    return {
        'deal': dict(entity), 'company': dict(entity), 'contact': dict(entity),
        'task': {'update': level, 'delete': 1 if level == 2 else 0},
        'mail': True, 'file': True,
    }


# ------------------------------------------------------------------------------------------------ helpers

def text(value):
    if value is None:
        return ''
    return re.sub(r'\s+', ' ', str(value)).strip()


def norm(value):
    return text(value).lower()


def phone_key(value):
    digits = re.sub(r'\D', '', str(value or ''))
    return digits[-9:] if len(digits) >= 9 else None


def translit(word):
    return ''.join(TRANSLIT.get(ch, ch) for ch in word.lower())


def staff_identity(manager):
    """«Аминов Тимур» -> ('Тимур Аминов', 'aminov.timur@parisahome.invalid'): CRM names staff «Имя Фамилия»."""
    words = text(manager).split(' ')
    username = ' '.join(reversed(words)) if len(words) == 2 else text(manager)
    local = '.'.join(re.sub(r'[^a-z0-9]', '', translit(w)) for w in words if w)
    return username, f'{local}@{EMAIL_DOMAIN}'


def scrub(message):
    """An API message without personal data: e-mails, numbers, quoted names and «…: name (№id)» go."""
    if isinstance(message, list):
        return '; '.join(scrub(m) for m in message)[:300]
    msg = str(message)
    msg = re.sub(r'[^\s@]+@[^\s@]+', '<email>', msg)
    msg = re.sub(r':\s[^:(]*\(№', ': … (№', msg)
    msg = re.sub(r'«[^»]*»', '«…»', msg)
    msg = re.sub(r'\+?\d[\d\s\-()]{4,}\d', '<number>', msg)
    return msg[:300]


def api_message(res):
    body = res.get('json')
    if isinstance(body, dict) and 'message' in body:
        return body['message']
    return res.get('error') or res.get('text') or ''


# ------------------------------------------------------------------------------------------------ xlsx

NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'


def _q(tag):
    return '{%s}%s' % (NS_MAIN, tag)


def _string_item(si):
    """Text of a shared string / inline string (plain or rich text; phonetic runs are not text)."""
    parts = []
    for child in si:
        if child.tag == _q('t'):
            parts.append(child.text or '')
        elif child.tag == _q('r'):
            for t in child.iter(_q('t')):
                parts.append(t.text or '')
    return ''.join(parts)


def _col_index(ref):
    letters = re.match(r'[A-Z]+', ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_xlsx(path):
    """{sheet name: [row, ...]} with every value a string or None. Standard library only."""
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        shared = []
        if 'xl/sharedStrings.xml' in names:
            root = ET.fromstring(z.read('xl/sharedStrings.xml'))
            shared = [_string_item(si) for si in root.findall(_q('si'))]
        rels = {}
        rel_root = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
        for rel in rel_root.findall('{%s}Relationship' % NS_PKG):
            target = rel.get('Target')
            target = target.lstrip('/') if target.startswith('/') else 'xl/' + target
            rels[rel.get('Id')] = target
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        sheets = {}
        for sheet in wb.find(_q('sheets')).findall(_q('sheet')):
            target = rels[sheet.get('{%s}id' % NS_REL)]
            root = ET.fromstring(z.read(target))
            rows = []
            for row in root.iter(_q('row')):
                values = {}
                for c in row.findall(_q('c')):
                    kind = c.get('t')
                    v = c.find(_q('v'))
                    if kind == 's':
                        value = shared[int(v.text)] if v is not None and v.text is not None else None
                    elif kind == 'inlineStr':
                        is_ = c.find(_q('is'))
                        value = _string_item(is_) if is_ is not None else None
                    elif kind == 'b':
                        value = None if v is None else ('Да' if v.text == '1' else 'Нет')
                    else:
                        value = None if v is None else v.text
                        if value is not None and kind not in ('str', 'e'):
                            try:
                                f = float(value)
                                value = str(int(f)) if f.is_integer() else value
                            except ValueError:
                                pass
                    ref = c.get('r')
                    idx = _col_index(ref) if ref else len(values)
                    values[idx] = value
                width = max(values) + 1 if values else 0
                rows.append([values.get(i) for i in range(width)])
            sheets[sheet.get('name')] = rows
        return sheets


def table(sheets, name, required):
    if name not in sheets:
        sys.exit(f'the workbook has no sheet «{name}»')
    rows = sheets[name]
    header = [text(h) for h in rows[0]]
    missing = [c for c in required if c not in header]
    if missing:
        sys.exit(f'sheet «{name}» has no column(s): {", ".join(missing)}')
    out = []
    for i, row in enumerate(rows[1:], start=2):
        record = {h: text(row[j]) if j < len(row) else '' for j, h in enumerate(header) if h}
        if any(record.values()):
            record['_row'] = i
            out.append(record)
    return out


# ------------------------------------------------------------------------------------------------ API bridge

BRIDGE_JS = r"""
const { Client } = require('/app/node_modules/pg');
const jwt = require('/app/node_modules/jsonwebtoken');
const readline = require('readline');
const env = process.env;
const want = process.argv[1];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
if (!want || env.POSTGRES_DATABASE !== want) {
  out({ fatal: `this container works on "${env.POSTGRES_DATABASE}", not "${want}": refusing` });
  process.exit(2);
}
const BASE = `http://127.0.0.1:${env.APP_PORT || 3000}/api/v1`;
let db;
const tokens = new Map();
async function token(id) {
  if (tokens.has(id)) return tokens.get(id);
  if (!db) {
    db = new Client({ host: env.POSTGRES_HOST, port: Number(env.POSTGRES_PORT), user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DATABASE });
    await db.connect();
  }
  const row = (await db.query(
    `SELECT id, token_version FROM "user" WHERE id = $1 AND deleted_at IS NULL AND role <> 'ctr_agent'`, [id])).rows[0];
  if (!row) throw new Error(`no active staff user ${id}`);
  const t = jwt.sign({ sub: row.id, tv: Number(row.token_version ?? 0) }, env.JWT_SECRET, { expiresIn: '2h' });
  tokens.set(id, t);
  return t;
}
(async () => {
  out({ ready: true, db: env.POSTGRES_DATABASE });
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const req = JSON.parse(line);
      const headers = {};
      if (req.as !== null && req.as !== undefined) headers.Authorization = `Bearer ${await token(Number(req.as))}`;
      let body;
      if (req.body !== undefined && req.body !== null) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(req.body);
      }
      const res = await fetch(BASE + req.path, { method: req.method, headers, body });
      const raw = await res.text();
      let json = null;
      try { json = JSON.parse(raw); } catch (e) { /* not JSON */ }
      out({ status: res.status, json, text: json === null ? raw.slice(0, 1000) : undefined });
    } catch (e) {
      out({ status: 0, error: String((e && e.message) || e) });
    }
  }
  if (db) await db.end();
})();
"""


class Api:
    def __init__(self, container, database):
        self.calls = 0
        self.proc = subprocess.Popen(
            ['docker', 'exec', '-i', container, 'node', '-e', BRIDGE_JS, database],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf-8', bufsize=1)
        hello = self._read()
        if not hello.get('ready'):
            sys.exit(f'API bridge: {hello.get("fatal") or hello}')
        if hello.get('db') != database:
            sys.exit('API bridge: wrong database')

    def _read(self):
        line = self.proc.stdout.readline()
        if not line:
            sys.exit('API bridge stopped (docker exec failed?)')
        return json.loads(line)

    def call(self, who, method, path, body=None):
        self.calls += 1
        self.proc.stdin.write(json.dumps({'as': who, 'method': method, 'path': path, 'body': body}, ensure_ascii=False) + '\n')
        self.proc.stdin.flush()
        return self._read()

    def get(self, who, path):
        res = self.call(who, 'GET', path)
        if res['status'] != 200:
            sys.exit(f'GET {path.split("?")[0]} as user {who}: {res["status"]} {scrub(api_message(res))}')
        return res['json']

    def list_all(self, who, path):
        """Every row of a paged list ({data, count})."""
        rows, seen, skip = [], set(), 0
        sep = '&' if '?' in path else '?'
        while True:
            page = self.get(who, f'{path}{sep}limit=1000&skip={skip}')
            data = page.get('data') or []
            new = [r for r in data if r.get('id') not in seen]
            for r in new:
                seen.add(r.get('id'))
            rows.extend(new)
            if not new or len(rows) >= int(page.get('count') or 0):
                return rows
            skip += len(data)

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=20)
        except Exception:
            self.proc.kill()


ADMIN = 1


# ------------------------------------------------------------------------------------------------ the data

class Contact:
    def __init__(self, row):
        self.row = row['_row']
        self.username = row['Имя']
        self.phone = row['Телефон'] or None
        self.email = row['Почта'].lower() or None
        self.fields = {field: row[col] for col, field in CONTACT_FIELDS if row.get(col)}
        self.moves = []  # (field, reason) of the values moved because the API refused them

    def move(self, which, reason):
        """The phone / e-mail the API refuses goes to «Телефон 2» / «Почта 2», or to «Личное» when that is taken."""
        value = self.phone if which == 'phone' else self.email
        if not value:
            return False
        if which == 'phone':
            self.phone = None
        else:
            self.email = None
        second = PHONE2 if which == 'phone' else EMAIL2
        if not self.fields.get(second):
            self.fields[second] = value
        else:
            label = 'Телефон' if which == 'phone' else 'Почта'
            note = f'{label}: {value}'
            self.fields[PERSONAL] = f'{self.fields[PERSONAL]}; {note}' if self.fields.get(PERSONAL) else note
        self.moves.append((which, reason))
        return True

    def payload(self, field_ids):
        body = {'username': self.username}
        if self.phone:
            body['phone'] = self.phone
        if self.email:
            body['email'] = self.email
        body['fillers'] = [{'filler_id': field_ids[('user', f)], 'value': v} for f, v in self.fields.items() if v]
        return body


class Company:
    def __init__(self, row):
        self.row = row['_row']
        self.name = row['Название']
        self.manager = row['Менеджер']
        self.inn = row.get('ИНН') or None
        self.director = row.get('Руководитель (Ф.И.О.)') or None
        self.legal_address = row.get('Юридический адрес') or None
        self.fields = {field: row[col] for col, field in COMPANY_FIELDS if row.get(col)}
        self.other = row.get('Прочее') or ''
        self.contacts = []

    def payload(self, field_ids):
        body = {
            'name': self.name,
            'is_old': True,
            'fillers': [{'filler_id': field_ids[('company', f)], 'value': v} for f, v in self.fields.items() if v],
            'users': [c.payload(field_ids) for c in self.contacts],
        }
        if self.inn:
            body['inn'] = self.inn
        if self.director:
            body['director'] = self.director
        if self.legal_address:
            body['legal_address'] = self.legal_address
        return body


def load(path):
    sheets = read_xlsx(path)
    companies = [Company(r) for r in table(sheets, COMPANY_SHEET, COMPANY_REQUIRED_COLUMNS)]
    by_name = {}
    for c in companies:
        if not c.name or not c.manager:
            sys.exit(f'«{COMPANY_SHEET}», row {c.row}: no name or no manager')
        if norm(c.name) in by_name:
            sys.exit(f'«{COMPANY_SHEET}», row {c.row}: the same name as row {by_name[norm(c.name)].row}')
        by_name[norm(c.name)] = c
    for r in table(sheets, CONTACT_SHEET, CONTACT_REQUIRED_COLUMNS):
        company = by_name.get(norm(r['Компания']))
        if not company:
            sys.exit(f'«{CONTACT_SHEET}», row {r["_row"]}: its company is not on the sheet «{COMPANY_SHEET}»')
        if not r['Имя']:
            sys.exit(f'«{CONTACT_SHEET}», row {r["_row"]}: no name')
        company.contacts.append(Contact(r))
    for c in companies:
        for field, value in list(c.fields.items()) + [(None, c.director or ''), (None, c.inn or '')]:
            if len(value) > 255:
                sys.exit(f'«{COMPANY_SHEET}», row {c.row}: a value longer than 255 characters ({field or "requisite"})')
        for k in c.contacts:
            for field, value in k.fields.items():
                if len(value) > 255:
                    sys.exit(f'«{CONTACT_SHEET}», row {k.row}: «{field}» is longer than 255 characters')
    return companies


# ------------------------------------------------------------------------------------------------ diagnosis

def diagnose(api, res, contacts, single=False):
    """Which contact's phone / e-mail the API refused: [(index, 'phone'|'email', reason)], [] if not that."""
    messages = api_message(res)
    messages = messages if isinstance(messages, list) else [messages]
    fixes = []
    for m in messages:
        m = str(m)
        hit = re.match(r'^users\.(\d+)\.(.*)$', m, re.S)
        idx, rest = (int(hit.group(1)), hit.group(2)) if hit else (0 if single else None, m)
        low = rest.lower().strip()
        # class-validator: CompanyContactDto / CreateUserDto (users.N.<message> for the contacts of a company)
        if idx is not None and ('неверный формат почты' in low or low.startswith('email must')):
            fixes.append((idx, 'email', 'format'))
            continue
        if idx is not None and (low.startswith('телефон:') or low.startswith('phone must')):
            fixes.append((idx, 'phone', 'format'))
            continue
        two = re.search(r'Два контакта с одной почтой: (\S+)', m)
        if two:
            same = [i for i, c in enumerate(contacts) if c.email and c.email == two.group(1).strip().lower()]
            if len(same) > 1:
                fixes.append((same[-1], 'email', 'twice in the company'))
            continue
        two = re.search(r'Два контакта с одним телефоном: (.+)$', m)
        if two:
            key = phone_key(two.group(1))
            same = [i for i, c in enumerate(contacts) if c.phone and phone_key(c.phone) == key]
            if len(same) > 1:
                fixes.append((same[-1], 'phone', 'twice in the company'))
            continue
        taken = re.search(r'(?:Контакт с почтой|Почта) (\S+) уже', m)
        if taken:
            same = [i for i, c in enumerate(contacts) if c.email and c.email == taken.group(1).strip().lower()]
            if same:
                fixes.append((same[0], 'email', 'taken'))
            continue
        taken = re.search(r'Контакт с таким телефоном уже есть.*\(№(\d+)\)', m)
        if taken:
            other = api.call(ADMIN, 'GET', f'/users/{taken.group(1)}')
            key = phone_key((other.get('json') or {}).get('phone')) if other['status'] == 200 else None
            same = [i for i, c in enumerate(contacts) if c.phone and phone_key(c.phone) == key] if key else []
            if same:
                fixes.append((same[0], 'phone', 'taken'))
            continue
    return [f for f in fixes if f[0] < len(contacts)]


def send_with_moves(api, who, method, path, contacts, make_body, single=False):
    """POST; while the API refuses a contact's phone / e-mail, move that value and repeat."""
    for _ in range(2 * len(contacts) + 2):
        res = api.call(who, method, path, make_body())
        if 200 <= res['status'] < 300 or res['status'] not in (400, 409):
            return res
        fixes = diagnose(api, res, contacts, single)
        moved = False
        for idx, which, reason in fixes:
            moved = contacts[idx].move(which, reason) or moved
        if not moved:
            return res
    return res


# ------------------------------------------------------------------------------------------------ run

def main():
    p = argparse.ArgumentParser(description='Import the real clients from the xlsx through the CRM API.')
    p.add_argument('--db', required=True, choices=sorted(DATABASES), help='parisahon (production) or crm_staging')
    p.add_argument('--xlsx', default='/root/crm2/seed/clients.xlsx')
    p.add_argument('--container', help='the API container (default: crm2-app for parisahon, crm2-staging for crm_staging)')
    p.add_argument('--users-dir', default='/root/crm2/seed', help='where real-staff-<db>.txt is written')
    p.add_argument('--scope', choices=['group', 'own'], default='group',
                   help='rights of NEW staff: group (as mock agent 202: they see the companies of the whole group) '
                        'or own (as 203: each sees only his companies)')
    p.add_argument('--dry-run', action='store_true', help='print the plan, write nothing')
    p.add_argument('--verify', action='store_true', help='check the imported data through the API, write nothing')
    p.add_argument('--i-have-a-backup', action='store_true', help='required for a real run on parisahon')
    p.add_argument('--show-names', action='store_true', help='print company names of skipped / failed rows')
    args = p.parse_args()

    if args.db == 'parisahon' and not (args.dry_run or args.verify) and not args.i_have_a_backup:
        sys.exit('production: run --dry-run first, make a backup, then add --i-have-a-backup')

    companies = load(args.xlsx)
    contacts_total = sum(len(c.contacts) for c in companies)
    managers = []
    for c in companies:
        if c.manager not in managers:
            managers.append(c.manager)
    print(f'xlsx: {len(companies)} companies, {contacts_total} contacts, {len(managers)} managers '
          f'({", ".join(f"{sum(1 for c in companies if c.manager == m)}" for m in managers)} companies each)')
    others = sum(1 for c in companies if c.other)
    if others:
        print(f'WARNING: «Прочее» is filled in {others} companies: it has no field and is not imported')

    api = Api(args.container or DATABASES[args.db], args.db)
    try:
        health = api.call(None, 'GET', '/health')
        if health['status'] != 200:
            sys.exit(f'API health: {health["status"]}')
        if args.verify:
            return verify(api, companies, managers, args)
        return run(api, companies, managers, args)
    finally:
        api.close()


def find_state(api, managers):
    staff = api.get(ADMIN, '/users/staff')['data']
    by_email = {norm(u.get('email')): u for u in staff if u.get('email')}
    plan_staff = []
    for m in managers:
        username, email = staff_identity(m)
        plan_staff.append({'manager': m, 'username': username, 'email': email, 'user': by_email.get(email)})
    groups = api.get(ADMIN, '/groups')
    group = next((g for g in groups if norm(g.get('name')) == norm(GROUP_NAME)), None)
    fillers = api.get(ADMIN, '/fillers')
    return staff, plan_staff, group, fillers


def run(api, companies, managers, args):
    dry = args.dry_run
    report = {'errors': []}
    staff, plan_staff, group, fillers = find_state(api, managers)

    # ---- custom fields
    wanted = [('company', f) for _, f in COMPANY_FIELDS] + [('user', f) for _, f in CONTACT_FIELDS]
    field_ids, to_create = {}, []
    for target, field in wanted:
        hit = next((f for f in fillers.get(target, []) if norm(f['field']) == norm(field)), None)
        if hit:
            field_ids[(target, field)] = hit['id']
        else:
            to_create.append((target, field))
    wanted_names = {(t, norm(n)) for t, n in wanted}
    required = [f for t in ('company', 'user') for f in fillers.get(t, [])
                if f.get('is_required') and (t, norm(f['field'])) not in wanted_names]
    if required:
        sys.exit('required custom fields the xlsx does not fill: ' + ', '.join(f'{f["target"]}.{f["field"]}' for f in required))

    # ---- what exists
    existing = api.list_all(ADMIN, '/companies')
    existing_by_name = {}
    for e in existing:
        existing_by_name.setdefault(norm(e.get('name')), e)
    staff_ids = {s['user']['id'] for s in plan_staff if s['user']}

    new_companies = [c for c in companies if norm(c.name) not in existing_by_name]
    old_companies = [c for c in companies if norm(c.name) in existing_by_name]
    mine = [c for c in old_companies if (existing_by_name[norm(c.name)].get('created_by') or {}).get('id') in staff_ids]

    print(f'\nplan on {args.db}{" (dry run: nothing is written)" if dry else ""}:')
    print(f'  group «{GROUP_NAME}»: {"exists (#%s)" % group["id"] if group else "create"}')
    for s in plan_staff:
        u = s['user']
        state = f'exists (#{u["id"]}, role {u.get("role")}, group {(u.get("group") or {}).get("id")})' if u else f'create, role agent, scope {args.scope}'
        print(f'  staff {s["email"]}: {state}; companies in xlsx: {sum(1 for c in companies if c.manager == s["manager"])}')
    print(f'  custom fields: {len(field_ids)} exist, {len(to_create)} to create '
          f'(company {sum(1 for t, _ in to_create if t == "company")}, contact {sum(1 for t, _ in to_create if t == "user")})')
    print(f'  companies: {len(new_companies)} to create with {sum(len(c.contacts) for c in new_companies)} contacts; '
          f'{len(old_companies)} exist already (skipped; {len(mine)} of them made by this import: missing contacts are added)')
    for c in old_companies:
        if c not in mine:
            e = existing_by_name[norm(c.name)]
            print(f'    skip: xlsx row {c.row} -> company #{e["id"]}' + (f' «{c.name}»' if args.show_names else ''))

    if dry:
        predict(api, companies, new_companies, staff)
        print(f'\n(dry run: {api.calls} read-only API requests, nothing written)')
        return 0

    # ---- group
    if not group:
        res = api.call(ADMIN, 'POST', '/groups', {'name': GROUP_NAME})
        if res['status'] not in (200, 201):
            sys.exit(f'POST /groups: {res["status"]} {scrub(api_message(res))}')
        group = res['json']
        report['group'] = 'created'
    else:
        report['group'] = 'existing'

    # ---- staff
    report['staff_created'] = report['staff_existing'] = 0
    pw_path = os.path.join(args.users_dir, f'real-staff-{args.db}.txt')
    for s in plan_staff:
        if s['user']:
            report['staff_existing'] += 1
            continue
        password = secrets.token_urlsafe(15)
        body = {'role': 'agent', 'username': s['username'], 'email': s['email'], 'password': password,
                'group_id': group['id'], 'permissions': permissions(args.scope)}
        res = api.call(ADMIN, 'POST', '/users', body)
        if res['status'] not in (200, 201):
            sys.exit(f'POST /users (staff {s["email"]}): {res["status"]} {scrub(api_message(res))}')
        s['user'] = res['json']
        save_password(pw_path, args.db, s['username'], s['email'], password)
        report['staff_created'] += 1
    manager_id = {s['manager']: s['user']['id'] for s in plan_staff}
    staff_ids = set(manager_id.values())

    # ---- custom fields
    report['fields_created'] = 0
    report['fields_existing'] = len(field_ids)
    for target, field in to_create:
        res = api.call(ADMIN, 'POST', '/fillers', {'target': target, 'field': field, 'is_required': False})
        if res['status'] not in (200, 201):
            sys.exit(f'POST /fillers ({target}): {res["status"]} {scrub(api_message(res))}')
        field_ids[(target, field)] = res['json']['id']
        report['fields_created'] += 1

    # ---- companies
    report.update(companies_created=0, companies_skipped=0, companies_failed=0, contacts_created=0,
                  contacts_added=0, contacts_existing=0)
    for c in companies:
        who = manager_id[c.manager]
        e = existing_by_name.get(norm(c.name))
        if e:
            report['companies_skipped'] += 1
            if (e.get('created_by') or {}).get('id') in staff_ids:
                add_missing_contacts(api, c, e['id'], who, field_ids, report, args)
            continue
        res = send_with_moves(api, who, 'POST', '/companies', c.contacts, lambda: c.payload(field_ids))
        if res['status'] in (200, 201):
            report['companies_created'] += 1
            report['contacts_created'] += len(c.contacts)
        else:
            report['companies_failed'] += 1
            report['errors'].append(f'xlsx row {c.row}' + (f' «{c.name}»' if args.show_names else '') +
                                    f': POST /companies {res["status"]} {scrub(api_message(res))}')

    print_report(report, companies, pw_path)
    return 1 if report['errors'] else 0


def add_missing_contacts(api, company, company_id, who, field_ids, report, args):
    card = api.get(ADMIN, f'/companies/{company_id}')
    names = {norm(u.get('username')) for u in card.get('users') or []}
    keys = {phone_key(u.get('phone')) for u in card.get('users') or []} - {None}
    for k in company.contacts:
        if norm(k.username) in names or (phone_key(k.phone) and phone_key(k.phone) in keys):
            report['contacts_existing'] += 1
            continue

        def body():
            b = k.payload(field_ids)
            b.update(role='ctr_agent', company_id=company_id)
            return b

        res = send_with_moves(api, who, 'POST', '/users', [k], body, single=True)
        if res['status'] in (200, 201):
            report['contacts_added'] += 1
            names.add(norm(k.username))
        else:
            report['errors'].append(f'xlsx contact row {k.row}' + (f' («{company.name}»)' if args.show_names else '') +
                                    f': POST /users {res["status"]} {scrub(api_message(res))}')


def save_password(path, db, username, email, password):
    folder = os.path.dirname(path)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    os.chmod(folder, 0o700)
    new = not os.path.exists(path)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'a', encoding='utf-8') as f:
        if new:
            f.write(f'# CRM {db}: staff made by import_clients.py. The e-mails are placeholders (.invalid):\n'
                    f'# set the real e-mail and a new password in the CRM (Настройки -> Пользователи).\n'
                    f'# username\te-mail (login)\tpassword\n')
        f.write(f'{username}\t{email}\t{password}\n')


def predict(api, companies, new_companies, staff):
    """Dry run: which phones / e-mails the API would refuse (format, taken, twice in a company), counts only."""
    contacts = api.list_all(ADMIN, '/contacts?role=ctr_agent')
    taken_keys = {phone_key(u.get('phone')) for u in contacts} - {None}
    taken_emails = {norm(u.get('email')) for u in contacts + staff if u.get('email')}
    counts = {}
    for c in new_companies:
        seen_e, seen_p = set(), set()
        for k in c.contacts:
            if k.phone:
                key = phone_key(k.phone)
                reason = ('format' if not PHONE_PATTERN.match(k.phone) else 'taken' if key in taken_keys
                          else 'twice in the company' if key in seen_p else None)
                if reason:
                    counts[('phone', reason)] = counts.get(('phone', reason), 0) + 1
                seen_p.add(key)
            if k.email:
                reason = ('format' if not re.match(r'^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$', k.email) else 'taken'
                          if k.email in taken_emails else 'twice in the company' if k.email in seen_e else None)
                if reason:
                    counts[('email', reason)] = counts.get(('email', reason), 0) + 1
                seen_e.add(k.email)
    print('  expected moves (the API will refuse these values; they go to «Телефон 2»/«Почта 2»/«Личное»): ' +
          (', '.join(f'{w} {r} {n}' for (w, r), n in sorted(counts.items())) or 'none'))


def print_report(report, companies, pw_path):
    moves = {}
    for c in companies:
        for k in c.contacts:
            for which, reason in k.moves:
                moves[(which, reason)] = moves.get((which, reason), 0) + 1
    print('\nreport:')
    print(f'  group «{GROUP_NAME}»: {report["group"]}')
    print(f'  staff: created {report["staff_created"]}, existing {report["staff_existing"]}'
          + (f' (passwords: {pw_path}, chmod 600)' if report['staff_created'] else ''))
    print(f'  custom fields: created {report["fields_created"]}, existing {report["fields_existing"]}')
    print(f'  companies: created {report["companies_created"]}, skipped (name exists) {report["companies_skipped"]}, '
          f'failed {report["companies_failed"]}')
    print(f'  contacts: created with companies {report["contacts_created"]}, added to existing companies '
          f'{report["contacts_added"]}, existing {report["contacts_existing"]}')
    print('  values moved because the API refused them: ' +
          (', '.join(f'{w} {r} {n}' for (w, r), n in sorted(moves.items())) or 'none'))
    print(f'  API errors: {len(report["errors"])}')
    for e in report['errors']:
        print(f'    {e}')


# ------------------------------------------------------------------------------------------------ verify

def verify(api, companies, managers, args):
    """Read only: each manager's list, the cards, the admin's list and the search by phone. Counts only."""
    staff, plan_staff, group, fillers = find_state(api, managers)
    fails = []
    ids = {s['manager']: (s['user'] or {}).get('id') for s in plan_staff}
    if not all(ids.values()) or not group:
        sys.exit('verify: the staff or the group are not there (run the import first)')
    field_ids = {}
    for target in ('company', 'user'):
        for f in fillers.get(target, []):
            field_ids[(target, norm(f['field']))] = f['id']
    admin_list = api.list_all(ADMIN, '/companies')
    by_name = {norm(e['name']): e for e in admin_list}
    imported = [by_name.get(norm(c.name)) for c in companies]
    missing = sum(1 for e in imported if not e)
    imported_ids = {e['id'] for e in imported if e}
    print(f'admin: GET /companies -> {len(admin_list)} companies; of the xlsx {len(imported_ids)} found, {missing} missing; '
          f'other (mock / earlier) {len(admin_list) - len(imported_ids)}')
    if missing:
        fails.append(f'{missing} companies of the xlsx are not in the CRM')

    group_members = {u['id'] for u in staff if (u.get('group') or {}).get('id') == group['id']}
    for s in plan_staff:
        uid = s['user']['id']
        access = api.get(uid, '/auth/access')
        scope = access['scopes']['company']['view']
        visible = {r['id'] for r in api.list_all(uid, '/companies')}
        his = {by_name[norm(c.name)]['id'] for c in companies if c.manager == s['manager'] and by_name.get(norm(c.name))}
        authored = {e['id'] for e in admin_list if (e.get('created_by') or {}).get('id') == uid}
        if scope == 'own':
            expected = his
        elif scope == 'group':
            expected = {e['id'] for e in admin_list if (e.get('created_by') or {}).get('id') in group_members}
        else:
            expected = {e['id'] for e in admin_list}
        excel = sum(1 for c in companies if c.manager == s['manager'])
        ok = visible == expected and authored == his and len(his) == excel
        print(f'user #{uid} ({s["email"]}): scope {scope}; GET /companies -> {len(visible)} (expected {len(expected)}); '
              f'his own (author) {len(authored)}, xlsx {excel}; foreign/mock visible {len(visible - imported_ids)} '
              f'-> {"ok" if ok else "FAIL"}')
        if not ok:
            fails.append(f'user #{uid}: visible {len(visible)} vs {len(expected)}, author {len(authored)} vs xlsx {excel}')

    cards_ok = 0
    for c in companies:
        e = by_name.get(norm(c.name))
        if not e:
            continue
        uid = ids[c.manager]
        res = api.call(uid, 'GET', f'/companies/{e["id"]}')
        card = res.get('json') or {}
        want_fields = len([v for v in c.fields.values() if v])
        got_fields = len([f for f in card.get('fillers') or [] if f.get('value')])
        want_contacts = len(c.contacts)
        got_contacts = len(card.get('users') or [])
        author = (card.get('created_by') or {}).get('id')
        reqs = (card.get('director') or None) == (c.director or None) and (card.get('legal_address') or None) == (c.legal_address or None)
        if res['status'] == 200 and got_fields >= want_fields and got_contacts >= want_contacts and author == uid and reqs:
            cards_ok += 1
        else:
            fails.append(f'xlsx row {c.row} -> #{e["id"]}: card {res["status"]}, fields {got_fields}/{want_fields}, '
                         f'contacts {got_contacts}/{want_contacts}, author ok {author == uid}, requisites ok {reqs}')
    print(f'cards (GET /companies/:id as the manager): {cards_ok} of {len(imported_ids)} have their contacts, fields, '
          f'requisites and author')

    # search by phone: one company per manager, as the admin and as the manager
    searched = found = 0
    for m in managers:
        c = next((c for c in companies if c.manager == m and by_name.get(norm(c.name)) and any(k.phone for k in c.contacts)), None)
        if not c:
            continue
        phone = next(k.phone for k in c.contacts if k.phone)
        target = by_name[norm(c.name)]['id']
        for who in (ADMIN, ids[m]):
            searched += 1
            hits = api.get(who, '/companies?q=' + re.sub(r'\D', '', phone)).get('data') or []
            if any(h.get('id') == target for h in hits):
                found += 1
            else:
                fails.append(f'search by a contact phone of xlsx row {c.row} as user #{who}: not found')
    print(f'search by phone (GET /companies?q=<digits>): {found} of {searched} searches found the company')

    print('\nverify: ' + ('all ok' if not fails else f'{len(fails)} problem(s)'))
    for f in fails:
        print(f'  {f}')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
