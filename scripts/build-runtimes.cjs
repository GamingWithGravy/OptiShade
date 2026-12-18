'use strict';

// Builds the Fusion Engine runtimes from the pinned sources fetched by
// fetch-component-sources.cjs, using MSBuild from the Visual Studio 2022
// Build Tools. Upstream PowerShell and signing build steps are switched off;
// any file they would generate is written here instead. All temp and output
// files stay on E:. Output DLLs and their SHA-256 go into
// "delete when work is complete/runtime-builds/<id>/" and the component's
// manifest.
//
//   node scripts/build-runtimes.cjs [component-id ...]

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const sourcesRoot = path.join(cleanupRoot, 'component-sources');
const buildRoot = path.join(cleanupRoot, 'runtime-builds');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const MSBUILD = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\MSBuild\\Current\\Bin\\MSBuild.exe';

fs.mkdirSync(tempRoot, { recursive: true });
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };

function readManifest(id) {
  return JSON.parse(fs.readFileSync(path.join(projectRoot, 'components', id, 'component.json'), 'utf8'));
}

function writeManifest(id, manifest) {
  fs.writeFileSync(path.join(projectRoot, 'components', id, 'component.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function msbuild(project, properties, logName) {
  const logFile = path.join(buildRoot, `${logName}.log`);
  const args = [
    project, '/t:Rebuild', '/m', '/nologo', '/verbosity:minimal', `/flp:LogFile=${logFile};Verbosity=normal`,
    ...Object.entries(properties).map(([key, value]) => `/p:${key}=${value}`),
  ];
  console.log(`  msbuild ${path.basename(project)} ${properties.Configuration}|${properties.Platform}`);
  const result = spawnSync(MSBUILD, args, { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) {
    const errors = `${result.stdout}`.split(/\r?\n/).filter((line) => /error/i.test(line)).slice(0, 25).join('\n');
    throw new Error(`MSBuild failed (log: ${logFile})\n${errors}`);
  }
  return logFile;
}

// Resets tracked source files to the pinned commit, then applies every patch
// in components/<id>/patches in name order. Each patch is one OptiShade change.
function applyPatches(id, source) {
  const run = (args) => {
    const result = spawnSync('git', ['-c', 'core.longpaths=true', ...args], { cwd: source, env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`);
  };
  run(['checkout', '--', '.']);
  const patchDir = path.join(projectRoot, 'components', id, 'patches');
  const patches = fs.existsSync(patchDir) ? fs.readdirSync(patchDir).filter((name) => name.endsWith('.patch')).sort() : [];
  // Files a patch adds aren't tracked upstream, so the reset above leaves them:
  // remove the ones OptiShade's own patches create before applying them again.
  for (const patch of patches) {
    const text = fs.readFileSync(path.join(patchDir, patch), 'utf8');
    for (const [, added] of text.matchAll(/^diff --git a\/(\S+) b\/\S+\r?\nnew file mode/gm)) {
      fs.rmSync(path.join(source, ...added.split('/')), { force: true });
    }
  }
  for (const patch of patches) {
    run(['apply', '--whitespace=nowarn', path.join(patchDir, patch)]);
    console.log(`  applied ${patch}`);
  }
  return patches;
}

function recordPatches(manifest, patches) {
  for (const patch of patches) {
    const id = `patch:${patch}`;
    if (!manifest.optishadeChanges.some((change) => change.id === id)) {
      manifest.optishadeChanges.push({ id, kind: 'source', summary: `Source patch components/${manifest.id}/patches/${patch}` });
    }
  }
}

// ---- effects runtime ------------------------------------------------------

function buildEffectsRuntime() {
  const id = 'effects-runtime';
  const manifest = readManifest(id);
  const source = path.join(sourcesRoot, id);
  const patches = applyPatches(id, source);
  const [major, minor, revision] = manifest.upstream.tag.replace(/^v/, '').split('.').map(Number);
  const build = Number(manifest.build.number || 1);

  // Replaces the upstream PowerShell version step.
  fs.writeFileSync(path.join(source, 'res', 'version.h'), [
    '#pragma once',
    '',
    `#define VERSION_FULL ${major}.${minor}.${revision}.${build}`,
    `#define VERSION_MAJOR ${major}`,
    `#define VERSION_MINOR ${minor}`,
    `#define VERSION_REVISION ${revision}`,
    `#define VERSION_BUILD ${build}`,
    '',
    `#define VERSION_STRING_FILE "${major}.${minor}.${revision}.${build}"`,
    `#define VERSION_STRING_PRODUCT "${major}.${minor}.${revision} OptiShade"`,
    '',
  ].join('\n'), 'ascii');

  const outputs = [];
  for (const [platform, bits] of [['x64', 64], ['Win32', 32]]) {
    const outDir = path.join(buildRoot, id, `${bits}`) + path.sep;
    const intDir = path.join(tempRoot, id, `${bits}`) + path.sep;
    msbuild(path.join(source, 'ReShade.vcxproj'), {
      Configuration: 'Release',
      Platform: platform,
      SolutionDir: source + path.sep,
      OutDir: outDir,
      IntDir: intDir,
      PreBuildEventUseInBuild: 'false',
      PostBuildEventUseInBuild: 'false',
    }, `${id}-${bits}`);
    const built = fs.readdirSync(outDir).find((name) => /^ReShade(64|32)?\.dll$/i.test(name));
    if (!built) throw new Error(`No runtime DLL found in ${outDir}`);
    const branded = path.join(outDir, `OptiShadeEffects${bits}.dll`);
    fs.copyFileSync(path.join(outDir, built), branded);
    outputs.push({ file: path.basename(branded), bits, sha256: sha256(branded), bytes: fs.statSync(branded).size });
  }

  manifest.build = { ...manifest.build, status: 'built', number: build, builtAt: new Date().toISOString(), outputs: outputs.map((item) => item.file), artifacts: outputs };
  if (!manifest.optishadeChanges.some((change) => change.id === 'no-powershell-build')) {
    manifest.optishadeChanges.push({ id: 'no-powershell-build', kind: 'build', summary: 'Upstream PowerShell version step and upstream signing step are disabled; version.h is written by scripts/build-runtimes.cjs with an OptiShade product string.' });
  }
  recordPatches(manifest, patches);
  writeManifest(id, manifest);
  return outputs;
}

// ---- upscaling runtime ----------------------------------------------------

function buildUpscalingRuntime() {
  const id = 'upscaling-runtime';
  const manifest = readManifest(id);
  const source = path.join(sourcesRoot, id);
  const projectDir = path.join(source, 'OptiScaler');
  const patches = applyPatches(id, source);
  const build = Number(manifest.build.number || 1);

  // Replaces the upstream PowerShell step that stamps build date and commit.
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
  fs.writeFileSync(path.join(projectDir, 'resource_build_date.h'), `#define VER_BUILD_DATE "${stamp}"\n`, 'ascii');
  fs.writeFileSync(path.join(projectDir, 'resource_build_commit.h'), `#define VER_BUILD_COMMIT "${manifest.upstream.commit.slice(0, 7)}"\n`, 'ascii');

  const outDir = path.join(buildRoot, id, '64') + path.sep;
  msbuild(path.join(projectDir, 'OptiScaler.vcxproj'), {
    Configuration: 'Release',
    Platform: 'x64',
    SolutionDir: source + path.sep,
    OutDir: outDir,
    IntDir: path.join(tempRoot, id, '64') + path.sep,
    PreBuildEventUseInBuild: 'false',
    PostBuildEventUseInBuild: 'false',
  }, `${id}-64`);
  const built = fs.readdirSync(outDir).find((name) => /^OptiScaler\.dll$/i.test(name));
  if (!built) throw new Error(`No runtime DLL found in ${outDir}`);
  const branded = path.join(outDir, 'OptiShadeFusion.dll');
  fs.copyFileSync(path.join(outDir, built), branded);
  const outputs = [{ file: 'OptiShadeFusion.dll', bits: 64, sha256: sha256(branded), bytes: fs.statSync(branded).size }];

  manifest.build = { ...manifest.build, status: 'built', number: build, builtAt: new Date().toISOString(), outputs: outputs.map((item) => item.file), artifacts: outputs };
  if (!manifest.optishadeChanges.some((change) => change.id === 'no-powershell-build')) {
    manifest.optishadeChanges.push({ id: 'no-powershell-build', kind: 'build', summary: 'Upstream PowerShell build-stamp step and post-build copy steps are disabled; resource_build_date.h and resource_build_commit.h are written by scripts/build-runtimes.cjs.' });
  }
  recordPatches(manifest, patches);
  writeManifest(id, manifest);
  return outputs;
}

const BUILDERS = { 'effects-runtime': buildEffectsRuntime, 'upscaling-runtime': buildUpscalingRuntime };

module.exports = { applyPatches, msbuild, sourcesRoot, buildRoot, tempRoot };
if (require.main !== module) return;

const requested = process.argv.slice(2);
const ids = requested.length ? requested : Object.keys(BUILDERS);
let failed = false;
for (const id of ids) {
  console.log(`\n[${id}]`);
  try {
    if (!BUILDERS[id]) throw new Error('No builder defined yet.');
    if (!fs.existsSync(path.join(sourcesRoot, id))) throw new Error('Source not fetched. Run scripts/fetch-component-sources.cjs first.');
    const outputs = BUILDERS[id]();
    for (const item of outputs) console.log(`  ${item.file}  ${item.bytes} bytes  ${item.sha256}`);
  } catch (error) {
    failed = true;
    console.error(`  FAILED: ${error.message}`);
  }
}
if (failed) process.exitCode = 1;
