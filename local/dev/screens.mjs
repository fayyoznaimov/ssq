// Screenshots of pages of the dev web copy, as the admin, at a desktop and a phone width.
//   local/dev/screens.sh /lists/companies/12 /settings/calls          -> local/dev/screens/*.png
//   SCREEN_TAB="Контакты" local/dev/screens.sh /lists/companies/12   -> clicks that tab first
// Logs in through the API (password from local/dev/api.env), puts the token where the client keeps it.
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(process.env.CRM_DEV_ENV || join(here, 'api.env'), 'utf8')
    .split('\n').map((l) => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, '')]),
);
const api = `http://127.0.0.1:${env.APP_LISTEN_PORT || 3100}/api/v1`;
const web = process.env.SCREEN_WEB || 'http://172.0.30.4:4150';
const json = process.env.SCREEN_JSON === '1';  // machine-readable result for local/checks/ui_check.py
const out = process.env.SCREEN_OUT || join(here, 'screens');
mkdirSync(out, { recursive: true });
const chrome = process.env.SCREEN_CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;

// SCREEN_TOKEN: the pages as another user (a login token of theirs) instead of the admin
let token = process.env.SCREEN_TOKEN;
if (!token) {
  const res = await fetch(`${api}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.ADMIN_EMAIL || 'admin@gmail.com', password: env.ADMIN_PASSWORD }),
  });
  if (!res.ok) { console.error(`login failed: ${res.status}`); process.exit(1); }
  ({ access_token: token } = await res.json());
}

const sizes = [
  { name: 'pc', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844, isMobile: true },
];
const pages = process.argv.slice(2).length ? process.argv.slice(2) : ['/'];
const browser = await chromium.launch({ executablePath: chrome });
const files = [];
const report = [];
try {
  for (const size of sizes) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: !!size.isMobile, colorScheme: 'dark' });
    await ctx.addInitScript((t) => localStorage.setItem('token', t), token);
    // SCREEN_STORAGE: more localStorage entries before the page starts, a JSON object of strings
    // (a user's choice kept in the browser, e.g. {"companies-hidden-columns": "[\"email\"]"})
    if (process.env.SCREEN_STORAGE) {
      await ctx.addInitScript((items) => { for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v); }, JSON.parse(process.env.SCREEN_STORAGE));
    }
    const page = await ctx.newPage();
    const errors = [];
    const consoleErrors = [];
    const failed = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    page.on('response', (r) => { if (r.status() >= 500 && r.url().includes('/api/v1/')) failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^.*\/api\/v1/, '')}`); });
    for (const path of pages) {
      await page.goto(web + path, { waitUntil: 'networkidle', timeout: 90_000 }).catch(() => undefined);
      if (process.env.SCREEN_TAB) {
        const tab = page.locator('.nui-tabs-inner a', { hasText: process.env.SCREEN_TAB }).first();
        await tab.waitFor({ timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(1000);
        await tab.click({ timeout: 5000 }).catch((e) => console.error(`tab "${process.env.SCREEN_TAB}" not clicked: ${e.message.split('\n')[0]}`));
      }
      // SCREEN_CLICK: a CSS selector clicked once the page (and the tab) is open, e.g. the submit button of a form
      if (process.env.SCREEN_CLICK) {
        const target = page.locator(process.env.SCREEN_CLICK).first();
        await target.waitFor({ timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(1000);
        await target.click({ timeout: 5000 }).catch((e) => console.error(`"${process.env.SCREEN_CLICK}" not clicked: ${e.message.split('\n')[0]}`));
      }
      // SCREEN_SCROLL: a CSS selector inside a scrolled box (a deal feed): the box is scrolled to its end and back
      // to its start, as a user does. A list that loads its older page when its start comes into view
      // (IntersectionObserver) only does so when the start leaves the view and comes back; a click on an
      // element already in view does not scroll at all. SCREEN_SCROLL_ROUNDS: how many times (default 1).
      if (process.env.SCREEN_SCROLL) {
        const inside = page.locator(process.env.SCREEN_SCROLL).first();
        await inside.waitFor({ timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(1000);
        for (let round = 0; round < Number(process.env.SCREEN_SCROLL_ROUNDS || 1); round++) {
          for (const to of ['end', 'start']) {
            const room = await inside.evaluate((el, to) => {
              let box = el.parentElement;
              while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
              box = box || document.scrollingElement;
              box.scrollTop = to === 'end' ? box.scrollHeight : 0;
              return box.scrollHeight - box.clientHeight;
            }, to).catch((e) => { console.error(`"${process.env.SCREEN_SCROLL}" not scrolled: ${e.message.split('\n')[0]}`); return null; });
            if (room !== null && room <= 0) console.error(`"${process.env.SCREEN_SCROLL}": its box does not overflow, nothing to scroll`);
            await page.waitForTimeout(800);
          }
          await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
        }
      }
      await page.waitForTimeout(1500);
      const file = join(out, `${path.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'home'}${process.env.SCREEN_TAB ? '_' + process.env.SCREEN_TAB.replace(/\s+/g, '_') : ''}-${size.name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      // a page wider than the screen is the usual sign of a broken layout
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      // SCREEN_BASE: the web copy is served under a prefix (the QA stand serves the /preview/ build)
      const base = (process.env.SCREEN_BASE || '').replace(/\/+$/, '');
      const fullPath = new URL(page.url()).pathname;
      const basePath = base && fullPath.startsWith(base) ? fullPath.slice(base.length) || '/' : fullPath;
      // a static host of the generated build (nginx try_files $uri $uri/) answers /deals with a 301 to the
      // prerendered folder /deals/; the router shows the same page, so the slash is the hosting's, not the app's
      const finalPath = basePath.length > 1 ? basePath.replace(/\/+$/, '') || '/' : basePath;
      // for local/checks/ui_check.py: the title of the tab, the text on the page and how many elements match SCREEN_PROBE (a CSS selector)
      const title = await page.title();
      const text = (await page.evaluate(() => document.body?.innerText || '')).slice(0, 20000);
      const probe = process.env.SCREEN_PROBE ? await page.locator(process.env.SCREEN_PROBE).count() : null;
      files.push(file);
      report.push({ path, size: size.name, file, url: finalPath, overflow, title, text, probe, pageErrors: errors.splice(0), consoleErrors: consoleErrors.splice(0), api5xx: failed.splice(0) });
      if (!json) {
        const last = report[report.length - 1];
        console.log(`${file}${overflow > 1 ? `  (wider than the screen by ${overflow}px)` : ''}${last.pageErrors.length ? `  (page errors: ${last.pageErrors.join(' | ').slice(0, 200)})` : ''}`);
      }
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (json) console.log('@@' + JSON.stringify(report));
