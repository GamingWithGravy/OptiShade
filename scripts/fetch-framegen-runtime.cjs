'use strict';

// Fetches the frame generation runtime (OptiMFG) from its pinned official
// release, checks every hash in components/framegen-runtime/component.json,
// and stages it as runtime-builds/framegen-runtime/64/OptiMFG.asi.
//
//   node scripts/fetch-framegen-runtime.cjs
//
// The release binary is used unmodified (see the manifest's sourceReason).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const manifest = require(path.join(projectRoot, 'components', 'framegen-runtime', 'component.json'));
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const workDir = path.join(cleanupRoot, 'component-sources', 'framegen-runtime');
const target = path.join(cleanupRoot, 'runtime-builds', 'framegen-runtime', '64', 'OptiMFG.asi');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function readChecked(file, label) {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    // Antivirus that locks or removes a file shows up here.
    throw new Error(`${label} couldn't be read (${error.code}). If Windows Security removed it, allow it in Protection history and run this again.`);
  }
}

(async () => {
  const asset = manifest.upstream.releaseAsset;
  const artifact = manifest.build.artifacts.find((item) => item.file === 'OptiMFG.asi');
  const dllName = Object.keys(asset.contentSha256)[0];
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  console.log(`== Downloading ${asset.name}`);
  const response = await fetch(asset.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  const zipBytes = Buffer.from(await response.arrayBuffer());
  if (zipBytes.length !== asset.bytes || sha256(zipBytes) !== asset.sha256) throw new Error('The release file doesn\'t match the pinned version.');
  const zipFile = path.join(workDir, asset.name);
  fs.writeFileSync(zipFile, zipBytes);
  console.log('   release file matches the pin');

  console.log('== Extracting');
  // Windows' own tar reads zip files.
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const result = spawnSync(tar, ['-x', '-f', asset.name], { cwd: workDir, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Extract failed: ${result.stderr}`);
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.toLowerCase() === dllName.toLowerCase()) found.push(full);
    }
  };
  walk(workDir);
  if (found.length !== 1) throw new Error(`Expected one ${dllName} in the release, found ${found.length}.`);
  const dll = readChecked(found[0], dllName);
  if (sha256(dll) !== asset.contentSha256[dllName] || sha256(dll) !== artifact.sha256 || dll.length !== artifact.bytes) {
    throw new Error(`${dllName} doesn't match the pinned version.`);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, dll);
  // Read it back: antivirus that removes it on write is caught here, not in a tester's game.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  if (sha256(readChecked(target, 'The staged OptiMFG.asi')) !== artifact.sha256) throw new Error('The staged OptiMFG.asi changed after it was written.');
  console.log(`== Staged ${path.relative(projectRoot, target)} (${artifact.sha256.slice(0, 12)}…)`);
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
