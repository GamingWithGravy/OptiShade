'use strict';

// Which build this is. Every packaged build carries its own build ID (build.json beside the app,
// written by scripts/package-tester.cjs), shown in Settings > About and in each Troubleshooter report,
// so a report always says exactly which package it came from. A source run has none.

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

let cached;
function buildMark() {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const data = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'build.json'), 'utf8'));
    if (typeof data.build === 'string' && /^[0-9A-F]{8}$/.test(data.build)) cached = data.build;
  } catch {
    // A source run, or the file isn't readable: no build ID.
  }
  return cached;
}

// "1.0.59" for a source run, "1.0.59 (build 3F9A21C4)" for a package.
function versionLabel() {
  const build = buildMark();
  return build ? `${app.getVersion()} (build ${build})` : app.getVersion();
}

module.exports = { buildMark, versionLabel };
