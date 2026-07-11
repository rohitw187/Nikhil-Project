/**
 * Run this ONCE to log into Naukri manually and save your session.
 * This avoids having to store your password in code or re-login every run.
 *
 * Usage:
 *   node naukri_login.js
 */

const { chromium } = require('playwright');
const readline = require('readline');

const SESSION_FILE = 'naukri_session.json';

function waitForEnter(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(prompt, () => {
      rl.close();
      resolve();
    });
  });
}

(async () => {
  const browser = await chromium.launch({ headless: false }); // visible so you can log in manually
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('https://www.naukri.com/nlogin/login');
  console.log('Please log in manually in the browser window that opened.');
  console.log("Once you're logged in and see your homepage/dashboard, come back here and press Enter.");
  await waitForEnter('>>> Press Enter after you have logged in... ');

  // Save cookies + local storage so future runs skip login
  await context.storageState({ path: SESSION_FILE });
  console.log(`Session saved to ${SESSION_FILE}`);

  await browser.close();
})();
