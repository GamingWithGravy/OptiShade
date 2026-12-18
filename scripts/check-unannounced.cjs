'use strict';

// Stops names that aren't announced from getting into a commit or a package. The names themselves are nowhere
// here: only salted hashes, in a file outside this repository that `git config optishade.unannounced` points to.
// Without that setting there is nothing to check and it passes.
//
//   node scripts/check-unannounced.cjs --staged          the staged changes and, with --message <file>, the message
//   node scripts/check-unannounced.cjs --folder <folder>  every file in a folder (text and binary)
//   node scripts/check-unannounced.cjs --add <list> <name>  adds a name's hash to a list

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const PREFIX = 'opti';

function git(args) {
  return spawnSync('git', ['-C', root, ...args], { encoding: 'buffer', maxBuffer: 1 << 30 });
}

function hashOf(salt, name) {
  return crypto.createHash('sha256').update(`${salt}:${name.toLowerCase()}`).digest('hex');
}

function readList() {
  const file = git(['config', '--get', 'optishade.unannounced']).stdout.toString('utf8').trim();
  if (!file) return null;
  // The setting is there, so a list that can't be read must not pass as "nothing found".
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Whether these bytes hold one of the names, in plain or UTF-16 text. */
function makeFinder(list) {
  const hashes = new Set(list.hashes);
  const lengths = [...new Set(list.lengths)].sort((a, b) => a - b);
  const longest = Math.max(...lengths);
  const known = new Map();
  const hit = (word) => {
    if (!known.has(word)) known.set(word, hashes.has(hashOf(list.salt, word)));
    return known.get(word);
  };
  return (bytes) => {
    for (const text of [bytes.toString('latin1'), bytes.toString('latin1').replaceAll('\0', '')]) {
      const lower = text.toLowerCase();
      for (let at = lower.indexOf(PREFIX); at >= 0; at = lower.indexOf(PREFIX, at + 1)) {
        // Written with a space, dash or underscore it is the same name.
        const word = lower.slice(at, at + longest + 4).replace(/[ _.-]/g, '');
        if (lengths.some((length) => word.length >= length && hit(word.slice(0, length)))) return true;
      }
    }
    return false;
  };
}

function filesIn(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    return entry.isDirectory() ? filesIn(file) : [file];
  });
}

function checkFolder(folder, list = readList()) {
  if (!list) return [];
  const find = makeFinder(list);
  return filesIn(folder).filter((file) => find(Buffer.from(path.relative(folder, file))) || find(fs.readFileSync(file)));
}

function checkStaged(messageFile, list = readList()) {
  if (!list) return [];
  const find = makeFinder(list);
  const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).stdout.toString('utf8').split('\0').filter(Boolean);
  const found = names.filter((name) => find(Buffer.from(name)) || find(git(['show', `:${name}`]).stdout));
  if (messageFile && find(fs.readFileSync(messageFile))) found.push('the commit message');
  return found;
}

module.exports = { checkFolder, checkStaged, makeFinder, hashOf };

if (require.main === module) {
  const args = process.argv.slice(2);
  const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  if (args[0] === '--add') {
    const list = fs.existsSync(args[1]) ? JSON.parse(fs.readFileSync(args[1], 'utf8')) : { salt: crypto.randomBytes(16).toString('hex'), lengths: [], hashes: [] };
    const name = args[2].toLowerCase().replace(/[ _.-]/g, '');
    if (!name.startsWith(PREFIX)) throw new Error(`Names start with ${PREFIX}.`);
    const hash = hashOf(list.salt, name);
    if (!list.hashes.includes(hash)) list.hashes.push(hash);
    if (!list.lengths.includes(name.length)) list.lengths.push(name.length);
    fs.writeFileSync(args[1], `${JSON.stringify(list, null, 2)}\n`);
  } else {
    const found = args.includes('--folder') ? checkFolder(path.resolve(after('--folder'))) : checkStaged(after('--message'));
    if (found.length) {
      console.error(`A name that isn't announced is in:\n${found.slice(0, 20).map((file) => `  ${file}`).join('\n')}`);
      process.exit(1);
    }
  }
}
