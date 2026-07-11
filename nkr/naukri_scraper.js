/**
 * Searches Naukri for jobs matching a keyword + city, scrapes listing details,
 * and writes them to a CSV. Requires naukri_login.js to have been run first
 * so naukri_session.json exists.
 *
 * Usage:
 *   node naukri_scraper.js --keyword "backend developer" --city "Pune" --pages 3
 */

const { chromium } = require('playwright');
const fs = require('fs');

const SESSION_FILE = 'naukri_session.json';

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { keyword: null, city: null, pages: 2, out: 'jobs.csv' };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, '');
    const val = args[i + 1];
    if (key === 'pages') opts.pages = parseInt(val, 10);
    else opts[key] = val;
  }
  if (!opts.keyword || !opts.city) {
    console.error('Usage: node naukri_scraper.js --keyword "backend developer" --city "Pune" --pages 3');
    process.exit(1);
  }
  return opts;
}

function slugify(str) {
  return encodeURIComponent(str.trim().toLowerCase().replace(/\s+/g, '-'));
}

function buildSearchUrl(keyword, city, page) {
  return `https://www.naukri.com/${slugify(keyword)}-jobs-in-${slugify(city)}-${page}`;
}

async function scrapePage(page, url, debug = false) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500); // let JS-rendered cards load

  const cards = await page.$$('div.srp-jobtuple-wrapper, article.jobTuple');

  if (debug && cards.length === 0) {
    console.log(`  [DEBUG] 0 cards found. Page title: "${await page.title()}"`);
    console.log(`  [DEBUG] Current URL after navigation: ${page.url()}`);
    await page.screenshot({ path: 'debug_screenshot.png', fullPage: true });
    fs.writeFileSync('debug_page.html', await page.content());
    console.log('  [DEBUG] Saved debug_screenshot.png and debug_page.html for inspection');
  }

  const jobs = [];

  for (const card of cards) {
    try {
      const titleEl = await card.$('a.title, a.ellipsis');
      const companyEl = await card.$('a.comp-name, .companyInfo');
      const expEl = await card.$('.exp-wrap span, .experience');
      const locEl = await card.$('.loc-wrap span, .location');
      const skillEls = await card.$$('.tags-gt li, .tag-li');
      const descEl = await card.$('.job-desc, .job-description');

      const title = titleEl ? (await titleEl.innerText()).trim() : '';
      const link = titleEl ? await titleEl.getAttribute('href') : '';
      const company = companyEl ? (await companyEl.innerText()).trim() : '';
      const experience = expEl ? (await expEl.innerText()).trim() : '';
      const location = locEl ? (await locEl.innerText()).trim() : '';
      const skills = (await Promise.all(skillEls.map(async (s) => (await s.innerText()).trim()))).join(', ');
      const description = descEl ? (await descEl.innerText()).trim() : '';

      jobs.push({ title, link, company, experience, location, skills, description });
    } catch (e) {
      console.log(`  Skipped a card due to error: ${e.message}`);
    }
  }

  return jobs;
}

function toCsv(rows) {
  const headers = ['title', 'link', 'company', 'experience', 'location', 'skills', 'description'];
  const escape = (val) => `"${String(val || '').replace(/"/g, '""')}"`;
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escape(row[h])).join(','));
  }
  return lines.join('\n');
}

(async () => {
  const opts = parseArgs();
  const allJobs = [];

  const browser = await chromium.launch({ headless: false }); // visible for debugging
  const context = await browser.newContext({ storageState: SESSION_FILE });
  const page = await context.newPage();

  for (let pg = 1; pg <= opts.pages; pg++) {
    const url = buildSearchUrl(opts.keyword, opts.city, pg);
    console.log(`Scraping page ${pg}: ${url}`);
    const jobs = await scrapePage(page, url, true);
    console.log(`  Found ${jobs.length} listings`);
    allJobs.push(...jobs);
    await page.waitForTimeout(3000); // be gentle, avoid hammering the site
  }

  await browser.close();

  // Deduplicate by link
  const seen = new Set();
  const uniqueJobs = [];
  for (const j of allJobs) {
    if (j.link && !seen.has(j.link)) {
      seen.add(j.link);
      uniqueJobs.push(j);
    }
  }

  fs.writeFileSync(opts.out, toCsv(uniqueJobs));
  console.log(`\nSaved ${uniqueJobs.length} unique jobs to ${opts.out}`);
})();
