'use strict';

// Developer-only: runs OptiShade's AtmosphereMod setup against the real sim on this
// PC, into a test data folder, and prints each step. The real AtmosphereMod data
// folder and the Community folder are not touched (the EFB app goes to a test
// folder too). Nothing here is shipped.
//
//   node scripts/run-atmosphere-test.cjs "<folder with FlightSimulator2024.exe>"

const path = require('node:path');
const fs = require('node:fs');
const { atmosphere } = require('@optishade/game-installer');

const projectRoot = path.resolve(__dirname, '..');
const testRoot = path.join(projectRoot, 'delete when work is complete', 'harness', 'atmosphere');
const simDir = process.argv[2];

(async () => {
  if (!simDir || !fs.existsSync(path.join(simDir, 'FlightSimulator2024.exe'))) throw new Error('Pass the folder with FlightSimulator2024.exe');
  fs.mkdirSync(testRoot, { recursive: true });
  const started = Date.now();
  const onStep = (id, state, detail) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${id.padEnd(8)} ${state.padEnd(8)} ${detail}`);
  const release = await atmosphere.ensureAtmosphereRelease({ fetchedRuntimesDir: path.join(testRoot, 'runtimes'), onStep });
  const result = await atmosphere.compileAtmosphereShaders({ release, simDir, dataDir: path.join(testRoot, 'data'), onStep });
  const efb = await atmosphere.setUpEfbApp({ release, simDir, community: path.join(testRoot, 'Community'), onStep });
  console.log(JSON.stringify({ patched: result.patched, failed: result.failed, efbFiles: efb?.files.length, settings: atmosphere.atmosphereSettings(result) }, null, 2));
})().catch((error) => {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
});
