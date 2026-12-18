'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const packageAcquisition = require('@optishade/package-acquisition');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const buildRoot = path.join(cleanupRoot, 'native-core-build');
const packageBase = path.join(cleanupRoot, 'native-core-package');
const outputRoot = path.join(buildRoot, 'bin');
const dllPath = path.join(outputRoot, 'OptiShadeCore.dll');
const hostPath = path.join(outputRoot, 'OptiShadeCoreHost.exe');
const version = '0.2.0';

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function run(command, args, label) {
  const result = spawnSync(command, args, { cwd: projectRoot, encoding: 'utf8', windowsHide: true });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status}.`);
  return result;
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function verifyX64Pe(bytes) {
  if (bytes.length < 256 || bytes.toString('ascii', 0, 2) !== 'MZ') throw new Error('Native Core output is not a Windows PE file.');
  const peOffset = bytes.readUInt32LE(0x3c);
  if (peOffset + 6 > bytes.length || bytes.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') {
    throw new Error('Native Core PE header is malformed.');
  }
  if (bytes.readUInt16LE(peOffset + 4) !== 0x8664) throw new Error('Native Core output is not an x64 PE binary.');
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Native Core must be built on Windows x64.');
  if (!isWithin(cleanupRoot, buildRoot) || !isWithin(cleanupRoot, packageBase)) throw new Error('Native build output escaped the workspace cleanup folder.');

  run('cmake', [
    '-S', path.join(projectRoot, 'native', 'core'),
    '-B', buildRoot,
    '-G', 'Visual Studio 17 2022',
    '-A', 'x64',
    '-D', 'CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded$<$<CONFIG:Debug>:Debug>DLL',
  ], 'CMake configure');
  run('cmake', ['--build', buildRoot, '--config', 'Release', '--target', 'OptiShadeCoreHost'], 'Native Core build');
  run('ctest', ['--test-dir', buildRoot, '-C', 'Release', '--output-on-failure'], 'Native Core tests');
  const gpuEvidencePath = path.join(buildRoot, 'core-gpu-test.ppm');
  const gpuHostRun = run(hostPath, [gpuEvidencePath], 'Standalone GPU image-pass host');
  const gpuAdapter = /^GPU adapter: (.+)$/m.exec(gpuHostRun.stdout || '')?.[1]?.trim();
  if (!gpuAdapter) throw new Error('The standalone GPU host did not report the selected hardware adapter.');

  const dllBytes = await fs.readFile(dllPath);
  verifyX64Pe(dllBytes);
  const fileHash = sha256(dllBytes);
  const relativePayload = 'OptiShade/Core/OptiShadeCore.dll';
  const componentManifest = {
    schemaVersion: 1,
    id: 'core',
    version,
    displayName: 'OptiShade Core',
    architecture: 'x64',
    channel: 'experimental',
    supportedGameIds: ['msfs24'],
    supportedBuilds: [{ gameId: 'msfs24', buildIds: ['fixture-build-1'] }],
    dependencies: [],
    conflicts: [],
    provenance: { kind: 'user-import', sourceId: 'local-native-v0-build', verified: false },
    license: { status: 'review-required', sourceId: 'native-core-license-review' },
    files: [{ path: relativePayload, sha256: fileHash, size: dllBytes.length }],
    routes: [{
      id: 'local-native-test',
      api: 'd3d12',
      slot: 'graphics-core',
      exclusive: true,
      filePaths: [relativePayload],
    }],
  };
  const descriptorBytes = Buffer.from(`${JSON.stringify({
    formatId: 'optishade-component-package',
    formatVersion: 1,
    manifest: componentManifest,
  }, null, 2)}\n`, 'utf8');
  const packageDigest = sha256(Buffer.concat([
    descriptorBytes,
    Buffer.from('\n'),
    Buffer.from(`${relativePayload}\t${dllBytes.length}\t${fileHash}`, 'utf8'),
  ]));
  const packageRoot = path.join(packageBase, `core-${version}-${packageDigest.slice(0, 16)}`);
  if (!isWithin(packageBase, packageRoot)) throw new Error('Native Core package escaped its workspace output directory.');
  await fs.mkdir(packageBase, { recursive: true });
  let packageExists = false;
  try { await fs.mkdir(packageRoot); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    packageExists = true;
    const stat = await fs.lstat(packageRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Existing native Core package output is not a plain directory.');
  }
  const manifestPath = path.join(packageRoot, 'manifest.json');
  const payloadPath = path.join(packageRoot, 'payload', ...relativePayload.split('/'));
  if (packageExists) {
    const [existingManifest, existingPayload] = await Promise.all([fs.readFile(manifestPath), fs.readFile(payloadPath)]);
    if (!existingManifest.equals(descriptorBytes) || !existingPayload.equals(dllBytes)) {
      throw new Error('Existing native Core package folder differs from the reviewed build output.');
    }
  } else {
    try {
      await fs.mkdir(path.dirname(payloadPath), { recursive: true });
      await fs.writeFile(manifestPath, descriptorBytes, { flag: 'wx' });
      await fs.writeFile(payloadPath, dllBytes, { flag: 'wx' });
    } catch (error) {
      await fs.rm(packageRoot, { recursive: true, force: true });
      throw error;
    }
  }

  const packageReview = await packageAcquisition.inspectPackageDirectory({ sourcePath: packageRoot, expectedPackageId: 'core' });
  if (packageReview.report.packageDigest !== packageDigest || packageReview.report.files[0]?.sha256 !== fileHash) {
    throw new Error('The generated native Core package failed its manifest and payload hash review.');
  }

  const ephemeral = crypto.generateKeyPairSync('ed25519');
  const publishedUtc = new Date().toISOString().replace(/\.(\d{3})Z$/, '.$1Z');
  const channelPayloadBytes = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    channelId: 'core-dev',
    sequence: 1,
    publishedUtc,
    packages: [{
      packageId: 'core',
      version,
      bytes: descriptorBytes.length + dllBytes.length,
      sha256: packageDigest,
      url: 'https://native-build.invalid/core/0.2.0.local-package',
    }],
  }), 'utf8');
  const envelopeBytes = Buffer.from(JSON.stringify({
    formatId: 'optishade-signed-channel',
    formatVersion: 1,
    keyId: 'ephemeral-native-build-test',
    payload: channelPayloadBytes.toString('base64'),
    signature: crypto.sign(null, channelPayloadBytes, ephemeral.privateKey).toString('base64'),
  }), 'utf8');
  const signedCheck = packageAcquisition.verifySignedChannelEnvelope({
    envelopeBytes,
    trustedKeys: { 'ephemeral-native-build-test': ephemeral.publicKey },
    expectedChannelId: 'core-dev',
    allowedHosts: ['native-build.invalid'],
  });
  if (signedCheck.report.signatureStatus !== 'valid' || signedCheck.channel.packages[0].sha256 !== packageDigest) {
    throw new Error('Ephemeral native package attestation failed verification.');
  }

  const report = {
    schemaVersion: 1,
    componentId: 'core',
    version,
    binary: 'OptiShadeCore.dll',
    architecture: 'x64',
    byteLength: dllBytes.length,
    sha256: fileHash,
    packageDigest,
    packageRoot,
    packageAuthenticity: 'local-import-unverified',
    developmentAttestation: 'ephemeral-key-verified-in-memory-only',
    productionTrust: 'not-configured',
    graphicsRoute: 'not-implemented',
    gameCompatibility: 'not-verified',
    sourceFiles: [
      'native/core/CMakeLists.txt',
      'native/core/include/optishade_core.h',
      'native/core/src/optishade_core.c',
      'native/core/src/optishade_graphics_internal.h',
      'native/core/src/optishade_graphics.cpp',
      'native/core/tests/core_host.c',
    ],
    dependencies: ['Windows SDK', 'Visual Studio 2022 x64 C/C++ compiler', 'CMake', 'Direct3D 12 system runtime'],
    thirdPartyRuntimeDependencies: [],
    licenseReview: 'owner-review-required-before-distribution',
    nativeTests: 'passed',
    gpuImagePass: 'passed-in-standalone-host',
    gpuAdapter,
    gpuOutputEvidence: gpuEvidencePath,
    signedEnvelopeCheck: 'passed-with-disposable-key; key-not-written-to-disk',
    builtAt: new Date().toISOString(),
  };
  await fs.writeFile(path.join(buildRoot, 'native-core-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`Native Core V1 built and tested: ${dllPath}\n`);
  process.stdout.write(`Local package folder: ${packageRoot}\n`);
  process.stdout.write(`SHA-256: ${fileHash}\n`);
  process.stdout.write(`Report: ${path.join(buildRoot, 'native-core-report.json')}\n`);
  process.stdout.write('Standalone GPU processing passed; simulator integration and game compatibility remain unverified.\n');
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
