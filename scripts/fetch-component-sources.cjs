'use strict';

// Fetches the pinned upstream source for each runtime in components/ into
// "delete when work is complete/component-sources/<id>", verifies the
// checked-out commit matches the pin, and copies licence files into
// components/<id>/licences/. Read-only network use (git clone only).
//
//   node scripts/fetch-component-sources.cjs [component-id ...]

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const componentsRoot = path.join(projectRoot, 'components');
const cacheRoot = path.join(projectRoot, 'delete when work is complete', 'component-sources');
const tempRoot = path.join(projectRoot, 'delete when work is complete', 'build-temp');
const LICENCE_FILE = /^(licen[cs]e|copying|notice|third[-_]?party|credits)(\.(md|txt))?$/i;

fs.mkdirSync(cacheRoot, { recursive: true });
fs.mkdirSync(tempRoot, { recursive: true });
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot, GIT_TERMINAL_PROMPT: '0' };

function git(args, cwd) {
  const result = spawnSync('git', ['-c', 'core.longpaths=true', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function copyLicences(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const copied = [];
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (entry.isFile() && LICENCE_FILE.test(entry.name)) {
      fs.copyFileSync(path.join(sourceDir, entry.name), path.join(targetDir, entry.name));
      copied.push(entry.name);
    }
  }
  return copied;
}

function fetchComponent(id) {
  const manifestPath = path.join(componentsRoot, id, 'component.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const { repository, commit, tag } = manifest.upstream;
  const target = path.join(cacheRoot, id);
  console.log(`\n[${id}] ${tag} ${commit}`);

  if (!fs.existsSync(path.join(target, '.git'))) {
    git(['clone', '--filter=blob:none', '--no-checkout', repository, target], projectRoot);
  }
  git(['fetch', '--filter=blob:none', 'origin', commit], target);
  git(['-c', 'advice.detachedHead=false', 'checkout', '--force', commit], target);
  git(['submodule', 'sync', '--recursive'], target);
  git(['submodule', 'update', '--init', '--recursive', '--filter=blob:none'], target);

  const head = git(['rev-parse', 'HEAD'], target);
  if (head !== commit) throw new Error(`[${id}] checked out ${head}, expected pinned ${commit}`);
  const licences = copyLicences(target, path.join(componentsRoot, id, 'licences'));
  console.log(`[${id}] verified at pinned commit; licences: ${licences.join(', ') || 'none found at repository root'}`);
  return { id, commit: head, licences };
}

const requested = process.argv.slice(2);
const ids = requested.length ? requested : fs.readdirSync(componentsRoot).filter((name) => fs.existsSync(path.join(componentsRoot, name, 'component.json')));
const results = [];
let failed = false;
for (const id of ids) {
  try {
    results.push(fetchComponent(id));
  } catch (error) {
    failed = true;
    console.error(`[${id}] ${error.message}`);
  }
}
console.log(`\n${JSON.stringify(results, null, 2)}`);
if (failed) process.exitCode = 1;
