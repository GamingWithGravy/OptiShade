'use strict';

// Builds OptiShade's X-Plane plugin (native/xplane) with CMake and the Visual Studio
// 2022 Build Tools: "delete when work is complete/runtime-builds/xplane/win.xpl".
// The plugin has no downloaded parts: X-Plane's own functions are found at run time.
//
//   node scripts/build-xplane.cjs [--test]   (--test: the developer-only test window too)

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const buildDir = path.join(cleanupRoot, 'native-build', 'xplane');
const outDir = path.join(cleanupRoot, 'runtime-builds', 'xplane');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };
const withTest = process.argv.includes('--test');

function run(args) {
  const result = spawnSync('cmake', args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).filter((line) => /error|warning C4/i.test(line));
    throw new Error(`cmake ${args[0]} failed:\n${lines.slice(0, 40).join('\n') || result.stdout.slice(-3000)}`);
  }
}

fs.mkdirSync(tempRoot, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
const headers = withTest ? path.join(cleanupRoot, 'component-sources', 'vulkan-headers', 'include').replaceAll('\\', '/') : '';
run(['-S', path.join(projectRoot, 'native', 'xplane'), '-B', buildDir, '-G', 'Visual Studio 17 2022', '-A', 'x64', `-DOPTISHADE_VULKAN_HEADERS=${headers}`]);
run(['--build', buildDir, '--config', 'Release', '--', '/m', '/nologo', '/verbosity:minimal']);

const release = path.join(buildDir, 'Release');
fs.copyFileSync(path.join(release, 'win.xpl'), path.join(outDir, 'win.xpl'));
const bytes = fs.readFileSync(path.join(outDir, 'win.xpl'));
console.log(`win.xpl  ${bytes.length} bytes  ${crypto.createHash('sha256').update(bytes).digest('hex')}`);

if (withTest) {
  // A folder like X-Plane's, to run the test window in.
  const harness = path.join(cleanupRoot, 'harness', 'xplane');
  const plugin = path.join(harness, 'Resources', 'plugins', 'OptiShadeXPlane', '64');
  fs.mkdirSync(plugin, { recursive: true });
  fs.copyFileSync(path.join(outDir, 'win.xpl'), path.join(plugin, 'win.xpl'));
  for (const name of ['X-Plane.exe', 'XPLM_64.dll']) fs.copyFileSync(path.join(release, name), path.join(harness, name));
  const fusion = path.join(cleanupRoot, 'runtime-builds', 'upscaling-runtime', '64', 'OptiShadeFusion.dll');
  const found = fs.existsSync(fusion) ? fusion : path.join(cleanupRoot, 'runtime-builds', 'upscaling-runtime', 'OptiShadeFusion.dll');
  fs.copyFileSync(found, path.join(harness, 'dxgi.dll'));
  console.log(`test window: ${harness}`);
}
