/**
 * Auto-applies to shortlisted jobs (from shortlist.csv) above a score threshold.
 * Only handles Naukri's native "1-click apply" - skips jobs that redirect to a
 * company's external site, since those can't be reliably automated.
 *
 * SAFETY: Runs in DRY-RUN mode by default (shows what it WOULD do, clicks nothing).
 * Add --live to actually submit applications.
 *
 * Usage:
 *   node auto_apply.js --min-score 60                # dry run
 *   node auto_apply.js --min-score 60 --live          # actually applies
 */

const { chromium } = require('playwright');
const fs = require('fs');

const SESSION_FILE = 'naukri_session.json';
const APPLIED_LOG = 'applied_jobs.json';

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { in: 'shortlist.csv', minScore: 60, live: false, delayMs: 5000 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--live') { opts.live = true; continue; }
    const key = args[i].replace(/^--/, '');
    const val = args[i + 1];
    if (key === 'min-score') { opts.minScore = parseFloat(val); i++; }
    else if (key === 'in') { opts.in = val; i++; }
    else if (key === 'delay') { opts.delayMs = parseInt(val, 10) * 1000; i++; }
  }
  return opts;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (c === '"' && next === '"') { field += '"'; i++; }
      else if (c === '"') { inQuotes = false; }
      else { field += c; }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r') { /* skip */ }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const headers = rows.shift();
  return rows.filter(r => r.length === headers.length).map(r => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = r[idx]; });
    return obj;
  });
}

function loadAppliedLog() {
  if (fs.existsSync(APPLIED_LOG)) {
    return new Set(JSON.parse(fs.readFileSync(APPLIED_LOG, 'utf-8')));
  }
  return new Set();
}

function saveAppliedLog(set) {
  fs.writeFileSync(APPLIED_LOG, JSON.stringify([...set], null, 2));
}

async function findApplyButton(page) {
  const externalSelectors = [
    'text=/Apply on company(\\s|-)?site/i',
    'button#company-site-button',
    '.company-site-button',
    'button:has-text("Apply on company site")',
    'a:has-text("Apply on company site")',
    '[aria-label*="company site"]',
    '[class*="company-site"]'
  ];

  const applySelectors = [
    'button#apply-button',
    'button.apply-button',
    'a#apply-button',
    'button:has-text("Apply Now")',
    'a:has-text("Apply Now")',
    'button:has-text("Apply")',
    'a:has-text("Apply")',
    'button[aria-label*="Apply"]',
    'a[aria-label*="Apply"]',
    'button[id*="apply"]',
    'a[id*="apply"]',
    'button[class*="apply"]',
    'a[class*="apply"]',
    'button[data-apply]',
    'a[data-apply]'
  ];

  const externalBtn = await page.$(externalSelectors.join(','));
  const candidates = await page.$$(applySelectors.join(','));

  for (const el of candidates) {
    const text = (await el.innerText() || '').trim().toLowerCase();
    if (!text) continue;
    if (text.includes('company site')) continue;
    if (text.includes('apply')) {
      return { applyBtn: el, externalBtn };
    }
  }

  return { applyBtn: candidates[0] || null, externalBtn };
}

async function tryApply(page, job, live) {
  await page.goto(job.link, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  const { applyBtn, externalBtn } = await findApplyButton(page);
  const onlyExternal = !!externalBtn && !applyBtn;

  if (onlyExternal || !applyBtn) {
    const safeId = job.link.split('-').pop().replace(/[^a-z0-9]/gi, '');
    const shotPath = `debug_apply_${safeId}.png`;
    const htmlPath = `debug_apply_${safeId}.html`;
    await page.screenshot({ path: shotPath, fullPage: true });
    fs.writeFileSync(htmlPath, await page.content());
    console.log(`  [DEBUG] saved ${shotPath} and ${htmlPath} for inspection`);
  }

  if (onlyExternal) {
    return { status: 'skipped', reason: 'external company-site apply, not automated' };
  }

  if (!applyBtn) {
    return { status: 'skipped', reason: 'no recognizable apply button found' };
  }

  const btnText = (await applyBtn.innerText()).toLowerCase();
  if (btnText.includes('applied')) {
    return { status: 'already_applied', reason: 'Naukri shows this as already applied' };
  }

  if (!live) {
    return { status: 'dry_run', reason: `would click "${btnText}" button` };
  }

  await applyBtn.click();
  await page.waitForTimeout(2000);

  // Some jobs pop a follow-up questionnaire modal - flag rather than guess answers
  const modal = await page.$('.chatbot_DrawerContentWrapper, .apply-modal, [class*="chatbot"]');
  if (modal) {
    return { status: 'needs_manual_followup', reason: 'a questionnaire/chatbot popped up - finish manually' };
  }

  return { status: 'applied', reason: 'clicked apply successfully' };
}

async function main() {
  const opts = parseArgs();

  if (!fs.existsSync(opts.in)) {
    console.error(`Could not find ${opts.in} - run match_jobs.js first.`);
    process.exit(1);
  }

  const jobs = parseCsv(fs.readFileSync(opts.in, 'utf-8'))
    .filter(j => parseFloat(j.score) >= opts.minScore);

  console.log(`${jobs.length} jobs scored >= ${opts.minScore} in ${opts.in}`);
  console.log(opts.live ? '*** LIVE MODE: will actually submit applications ***'
                         : '--- DRY RUN: will NOT click apply, just shows what it would do ---');

  const appliedLog = loadAppliedLog();
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ storageState: SESSION_FILE });
  const page = await context.newPage();

  const results = [];

  for (const job of jobs) {
    if (appliedLog.has(job.link)) {
      console.log(`  [skip] already applied earlier: ${job.title} @ ${job.company}`);
      continue;
    }

    console.log(`\n[${job.score}] ${job.title} @ ${job.company}`);
    try {
      const result = await tryApply(page, job, opts.live);
      console.log(`  -> ${result.status}: ${result.reason}`);
      results.push({ ...job, ...result });

      if (result.status === 'applied') {
        appliedLog.add(job.link);
        saveAppliedLog(appliedLog);
      }
    } catch (e) {
      console.log(`  -> error: ${e.message}`);
      results.push({ ...job, status: 'error', reason: e.message });
    }

    await page.waitForTimeout(opts.delayMs); // pace requests, avoid bot-like bursts
  }

  await browser.close();

  const summaryPath = 'apply_run_summary.csv';
  const headers = ['status', 'score', 'title', 'company', 'reason', 'link'];
  const escape = v => `"${String(v || '').replace(/"/g, '""')}"`;
  const lines = [headers.join(','), ...results.map(r => headers.map(h => escape(r[h])).join(','))];
  fs.writeFileSync(summaryPath, lines.join('\n'));

  console.log(`\nDone. Summary saved to ${summaryPath}`);
  if (!opts.live) {
    console.log('This was a dry run - nothing was actually submitted. Add --live to apply for real.');
  }
}

main();
