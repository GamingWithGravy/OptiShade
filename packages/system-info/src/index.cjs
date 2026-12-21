'use strict';

// The PC's hardware, read once at start-up (the splash's hardware check): graphics
// cards from the Windows display-adapter registry class (name, PCI vendor and device,
// video memory, driver), the processor, memory and Windows version. Read-only.
//
// The card OptiShade uses is chosen from the driver's own data, never guessed from
// the order adapters are listed in: an NVIDIA RTX card first (newest series, then most
// memory), otherwise the card with the most video memory that isn't built into the CPU.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const registry = require('@optishade/win-registry');

const DISPLAY_CLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
const CPU_KEY = 'HKLM\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0';
const GRAPHICS_DRIVERS_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
const WINDOWS_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';
const VIRTUAL_ADAPTER = /(basic render|basic display|remote|virtual|parsec|spacedesk|idd|indirect|meta quest|oculus|citrix|vmware|hyper-v|duet)/i;
const VENDOR_IDS = { '10de': 'nvidia', '1002': 'amd', '1022': 'amd', '8086': 'intel' };
// Built into the processor: these share system memory.
const INTEGRATED = /(radeon\(tm\) graphics|radeon graphics|\buhd\b|\biris\b|intel\(r\) graphics|intel\(r\) hd|arc\(tm\) graphics$|vega \d+ graphics|radeon \d{3}m)/i;

// NVIDIA's driver version from the Windows one: 32.0.16.1742 is 617.42.
function nvidiaDriverVersion(windowsVersion) {
  const parts = String(windowsVersion || '').split('.');
  if (parts.length !== 4) return null;
  const tail = `${parts[2]}${parts[3].padStart(4, '0')}`.slice(-5);
  return /^\d{5}$/.test(tail) ? `${Number(tail.slice(0, 3))}.${tail.slice(3)}` : null;
}

/**
 * Turn an adapter name into vendor and, for NVIDIA RTX cards, the series.
 * @param {string} name e.g. "NVIDIA GeForce RTX 4080 SUPER"
 */
function classifyGpu(name, vendorId = null) {
  const text = String(name);
  const fromId = vendorId ? VENDOR_IDS[vendorId.toLowerCase()] : null;
  const vendor = fromId || (/nvidia/i.test(text) ? 'nvidia' : /(amd|radeon)/i.test(text) ? 'amd' : /intel/i.test(text) ? 'intel' : 'other');
  const rtx = text.match(/\bRTX\s*(?:A|PRO\s*)?(\d{2})(\d{2})\b/i);
  const rtxSeries = vendor === 'nvidia' && rtx ? Number(rtx[1]) : null; // 20, 30, 40, 50
  return {
    name: text.trim(),
    vendor,
    rtxSeries: rtxSeries && rtxSeries >= 20 && rtxSeries <= 90 ? rtxSeries : null,
    supportsDlss: vendor === 'nvidia' && /\bRTX\b/i.test(text),
  };
}

function parseMemory(value) {
  if (!value) return null;
  const text = String(value).trim();
  const number = /^0x[0-9a-f]+$/i.test(text) ? Number(BigInt(text)) : Number(text);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** Parse the display class tree (values from several single-value queries, merged). */
function gpusFromRegistryTree(tree) {
  const seen = new Set();
  const gpus = [];
  for (const [key, values] of Object.entries(tree)) {
    if (!/\\\d{4}$/.test(key)) continue; // only the numbered adapter subkeys
    const name = values.driverdesc;
    if (!name || VIRTUAL_ADAPTER.test(name)) continue;
    const ids = String(values.matchingdeviceid || '').match(/ven_([0-9a-f]{4})&dev_([0-9a-f]{4})/i);
    const identity = ids ? `${ids[1]}:${ids[2]}`.toLowerCase() : name;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const base = classifyGpu(name, ids ? ids[1] : null);
    const vramBytes = parseMemory(values['hardwareinformation.qwmemorysize']) || parseMemory(values['hardwareinformation.memorysize']);
    gpus.push({
      ...base,
      vendorId: ids ? ids[1].toUpperCase() : null,
      deviceId: ids ? ids[2].toUpperCase() : null,
      driverVersion: values.driverversion || null,
      nvidiaDriver: base.vendor === 'nvidia' ? nvidiaDriverVersion(values.driverversion) : null,
      vramBytes,
      integrated: base.vendor !== 'nvidia' && (INTEGRATED.test(name) || (vramBytes !== null && vramBytes <= 2 * 1024 ** 3)),
    });
  }
  return gpus;
}

/** The card OptiShade uses (see the top of this file). */
function primaryGpu(gpus) {
  const rtx = gpus.filter((gpu) => gpu.supportsDlss).sort((a, b) => (b.rtxSeries || 0) - (a.rtxSeries || 0) || (b.vramBytes || 0) - (a.vramBytes || 0));
  if (rtx.length) return rtx[0];
  const discrete = gpus.filter((gpu) => !gpu.integrated).sort((a, b) => (b.vramBytes || 0) - (a.vramBytes || 0));
  return discrete[0] || gpus[0] || null;
}

// Minimum NVIDIA driver for DLSS 4 (multi frame generation and the newest models).
const DLSS4_DRIVER = 572.16;

/**
 * What the chosen card can do, for the planner and the home page.
 *   frameGeneration: 'native-mfg' (RTX 50), 'mfg-unlock' (RTX 40, through OptiMFG),
 *   'xess-fg' (anything else, through Fusion Engine's XeSS frame generation output)
 */
function capabilities(gpu) {
  const series = gpu?.supportsDlss ? gpu.rtxSeries : null;
  const driver = gpu?.nvidiaDriver ? Number(gpu.nvidiaDriver) : null;
  return {
    dlss: Boolean(series),
    dlssFrameGeneration: Boolean(series && series >= 40),
    frameGeneration: series >= 50 ? 'native-mfg' : series === 40 ? 'mfg-unlock' : 'xess-fg',
    driverOld: Boolean(series && driver && driver < DLSS4_DRIVER),
    driverMinimum: series ? String(DLSS4_DRIVER) : null,
  };
}

/** Summary the planner uses, built around the chosen card. */
function summariseGpus(gpus) {
  const primary = primaryGpu(gpus);
  return {
    gpus,
    primaryGpu: primary,
    hasNvidiaRtx: Boolean(primary?.supportsDlss),
    bestRtxSeries: primary?.supportsDlss ? primary.rtxSeries : null,
    vendors: [...new Set(gpus.map((gpu) => gpu.vendor))],
    capabilities: capabilities(primary),
  };
}

/**
 * Windows keeps a display entry for every card that was ever installed. A card taken out can still be listed there and
 * be taken for the one in the PC (an RTX 5060 Ti shown as the RTX 5050 it replaced). NVIDIA's own nvidia-smi lists only
 * the cards that are there: an NVIDIA entry it doesn't list is dropped. Without its answer, or when it names none of
 * them, the list stays as it is.
 * @param {string} smi nvidia-smi's "name, pci.device_id" lines
 */
function presentNvidia(gpus, smi) {
  const present = new Set([...String(smi || '').matchAll(/,\s*0x([0-9a-f]{4})10de\b/gi)].map((m) => m[1].toUpperCase()));
  if (!present.size) return gpus;
  const nvidia = gpus.filter((gpu) => gpu.vendor === 'nvidia');
  if (!nvidia.some((gpu) => present.has(gpu.deviceId))) return gpus;
  return gpus.filter((gpu) => gpu.vendor !== 'nvidia' || present.has(gpu.deviceId));
}

function runNvidiaSmi() {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
  if (!fs.existsSync(exe)) return Promise.resolve('');
  return new Promise((resolve) => {
    execFile(exe, ['--query-gpu=name,pci.device_id', '--format=csv,noheader'], { timeout: 4000, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout || '')));
  });
}

