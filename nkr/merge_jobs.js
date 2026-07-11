/**
 * Merges multiple jobs_*.csv files (from separate keyword scrapes) into one
 * combined, deduplicated jobs.csv - ready for match_jobs.js to score.
 *
 * Usage:
 *   node merge_jobs.js jobs_qa_engineer.csv jobs_software_tester.csv jobs_automation_tester.csv
 *   node merge_jobs.js jobs_*.csv --out jobs.csv     (if your shell expands wildcards)
 */

const fs = require('fs');
const path = require('path');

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
  return { headers, records: rows.filter(r => r.length === headers.length).map(r => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = r[idx]; });
    return obj;
  }) };
}

function toCsvValue(val) {
  return `"${String(val || '').replace(/"/g, '""')}"`;
}

function main() {
  const args = process.argv.slice(2);
  let outFile = 'jobs.csv';
  const outIdx = args.indexOf('--out');
  if (outIdx !== -1) {
    outFile = args[outIdx + 1];
    args.splice(outIdx, 2);
  }

  const inputFiles = args.filter(a => fs.existsSync(a));
  const missing = args.filter(a => !fs.existsSync(a));

  if (missing.length) {
    console.log(`Warning: these files were not found and will be skipped: ${missing.join(', ')}`);
  }

  if (inputFiles.length === 0) {
    console.error('No valid input files given. Usage: node merge_jobs.js file1.csv file2.csv ... [--out jobs.csv]');
    process.exit(1);
  }

  let headers = null;
  const seenLinks = new Set();
  const merged = [];

  for (const file of inputFiles) {
    const { headers: fileHeaders, records } = parseCsv(fs.readFileSync(file, 'utf-8'));
    if (!headers) headers = fileHeaders;

    let added = 0;
    for (const rec of records) {
      if (rec.link && !seenLinks.has(rec.link)) {
        seenLinks.add(rec.link);
        merged.push(rec);
        added++;
      }
    }
    console.log(`${file}: ${records.length} rows, ${added} new unique jobs added`);
  }

  const lines = [headers.join(','), ...merged.map(rec => headers.map(h => toCsvValue(rec[h])).join(','))];
  fs.writeFileSync(outFile, lines.join('\n'));

  console.log(`\nMerged ${merged.length} unique jobs from ${inputFiles.length} file(s) into ${outFile}`);
}

main();
