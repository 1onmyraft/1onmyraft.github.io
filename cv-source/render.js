// Render resume.html to a one-page Letter PDF.
// Usage: node render.js <out.pdf> [phone]
// Without a phone number this produces the public copy served on the site.
// Needs Playwright plus IBM Plex Sans, JetBrains Mono and Space Grotesk installed locally.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const [out, phone] = process.argv.slice(2);
  let html = fs.readFileSync(path.join(__dirname, 'resume.html'), 'utf8');
  html = html.replace('<!--PHONE-->', phone ? `<span>${phone}</span>` : '');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const height = await page.evaluate(() => document.body.scrollHeight);
  if (height > 1056) console.warn(`Warning: content is ${height}px tall and will spill onto a second page.`);
  await page.pdf({ path: out, format: 'Letter', printBackground: true, preferCSSPageSize: true });
  await browser.close();
})();