async function readGpus() {
  // Single-value queries: a full /s listing fails on protected subkeys.
  const tree = {};
  for (const value of ['DriverDesc', 'DriverVersion', 'MatchingDeviceId', 'HardwareInformation.qwMemorySize', 'HardwareInformation.MemorySize']) {
    const found = await registry.queryTree(DISPLAY_CLASS, { value }).catch(() => ({}));
    for (const [key, values] of Object.entries(found)) tree[key] = { ...(tree[key] || {}), ...values };
  }
  const gpus = gpusFromRegistryTree(tree);
  return gpus.some((gpu) => gpu.vendor === 'nvidia') ? presentNvidia(gpus, await runNvidiaSmi()) : gpus;
}

async function readWindows() {
  const read = (name) => registry.queryValue(WINDOWS_KEY, name).catch(() => null);
  const build = Number(await read('CurrentBuild')) || null;
  const version = await read('DisplayVersion');
  // Windows 11 still says "Windows 10" in ProductName; the build number tells them apart.
  return { name: build && build >= 22000 ? 'Windows 11' : 'Windows 10', version: version || null, build };
}

// Windows' hardware-accelerated GPU scheduling: 'on', 'off', or null when Windows doesn't say. DLSS Frame Generation
// and NVIDIA Smooth Motion need it on; with it off some games start to a black screen.
function hagsFrom(value) {
  const mode = typeof value === 'number' ? value : parseInt(String(value ?? ''), String(value ?? '').startsWith('0x') ? 16 : 10);
  return mode === 2 ? 'on' : mode === 1 ? 'off' : null;
}

// Resizable BAR in the system (BIOS and driver): 'on' when the card's BAR1 is larger than the old 256 MB window, 'off'
// at 256 MB or less, null when nvidia-smi doesn't say. NVIDIA still picks per game whether a game uses it.
function rebarFrom(text) {
  const match = /BAR1 Memory Usage\s+Total\s*:\s*(\d+)\s*MiB/i.exec(String(text || ''));
  return match ? (Number(match[1]) > 256 ? 'on' : 'off') : null;
}

function runNvidiaSmiMemory() {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
  if (!fs.existsSync(exe)) return Promise.resolve('');
  return new Promise((resolve) => {
    execFile(exe, ['-q', '-d', 'MEMORY'], { timeout: 4000, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout || '')));
  });
}

async function readSystemInfo() {
  return summariseGpus(await readGpus());
}

/** The full hardware check: graphics, processor, memory and Windows. */
async function readHardware() {
  const [graphics, cpuName, windows, hags, rebar] = await Promise.all([
    readSystemInfo(),
    registry.queryValue(CPU_KEY, 'ProcessorNameString').catch(() => null),
    readWindows(),
    registry.queryValue(GRAPHICS_DRIVERS_KEY, 'HwSchMode').then(hagsFrom, () => null),
    runNvidiaSmiMemory().then(rebarFrom, () => null),
  ]);
  return {
    ...graphics,
    cpu: { name: (cpuName || os.cpus()[0]?.model || '').trim() || null, threads: os.cpus().length },
    memoryBytes: os.totalmem(),
    windows,
    hags,
    rebar,
    checkedAt: new Date().toISOString(),
  };
}

module.exports = { readSystemInfo, readHardware, presentNvidia, hagsFrom, rebarFrom, readGpus, classifyGpu, gpusFromRegistryTree, summariseGpus, primaryGpu, capabilities, nvidiaDriverVersion };
