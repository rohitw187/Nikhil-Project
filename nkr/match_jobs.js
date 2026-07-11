/**
 * Scores jobs from jobs.csv against a candidate profile and writes a ranked shortlist.
 * No AI API needed - uses skill-overlap + experience-range matching, so it's free to run.
 *
 * Usage:
 *   node match_jobs.js
 *   node match_jobs.js --in jobs.csv --out shortlist.csv --min-score 30
 */

const fs = require('fs');

// ----- CANDIDATE PROFILE (edit this as your resume/preferences change) -----
const CANDIDATE = {
  yearsExperience: 2,
  skills: [
    'manual testing', 'functional testing', 'regression testing', 'smoke testing',
    'sanity testing', 'black box testing', 'ui testing', 'mobile testing',
    'web testing', 'test case design', 'defect tracking', 'defect management',
    'playwright', 'node.js', 'nodejs', 'javascript', 'postman', 'python',
    'sql', 'java', 'c++', 'jira', 'agile', 'scrum', 'sdlc', 'stlc',
    'automation testing', 'automation', 'api testing', 'test automation',
  ],
  titleKeywords: ['qa', 'test', 'quality assurance', 'sdet', 'automation'],
};
// ----------------------------------------------------------------------------

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { in: 'jobs.csv', out: 'shortlist.csv', minScore: 20 };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, '');
    const val = args[i + 1];
    if (key === 'min-score') opts.minScore = parseFloat(val);
    else if (key === 'in') opts.in = val;
    else if (key === 'out') opts.out = val;
  }
  return opts;
}

// Minimal CSV parser (handles quoted fields with commas/escaped quotes)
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

function parseExperienceRange(expStr) {
  // e.g. "2-4 Yrs", "5 Yrs", "4-20 Yrs"
  const match = expStr.match(/(\d+)(?:\s*-\s*(\d+))?/);
  if (!match) return null;
  const min = parseInt(match[1], 10);
  const max = match[2] ? parseInt(match[2], 10) : min;
  return { min, max };
}

function scoreJob(job, candidate) {
  const titleLower = (job.title || '').toLowerCase();
  const skillsLower = (job.skills || '').toLowerCase();
  const descLower = (job.description || '').toLowerCase();
  const combinedText = `${titleLower} ${skillsLower} ${descLower}`;

  let score = 0;
  const reasons = [];

  // 1. Title relevance (up to 25 pts)
  const titleHit = candidate.titleKeywords.some(kw => titleLower.includes(kw));
  if (titleHit) {
    score += 25;
    reasons.push('title matches target role');
  }

  // 2. Skill overlap (up to 50 pts)
  const matchedSkills = candidate.skills.filter(skill => combinedText.includes(skill));
  const skillScore = Math.min(50, matchedSkills.length * 6);
  score += skillScore;
  if (matchedSkills.length) {
    reasons.push(`${matchedSkills.length} skill match(es): ${matchedSkills.slice(0, 6).join(', ')}`);
  }

  // 3. Experience fit (up to 25 pts)
  const range = parseExperienceRange(job.experience || '');
  if (range) {
    const { min, max } = range;
    if (candidate.yearsExperience >= min && candidate.yearsExperience <= max) {
      score += 25;
      reasons.push(`experience fits range (${job.experience})`);
    } else if (candidate.yearsExperience < min && min - candidate.yearsExperience <= 1) {
      score += 12;
      reasons.push(`slightly under required range (${job.experience})`);
    } else if (candidate.yearsExperience > max) {
      score += 5;
      reasons.push(`overqualified for range (${job.experience})`);
    } else {
      reasons.push(`experience mismatch (needs ${job.experience})`);
    }
  }

  return { score: Math.round(score), reasons: reasons.join('; '), matchedSkills };
}

function toCsvValue(val) {
  return `"${String(val || '').replace(/"/g, '""')}"`;
}

function main() {
  const opts = parseArgs();

  if (!fs.existsSync(opts.in)) {
    console.error(`Could not find ${opts.in} - run naukri_scraper.js first.`);
    process.exit(1);
  }

  const raw = fs.readFileSync(opts.in, 'utf-8');
  const jobs = parseCsv(raw);
  console.log(`Loaded ${jobs.length} jobs from ${opts.in}`);

  const scored = jobs.map(job => {
    const { score, reasons, matchedSkills } = scoreJob(job, CANDIDATE);
    return { ...job, score, reasons, matchedSkillsCount: matchedSkills.length };
  });

  scored.sort((a, b) => b.score - a.score);

  const shortlist = scored.filter(j => j.score >= opts.minScore);

  const headers = ['score', 'title', 'company', 'experience', 'location', 'reasons', 'link'];
  const lines = [headers.join(',')];
  for (const j of shortlist) {
    lines.push(headers.map(h => toCsvValue(j[h])).join(','));
  }
  fs.writeFileSync(opts.out, lines.join('\n'));

  console.log(`\nScored all jobs. ${shortlist.length}/${jobs.length} scored >= ${opts.minScore}.`);
  console.log(`Shortlist saved to ${opts.out}\n`);
  console.log('Top 5:');
  shortlist.slice(0, 5).forEach(j => {
    console.log(`  [${j.score}] ${j.title} @ ${j.company} (${j.experience}) - ${j.reasons}`);
  });
}

main();
