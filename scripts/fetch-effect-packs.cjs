'use strict';

// Fetches each pinned effect pack in components/effect-packs/, verifies the
// commit, and stages its shaders and textures for installation:
//   delete when work is complete/runtime-builds/effect-packs/<id>/
//     Shaders/...  Textures/...  files.json (path, size, sha256 of every file)
// Licence files are copied to components/effect-packs/<id>/licences/.
//
//   node scripts/fetch-effect-packs.cjs [pack-id ...]

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const packsRoot = path.join(projectRoot, 'components', 'effect-packs');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const sourcesRoot = path.join(cleanupRoot, 'component-sources', 'effect-packs');
const stageRoot = path.join(cleanupRoot, 'runtime-builds', 'effect-packs');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot, GIT_TERMINAL_PROMPT: '0' };
const LICENCE_FILE = /^(licen[cs]e|copying|notice|readme)(\.(md|txt))?$/i;
const SHADER_FILE = /\.(fx|fxh|h|hlsl|glsl|inc)$/i;
const TEXTURE_FILE = /\.(png|jpg|jpeg|bmp|dds|tga)$/i;

function git(args, cwd) {
  const result = spawnSync('git', ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function committed(cwd, commit, file) {
  const result = spawnSync('git', ['cat-file', 'blob', `${commit}:${file}`], { cwd, env, maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git cat-file ${file} failed:\n${result.stderr}`);
  return result.stdout;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function fetchPack(id) {
  const manifest = JSON.parse(fs.readFileSync(path.join(packsRoot, id, 'component.json'), 'utf8'));
  const { repository, commit } = manifest.upstream;
  // OptiShade's own packs keep their files in the component folder.
  const local = manifest.source === 'local';
  const source = local ? path.join(packsRoot, id) : path.join(sourcesRoot, id);
  console.log(`[${id}] ${commit}`);
  if (!local) {
    fs.mkdirSync(sourcesRoot, { recursive: true });
    if (!fs.existsSync(path.join(source, '.git'))) git(['clone', '--filter=blob:none', '--no-checkout', repository, source], projectRoot);
    git(['fetch', '--filter=blob:none', 'origin', commit], source);
    git(['-c', 'advice.detachedHead=false', 'checkout', '--force', commit], source);
    if (git(['rev-parse', 'HEAD'], source) !== commit) throw new Error(`[${id}] commit does not match the pin`);
  }

  // Stage only shader and texture files.
  const target = path.join(stageRoot, id);
  fs.rmSync(target, { recursive: true, force: true });
  const files = [];
  for (const [kind, folder, pattern] of [['shaders', manifest.install.shaders, SHADER_FILE], ['textures', manifest.install.textures, TEXTURE_FILE]]) {
    const from = path.join(source, folder);
    const exclude = new Set((manifest.install.exclude || []).map((item) => item.toLowerCase()));
    for (const file of walk(from).filter((name) => pattern.test(name))) {
      const inPack = path.relative(from, file).split(path.sep).join('/');
      // Files the pack ships that are not effects (templates, samples).
      if (exclude.has(inPack.toLowerCase())) continue;
      // Packs that keep their files at the top level are installed in their own folder.
      const relative = manifest.install.into ? `${manifest.install.into}/${inPack}` : inPack;
      const to = path.join(target, kind === 'shaders' ? 'Shaders' : 'Textures', relative);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      // The committed bytes, exactly as the author's repository serves them: a
      // checkout can change line endings, and installs check downloads against this.
      if (local) fs.copyFileSync(file, to);
      else fs.writeFileSync(to, committed(source, commit, `${folder}/${inPack}`));
      const bytes = fs.readFileSync(to);
      // upstream: the file's path in the pinned repository, for packs fetched from their author.
      files.push({ kind, path: `${kind === 'shaders' ? 'Shaders' : 'Textures'}/${relative}`, upstream: `${folder}/${inPack}`, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
    }
  }
  // Packs that can't be shipped are fetched from their author's repository at the pinned commit.
  const fetchFrom = manifest.distribution === 'fetch-from-author' ? { repository, commit } : undefined;
  fs.writeFileSync(path.join(target, 'files.json'), `${JSON.stringify({ id, commit, fetchFrom, files }, null, 2)}\n`);

  // Licence and readme files from the repository root.
  const licences = path.join(packsRoot, id, 'licences');
  fs.mkdirSync(licences, { recursive: true });
  const copied = local ? fs.readdirSync(licences) : fs.readdirSync(source).filter((name) => LICENCE_FILE.test(name));
  if (!local) for (const name of copied) fs.copyFileSync(path.join(source, name), path.join(licences, name));

  console.log(`[${id}] ${files.filter((f) => f.kind === 'shaders').length} shader files, ${files.filter((f) => f.kind === 'textures').length} textures; licences: ${copied.join(', ') || 'none at root'}`);
  return files.length;
}

const ids = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(packsRoot).filter((name) => fs.existsSync(path.join(packsRoot, name, 'component.json')));
let failed = false;
for (const id of ids) {
  try {
    if (fetchPack(id) === 0) throw new Error('no shader or texture files found');
  } catch (error) {
    failed = true;
    console.error(`[${id}] ${error.message}`);
  }
}
if (failed) process.exitCode = 1;
