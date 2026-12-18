'use strict';

// Fetches NVIDIA's NVAPI SDK at the commit pinned in components/nvapi-sdk/component.json
// into "delete when work is complete/component-sources/nvapi", for building
// OptiShade NVIDIA Settings.exe. Checks the commit after fetching.
//
//   node scripts/fetch-nvapi-sdk.cjs

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const pin = require(path.join(root, 'components', 'nvapi-sdk', 'component.json')).upstream;
const target = path.join(root, 'delete when work is complete', 'component-sources', 'nvapi');
const git = (args, cwd) => {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
};
if (!fs.existsSync(path.join(target, '.git'))) git(['clone', '--filter=blob:none', '--no-checkout', pin.repository, target], root);
git(['fetch', '--filter=blob:none', 'origin', pin.commit], target);
git(['-c', 'advice.detachedHead=false', 'checkout', '--force', pin.commit], target);
if (git(['rev-parse', 'HEAD'], target) !== pin.commit) throw new Error('NVAPI SDK commit does not match the pin');
console.log(`NVAPI SDK at ${pin.commit}`);
