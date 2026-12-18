'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const launcherRoot = path.join(projectRoot, 'apps', 'launcher');
const outputRoot = path.resolve(projectRoot, 'delete when work is complete', 'local-build');
const demoOutput = path.resolve(outputRoot, 'launcher-demo');

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

if (!isInside(projectRoot, outputRoot) || !isInside(outputRoot, demoOutput)) {
  throw new Error('Refusing to build outside the workspace output directory.');
}

const html = fs.readFileSync(path.join(launcherRoot, 'src', 'renderer', 'index.html'), 'utf8');
if (!html.includes("connect-src 'none'") || !html.includes("script-src 'self'")) {
  throw new Error('The renderer CSP is missing a required local-only directive.');
}

// Syntax-check every script in the launcher and the shared packages.
function collectScripts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectScripts(full);
    return /\.(c?js)$/.test(entry.name) ? [full] : [];
  });
}
const packagesRoot = path.join(projectRoot, 'packages');
const sourceFiles = [
  ...collectScripts(path.join(launcherRoot, 'src')),
  ...fs.readdirSync(packagesRoot).flatMap((name) => collectScripts(path.join(packagesRoot, name, 'src'))),
];
for (const sourceFile of sourceFiles) {
  const result = spawnSync(process.execPath, ['--check', sourceFile], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || `Syntax check failed: ${sourceFile}`);
}

fs.mkdirSync(outputRoot, { recursive: true });
if (fs.existsSync(demoOutput)) fs.rmSync(demoOutput, { recursive: true, force: true });
fs.mkdirSync(demoOutput, { recursive: true });
fs.cpSync(path.join(launcherRoot, 'src'), path.join(demoOutput, 'src'), { recursive: true });
fs.copyFileSync(path.join(launcherRoot, 'package.json'), path.join(demoOutput, 'package.json'));

console.log(`Local test launcher source staged at ${demoOutput}`);
console.log('No release executable or installer was created.');
