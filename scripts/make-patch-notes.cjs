'use strict';

// The patch notes the launcher shows after it updated itself: the newest version's section of docs/public-changelog.md, written
// to apps/launcher/src/main/patch-notes.json, which goes into the app.
//   node scripts/make-patch-notes.cjs           writes it
//   node scripts/make-patch-notes.cjs --check   it must match the changelog (tests run this)

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const changelog = path.join(projectRoot, 'docs', 'public-changelog.md');
const output = path.join(projectRoot, 'apps', 'launcher', 'src', 'main', 'patch-notes.json');
const VERSIONS = 1; // only the newest version's notes

function parse(text) {
  const versions = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(\d+\.\d+\.\d+)\s*(?:\(([^)]+)\))?/.exec(line);
    if (heading) {
      current = { version: heading[1], date: heading[2] || null, items: [] };
      versions.push(current);
      continue;
    }
    const item = /^-\s+(.+)$/.exec(line);
    // Words above the first change: a message from the team, shown over the list.
    if (!item && current && !current.items.length && line.trim()) { current.message = [current.message, line.trim()].filter(Boolean).join(' '); continue; }
    if (item && current) current.items.push(item[1].trim());
    else if (current && current.items.length && /^\s{2,}\S/.test(line)) current.items[current.items.length - 1] += ` ${line.trim()}`;
  }
  return versions.filter((version) => version.items.length).slice(0, VERSIONS);
}

const made = `${JSON.stringify({ note: 'Made by scripts/make-patch-notes.cjs from docs/public-changelog.md. Edit the changelog, not this file.', versions: parse(fs.readFileSync(changelog, 'utf8')) }, null, 2)}\n`;
if (process.argv.includes('--check')) {
  const now = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '';
  if (now !== made) {
    console.error('apps/launcher/src/main/patch-notes.json is out of date: run node scripts/make-patch-notes.cjs');
    process.exit(1);
  }
  console.log('patch notes match the changelog');
} else {
  fs.writeFileSync(output, made);
  console.log(`patch notes: ${path.relative(projectRoot, output)}`);
}
