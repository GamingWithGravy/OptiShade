'use strict';

// Writes components/effect-finder/catalogue.json: which free effect collections exist, at a pinned commit, and the name
// and git hash of every effect file, header and texture in them. The launcher uses it to find an effect a look needs and
// to fetch it from its author, on the player's PC, when they ask. No effect is kept here: only the lists are read.
//
//   node scripts/build-effect-catalogue.cjs <package list>
//
// <package list>: the effects runtime's own list of effect packages (its "list" branch), as a file.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'components', 'effect-finder', 'catalogue.json');
const KEEP = /\.(fxh?|hlsli?|h|png|jpe?g|dds|bmp|tga|cube|hdr)$/i;

function git(args, cwd) {
  const result = spawnSync('git', ['-c', 'core.longpaths=true', '-c', 'credential.helper=', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (result.status !== 0) throw new Error(result.stderr.trim().split('\n').pop());
  return result.stdout;
}

function packages(text) {
  return text.replace(/\r/g, '').split(/^\[\w+\]$/m).slice(1).map((section) => {
    const get = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(section)?.[1]?.trim() || '';
    const url = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/archive\/(?:refs\/heads\/)?(.+)\.zip$/.exec(get('DownloadUrl'));
    if (!url) return null;
    const name = get('PackageName');
    const author = / by (.+)$/.exec(name)?.[1] || url[1];
    return {
      id: `${url[1]}-${url[2]}${['master', 'main'].includes(url[3]) ? '' : `-${url[3]}`}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
      author: /^legacy/i.test(name) ? 'many authors (older effects)' : author,
      repository: `https://github.com/${url[1]}/${url[2]}`,
      branch: url[3],
      leaveOut: get('DenyEffectFiles').split(',').filter(Boolean).map((file) => file.toLowerCase()),
    };
  }).filter(Boolean);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'effect-catalogue-'));
const sources = [];
for (const item of packages(fs.readFileSync(process.argv[2], 'utf8'))) {
  const dir = path.join(temp, item.id);
  try {
    const clone = (branch) => git(['clone', '--quiet', '--filter=blob:none', '--no-checkout', '--depth', '1', ...branch, item.repository, dir]);
    // A list that names a branch which has since been renamed: the collection's main one.
    try { clone(['--branch', item.branch]); } catch { fs.rmSync(dir, { recursive: true, force: true }); clone([]); }
    const commit = git(['rev-parse', 'HEAD'], dir).trim();
    const files = {};
    for (const line of git(['ls-tree', '-r', '-z', 'HEAD'], dir).split('\0')) {
      const match = /^100\d{3} blob ([0-9a-f]{40})\t(.+)$/.exec(line);
      if (!match || !KEEP.test(match[2]) || item.leaveOut.includes(path.posix.basename(match[2]).toLowerCase())) continue;
      files[match[2]] = match[1];
    }
    if (Object.keys(files).some((file) => /\.fx$/i.test(file))) sources.push({ id: item.id, author: item.author, repository: item.repository, commit, files });
    console.log(`${item.id}: ${Object.keys(files).length} files at ${commit.slice(0, 8)}`);
  } catch (error) {
    console.log(`${item.id}: left out (${error.message})`);
  }
}
fs.rmSync(temp, { recursive: true, force: true });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify({ about: 'Free effect collections, each at a pinned commit. Files are fetched from their authors on the player\'s PC when they ask, and checked against these git hashes. Nothing from them ships with OptiShade.', sources }, null, 1)}\n`);
console.log(`${sources.length} collections, ${sources.reduce((sum, item) => sum + Object.keys(item.files).length, 0)} files`);
