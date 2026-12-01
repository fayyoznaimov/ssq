// The check after remove_mock.py on STAGING: the pages' endpoints of the CRM as the admin and as every real
// manager (the staff outside the mock ranges), without passwords (token {sub, tv} made with the stand's JWT secret,
// like stage-api.js). Only GET requests; prints statuses and counts, no names, phones or tokens.
//   docker exec -i crm2-staging node - < /root/crm2/seed/check_real_api.js
const { Client } = require('/app/node_modules/pg');
const jwt = require('/app/node_modules/jsonwebtoken');

const env = process.env;
const BASE = `http://127.0.0.1:${env.APP_PORT || 3000}/api/v1`;
if (env.POSTGRES_DATABASE !== 'crm_staging') {
  console.error(`check_real_api: this container works on "${env.POSTGRES_DATABASE}", not crm_staging: refusing`);
  process.exit(2);
}
const db = new Client({ host: env.POSTGRES_HOST, port: Number(env.POSTGRES_PORT), user: env.POSTGRES_USER,
  password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DATABASE });
const sql = async (text, params = []) => (await db.query(text, params)).rows;

const tokens = new Map();
async function call(who, route) {
  if (!tokens.has(who)) {
    const [u] = await sql('SELECT id, token_version FROM "user" WHERE id = $1 AND deleted_at IS NULL', [who]);
    tokens.set(who, jwt.sign({ sub: u.id, tv: Number(u.token_version ?? 0) }, env.JWT_SECRET, { expiresIn: '1h' }));
  }
  const res = await fetch(BASE + route, { headers: { Authorization: `Bearer ${tokens.get(who)}` } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
const sizeOf = (j) => (Array.isArray(j) ? j.length : j && typeof j === 'object'
  ? (typeof j.count === 'number' ? j.count : typeof j.total === 'number' ? j.total : Array.isArray(j.data) ? j.data.length : null) : null);
const listOf = (j) => (Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : []);

let total = 0;
let bad = 0;
const fails = [];
async function check(who, route, expect = {}) {
  const res = await call(who, route);
  total++;
  const want = expect.status ?? 200;
  let note = '';
  if (res.status === 500 || (res.status > 500 && !expect.any)) note = `5xx: ${res.status} ${res.text.slice(0, 160)}`;
  else if (expect.any) note = '';
  else if (res.status !== want) note = `status ${res.status}, expected ${want}`;
  else if (expect.count !== undefined && sizeOf(res.json) !== expect.count) note = `count ${sizeOf(res.json)}, expected ${expect.count}`;
  else if (expect.check) note = expect.check(res.json) || '';
  if (expect.any) console.log(`user ${who} GET ${route}: ${res.status}`);
  if (note) { bad++; fails.push(`user ${who} GET ${route}: ${note}`); }
  return res;
}

(async () => {
  await db.connect();
  const today = (await sql(`SELECT to_char(now(), 'YYYY-MM-DD') d`))[0].d;
  const from = (await sql(`SELECT to_char(now() - interval '90 days', 'YYYY-MM-DD') d`))[0].d;
  const mark = async (seq) => {
    const [r] = await sql(`SELECT obj_description(to_regclass($1), 'pg_class') c`, [seq]);
    const m = /^parisa-mock (\d+)-(\d+)$/.exec(r?.c || '');
    return m ? [Number(m[1]), Number(m[2])] : [0, -1];
  };
  const [clo, chi] = await mark('public.company_id_seq');
  const isMockCompany = (id) => id >= clo && id <= chi;
  const n = async (q, p = []) => Number((await sql(q, p))[0].n);
  const companies = await n(`SELECT count(*) n FROM company WHERE deleted_at IS NULL`);
  const contacts = await n(`SELECT count(*) n FROM "user" WHERE role = 'ctr_agent' AND deleted_at IS NULL`);
  const deals = await n(`SELECT count(*) n FROM deal WHERE deleted_at IS NULL`);
  const staff = await sql(`SELECT id FROM "user" WHERE role <> 'ctr_agent' AND id <> 1 AND deleted_at IS NULL ORDER BY id`);
  const company = Number((await sql(`SELECT min(id) id FROM company WHERE deleted_at IS NULL`))[0].id);
  const contact = Number((await sql(`SELECT min(id) id FROM "user" WHERE role = 'ctr_agent' AND company_id = $1`, [company]))[0].id);
  const A = 1;
  console.log(`database: ${companies} companies, ${contacts} contacts, ${deals} deals, staff ${staff.map((s) => s.id).join(', ')}; mock company ids ${clo}-${chi}`);

  // ---- the admin: everything
  await check(A, '/health');
  const allCo = await check(A, '/companies?limit=200', { count: companies, check: (j) => (listOf(j).some((c) => isMockCompany(c.id)) ? 'a mock company is listed' : '') });
  await check(A, '/companies/statistics');
  await check(A, `/companies/${company}`);
  await check(A, `/companies/${company}/deals`);
  await check(A, `/companies/${company}/events?limit=100`);
  await check(A, '/contacts?role=ctr_agent&limit=200', { count: contacts });
  await check(A, '/contacts?limit=300', { count: contacts + companies });
  await check(A, `/users/${contact}`);
  await check(A, `/users/${contact}/events?limit=100`);
  await check(A, `/users/${contact}/deals`);
  await check(A, '/users/staff', { count: staff.length + 1 });
  await check(A, '/users?limit=100');
  await check(A, '/users/manager-statistics');
  await check(A, '/deals?limit=100', { count: deals });
  await check(A, '/deals/stats');
  await check(A, '/deals/board');
  await check(A, '/deals/available-filters');
  await check(A, '/tasks?limit=300', { count: 0 });
  await check(A, '/task-types', { count: 7 });
  for (const t of ['company', 'user', 'deal', 'product']) await check(A, `/fillers?target=${t}`);
  await check(A, '/groups');
  await check(A, '/stages/collections');
  await check(A, '/settings');
  await check(A, '/products?limit=100', { count: 0 });
  await check(A, '/products/statistics');
  await check(A, `/linkables?name=${encodeURIComponent('а')}`);
  await check(A, `/desktop?from_date=${from}&till_date=${today}`);
  for (const r of ['control', 'calls', 'managers', 'users']) await check(A, `/analytics/${r}?from_date=${from}&till_date=${today}`);
  await check(A, `/analytics/deals?is_active=true&from_date=${from}&till_date=${today}`);
  await check(A, `/analytics/deals?is_active=false&from_date=${from}&till_date=${today}`);
  await check(A, `/analytics/consolidated-report?from_date=${from}&till_date=${today}&period=monthly`);
  await check(A, '/analytics/objectives');
  await check(A, `/analytics/objectives/results?from_date=${from}&till_date=${today}`);
  await check(A, '/ai/status');
  await check(A, '/ai/insights/status');
  await check(A, `/ai/market?from_date=${from}&till_date=${today}`, { any: true });
  await check(A, '/emails?mailbox=INBOX&limit=50', { count: 0 });
  await check(A, '/emails/templates');
  await check(A, '/emails/transporters');
  await check(A, '/emails/sync-status');
  await check(A, '/calls/list?limit=50', { count: 0 });
  await check(A, `/calls/companies/${company}`);
  await check(A, '/calls/tokens');
  await check(A, '/calls/queue');
  await check(A, '/calls/recordings');
  await check(A, '/audit?limit=50');
  await check(A, '/audit/meta');
  await check(A, `/audit/company/${company}`);
  await check(A, `/audit/user/${contact}`);
  await check(A, '/logs?limit=20');

  // ---- every real manager: his own companies only (scope own), no mock row, no 500
  for (const { id } of staff) {
    const own = (await sql(`SELECT id FROM company WHERE deleted_at IS NULL AND created_by = $1 ORDER BY id`, [id])).map((r) => r.id);
    const ownContacts = await n(`SELECT count(*) n FROM "user" u WHERE u.role = 'ctr_agent' AND u.deleted_at IS NULL AND (u.created_by = $1
      OR EXISTS (SELECT 1 FROM company c WHERE c.id = u.company_id AND c.deleted_at IS NULL AND c.created_by = $1))`, [id]);
    const access = await check(id, '/auth/access');
    const scope = access.json?.scopes?.company?.view;
    const res = await check(id, '/companies?limit=200', {
      count: own.length,
      check: (j) => {
        const ids = listOf(j).map((c) => c.id).sort((a, b) => a - b);
        return JSON.stringify(ids) === JSON.stringify(own) ? '' : 'not exactly his own companies';
      },
    });
    const foreign = Number((await sql(`SELECT min(id) id FROM company WHERE created_by <> $1`, [id]))[0].id);
    await check(id, `/companies/${own[0]}`);
    await check(id, `/companies/${own[0]}/deals`);
    await check(id, `/companies/${own[0]}/events?limit=100`);
    await check(id, `/companies/${foreign}`, { status: 404 });
    await check(id, '/contacts?role=ctr_agent&limit=200', { count: ownContacts });
    await check(id, '/contacts?limit=300', { count: ownContacts + own.length });
    const c1 = Number((await sql(`SELECT min(id) id FROM "user" WHERE company_id = $1`, [own[0]]))[0].id);
    await check(id, `/users/${c1}`);
    await check(id, `/users/${c1}/events?limit=50`);
    await check(id, '/deals?limit=100', { count: 0 });
    await check(id, '/deals/board');
    await check(id, '/deals/stats');
    await check(id, '/tasks?limit=300', { count: 0 });
    await check(id, '/products?limit=100', { count: 0 });
    await check(id, `/desktop?my_stats=true&from_date=${from}&till_date=${today}`);
    await check(id, '/emails?mailbox=INBOX&limit=50');
    await check(id, '/calls/list?limit=50');
    await check(id, `/calls/staff/${id}`);
    await check(id, `/analytics/control?from_date=${from}&till_date=${today}`, { status: 403 });
    await check(id, `/audit/company/${own[0]}`);
    console.log(`user ${id}: scope company ${scope}, deal ${access.json?.scopes?.deal?.view}; companies ${sizeOf(res.json)} (his own ${own.length}), contacts ${ownContacts}`);
  }
  console.log(`admin: companies ${sizeOf(allCo.json)}`);
  for (const f of fails) console.log('FAIL ' + f);
  console.log(`\n${total - bad} of ${total} requests as expected, 5xx: ${fails.filter((f) => f.includes('5xx')).length}`);
  await db.end();
  process.exitCode = bad ? 1 : 0;
})().catch(async (e) => {
  console.error(`check_real_api: ${e.message}`);
  await db.end().catch(() => {});
  process.exit(1);
});
