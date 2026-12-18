'use strict';

// NVIDIA's own GPU crash summary, read out of a game's crash dump. Games that use NVIDIA's crash reporting library
// (Microsoft Flight Simulator 2024 among them) keep a short report in memory when the graphics card faults, and it is
// saved with the dump: whether the card was hung or wrote where it shouldn't, which engine, and the shaders and
// resources involved when the driver could tell. A dump is often hundreds of megabytes, too big to send; this summary
// is a few lines, so it goes in every log package. Only that report is read: no other memory leaves the PC this way.

const fs = require('node:fs/promises');

const MARKER = Buffer.from('{"Aftermath report"', 'latin1');
const CHUNK = 8 * 1024 * 1024;
const MOST_TEXT = 64 * 1024;

/** The report's JSON text in `file`, or null. Reads the file in pieces; stops at the first report found. */
async function findReport(file) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(CHUNK + MARKER.length);
    let carry = 0;
    for (let position = 0; position < size; position += CHUNK) {
      const { bytesRead } = await handle.read(buffer, carry, CHUNK, position);
      const filled = carry + bytesRead;
      const at = buffer.subarray(0, filled).indexOf(MARKER);
      if (at >= 0) {
        // The report runs to the first zero byte after it.
        const start = position - carry + at;
        const text = Buffer.alloc(MOST_TEXT);
        const { bytesRead: got } = await handle.read(text, 0, MOST_TEXT, start);
        const end = text.subarray(0, got).indexOf(0);
        return text.subarray(0, end >= 0 ? end : got).toString('utf8');
      }
      // Keep the last few bytes, so a marker split between two pieces is still found.
      carry = Math.min(MARKER.length - 1, filled);
      buffer.copy(buffer, 0, filled - carry, filled);
    }
    return null;
  } finally {
    await handle.close();
  }
}

const pick = (list, key) => (Array.isArray(list) ? list.find((item) => item && typeof item === 'object' && key in item)?.[key] : undefined);

/** The report's main facts as lines of text, from its JSON. Unknown or missing parts are left out. */
function describe(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const list = data['Aftermath report'];
  if (!Array.isArray(list)) return null;
  const lines = [];
  const base = pick(list, 'Base info') || {};
  const device = pick(list, 'Device info') || {};
  const fault = pick(list, 'Page fault info');
  const driver = pick(list, 'Display driver info') || {};
  const gpu = pick(list, 'GPU info') || {};
  const faulted = pick(list, 'Faulted Warps');
  const fingerprint = pick(list, 'Fingerprint') || {};
  if (base['Dump date']) lines.push(`When: ${base['Dump date']}`);
  if (pick(list, 'ApplicationName')) lines.push(`Game: ${pick(list, 'ApplicationName')} ${pick(list, 'ApplicationVersion') || ''}`.trim());
  if (gpu['Adapter name'] || driver.Version) lines.push(`Graphics: ${gpu['Adapter name'] || '?'}, driver ${driver.Version || '?'}`);
  if (device['Device state']) lines.push(`State: ${device['Device state']}${device['Engine reset occurred'] ? ', engine reset' : ''}${device['Adapter reset occurred'] ? ', adapter reset' : ''}`);
  if (fault) lines.push(`Page fault: ${fault['Access Type'] || '?'} by ${fault.Client || '?'} on ${fault.Engine || '?'} (${fault['Fault Type'] || '?'}) at GPU address ${fault['GPU virtual address'] ?? '?'}`);
  for (const warp of Array.isArray(faulted) ? faulted.slice(0, 3) : []) {
    if (warp['Fault Name'] || warp['Fault Description']) lines.push(`Shader fault: ${warp['Fault Name'] || ''}${warp['Fault Description'] ? ` - ${String(warp['Fault Description']).replace(/\s+/g, ' ')}` : ''}${warp['Shader mapping'] ? ` (${JSON.stringify(warp['Shader mapping'])})` : ''}`);
  }
  const shaders = Array.isArray(data.ActiveShadersInfo) ? data.ActiveShadersInfo : [];
  if (shaders.length) lines.push(`Shaders running: ${shaders.length} (${shaders.slice(0, 4).map((item) => JSON.stringify(item)).join('; ').slice(0, 600)})`);
  const resources = Array.isArray(data['Resource Infos']) ? data['Resource Infos'] : [];
  for (const resource of resources.slice(0, 6)) lines.push(`Resource: ${JSON.stringify(resource).slice(0, 300)}`);
  // The hash is longer than a JavaScript number holds: read as written.
  const hash = /"Hash":(\d+)/.exec(json)?.[1];
  if (hash) lines.push(`Fingerprint: ${hash} (quality ${fingerprint.Quality ?? '?'})`);
  return lines.length ? lines : null;
}

/**
 * NVIDIA's GPU crash summaries in these dumps (newest first), as text lines per dump. Dumps without one are left out.
 * @param {{name: string, file: string}[]} dumps
 */
async function gpuCrashSummaries(dumps) {
  const found = [];
  for (const dump of dumps) {
    const json = await findReport(dump.file).catch(() => null);
    const lines = json ? describe(json) : null;
    if (lines) found.push({ name: dump.name, lines, json });
  }
  return found;
}

module.exports = { gpuCrashSummaries, findReport, describe };
