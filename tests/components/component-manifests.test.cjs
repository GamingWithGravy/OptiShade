'use strict';

// Every runtime in components/ must have a complete pin and its licence files.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', 'components');
const ids = fs.readdirSync(root).filter((name) => fs.existsSync(path.join(root, name, 'component.json')));

test('component folders exist for the runtimes, the NVIDIA files and the simulator add-ons', () => {
  assert.deepEqual(ids.sort(), ['atmosphere-mod', 'effects-runtime', 'framegen-runtime', 'glass-cockpit-fix', 'neural-model', 'nvidia-runtime', 'upscaler-libraries', 'upscaling-runtime', 'dlssg-compat', 'nvapi-sdk', 'nr-feeder', 'fs24-tonemapper'].sort());
});

for (const id of ids) {
  test(`${id}: pinned to an exact commit with a licence`, () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, id, 'component.json'), 'utf8'));
    assert.equal(manifest.id, id);
    assert.match(manifest.upstream.repository, /^https:\/\/github\.com\/[^/]+\/[^/]+\.git$/);
    assert.match(manifest.upstream.commit, /^[0-9a-f]{40}$/);
    assert.match(manifest.upstream.tag, /^v\d+(\.\d+)*/);
    assert.ok(manifest.upstream.licence, 'licence recorded');
    assert.ok(Array.isArray(manifest.optishadeChanges), 'OptiShade change list present');
    const licences = path.join(root, id, 'licences');
    assert.ok(fs.existsSync(licences) && fs.readdirSync(licences).length > 0, 'licence files copied');
    for (const artifact of manifest.build.artifacts || []) assert.match(artifact.sha256, /^[0-9a-f]{64}$/);
  });
}
